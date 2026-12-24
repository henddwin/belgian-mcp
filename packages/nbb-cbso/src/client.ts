/**
 * Minimal, read-only client for the web services of the Central Balance Sheet Office (CBSO) of the
 * National Bank of Belgium.
 *
 * Built from the NBB's own documentation (fetched December 2026):
 *  - Technical guide v0.94: https://www.nbb.be/doc/ba/cbso2022/cbso_webservices_technical%20guide_0.94.pdf
 *    (hosts, URL convention, the NBB-CBSO-Subscription-Key / X-Request-Id / Accept headers, 120 s timeout)
 *  - OpenAPI definitions published on the developer portal https://developer.cbso.nbb.be
 *    ("authentic" and "extracts" APIs: paths, the `year` query parameter, media types, problem+json errors)
 *  - AccountingData definition: https://www.nbb.be/doc/ba/cbso2022/cbso_jsonxbrl%200.94.yaml
 *
 * Every request is a GET. The web services have no operation that changes data.
 */
import crypto from "node:crypto";
import zlib from "node:zlib";

export const ENV_HOSTS: Record<string, string> = {
  prod: "https://ws.cbso.nbb.be",
  uat: "https://ws.uat2.cbso.nbb.be",
};

/** Media types per operation, as listed in the developer portal's OpenAPI definitions. */
export const MEDIA = {
  json: "application/json",
  jsonXbrl: "application/x.jsonxbrl",
  xbrl: "application/x.xbrl",
  pdf: "application/pdf",
  zipJson: "application/x.zip+json",
} as const;

export type ApiName = "authentic" | "extracts";

export interface CbsoConfig {
  /** Primary or secondary key of the "Authentic Data" product. */
  subscriptionKey: string;
  /** Key of the "Extracts" product (daily lists). Optional: only one tool needs it. */
  extractsKey: string;
  baseUrl: string;
  cacheSeconds: number;
  timeoutMs: number;
  fetchImpl?: typeof fetch;
}

export class CbsoError extends Error {
  constructor(
    message: string,
    public readonly status?: number,
  ) {
    super(message);
  }
}

export function resolveBaseUrl(env: NodeJS.ProcessEnv = process.env): string {
  const explicit = env.NBB_CBSO_BASE_URL?.trim();
  if (explicit) return explicit.replace(/\/+$/, "");
  const name = (env.NBB_CBSO_ENV?.trim() || "prod").toLowerCase();
  const host = ENV_HOSTS[name];
  if (!host) throw new CbsoError(`Unknown NBB_CBSO_ENV "${name}". Use "prod" or "uat", or set NBB_CBSO_BASE_URL.`);
  return host;
}

export function configFromEnv(env: NodeJS.ProcessEnv = process.env): CbsoConfig {
  const cache = Number(env.NBB_CBSO_CACHE_SECONDS ?? 3600);
  return {
    subscriptionKey: env.NBB_CBSO_SUBSCRIPTION_KEY?.trim() ?? "",
    extractsKey: env.NBB_CBSO_EXTRACTS_SUBSCRIPTION_KEY?.trim() ?? "",
    baseUrl: resolveBaseUrl(env),
    cacheSeconds: Number.isFinite(cache) && cache >= 0 ? cache : 3600,
    timeoutMs: 120_000, // the technical guide sets the request timeout at 120 seconds
  };
}

// ---------- Belgian enterprise number ----------

/**
 * Normalise a Belgian enterprise (KBO/BCE) or VAT number to 10 digits and check its mod-97 checksum.
 * Accepts "0203.201.340", "BE 0203 201 340", "BE0203201340" and nine-digit legacy numbers.
 */
export function parseEnterpriseNumber(input: string): { valid: boolean; number: string; formatted: string; reason?: string } {
  let digits = String(input ?? "")
    .replace(/^\s*BE/i, "")
    .replace(/[\s.\-]/g, "");
  if (/^\d{9}$/.test(digits)) digits = `0${digits}`;
  const formatted = /^\d{10}$/.test(digits) ? `${digits.slice(0, 4)}.${digits.slice(4, 7)}.${digits.slice(7)}` : digits;
  if (!/^\d{10}$/.test(digits)) {
    return { valid: false, number: digits, formatted, reason: "An enterprise number has 10 digits (9 for old numbers, which get a leading 0)." };
  }
  if (digits[0] !== "0" && digits[0] !== "1") {
    return { valid: false, number: digits, formatted, reason: "An enterprise number starts with 0 or 1." };
  }
  const check = 97 - (Number(digits.slice(0, 8)) % 97);
  if (check !== Number(digits.slice(8))) {
    return { valid: false, number: digits, formatted, reason: `The check digits should be ${String(check).padStart(2, "0")} for these first eight digits.` };
  }
  return { valid: true, number: digits, formatted };
}

export function requireEnterpriseNumber(input: string): string {
  const p = parseEnterpriseNumber(input);
  if (!p.valid) throw new CbsoError(`"${input}" is not a valid Belgian enterprise number. ${p.reason}`);
  return p.number;
}

/** Filing reference numbers look like 2021-00000148. Checked loosely, because the schema only says "string". */
export function requireReference(input: string): string {
  const ref = String(input ?? "").trim();
  if (!/^[0-9A-Za-z][0-9A-Za-z_-]{3,39}$/.test(ref)) {
    throw new CbsoError(`"${input}" does not look like a CBSO reference number (example: 2021-00000148).`);
  }
  return ref;
}

// ---------- zip (daily extracts arrive as a zip of JSON files) ----------

/** Read the entries of a zip archive with node:zlib. Supports stored and deflated entries, not zip64. */
export function unzip(buf: Buffer): { name: string; data: Buffer }[] {
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 22 - 65535); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new CbsoError("The answer is not a zip archive (no end-of-central-directory record).");
  const count = buf.readUInt16LE(eocd + 10);
  let offset = buf.readUInt32LE(eocd + 16);
  if (count === 0xffff || offset === 0xffffffff) throw new CbsoError("The zip archive uses zip64, which this server does not read.");
  const out: { name: string; data: Buffer }[] = [];
  for (let n = 0; n < count; n++) {
    if (buf.readUInt32LE(offset) !== 0x02014b50) throw new CbsoError("The zip archive has a damaged central directory.");
    const method = buf.readUInt16LE(offset + 10);
    const compressedSize = buf.readUInt32LE(offset + 20);
    const nameLen = buf.readUInt16LE(offset + 28);
    const extraLen = buf.readUInt16LE(offset + 30);
    const commentLen = buf.readUInt16LE(offset + 32);
    const localOffset = buf.readUInt32LE(offset + 42);
    const name = buf.subarray(offset + 46, offset + 46 + nameLen).toString("utf8");
    const dataStart = localOffset + 30 + buf.readUInt16LE(localOffset + 26) + buf.readUInt16LE(localOffset + 28);
    const raw = buf.subarray(dataStart, dataStart + compressedSize);
    if (!name.endsWith("/")) {
      if (method === 0) out.push({ name, data: Buffer.from(raw) });
      else if (method === 8) out.push({ name, data: zlib.inflateRawSync(raw) });
      else throw new CbsoError(`The zip entry "${name}" uses compression method ${method}, which this server does not read.`);
    }
    offset += 46 + nameLen + extraLen + commentLen;
  }
  return out;
}

// ---------- client ----------

export interface RawResponse {
  status: number;
  contentType: string;
  body: Buffer;
}

export class CbsoClient {
  private readonly cache = new Map<string, { expires: number; value: unknown }>();

  constructor(public readonly config: CbsoConfig) {}

  get configured(): boolean {
    return Boolean(this.config.subscriptionKey);
  }
  get extractsConfigured(): boolean {
    return Boolean(this.config.extractsKey);
  }

  private keyFor(api: ApiName): string {
    if (api === "extracts") {
      if (!this.config.extractsKey) {
        throw new CbsoError(
          "NBB_CBSO_EXTRACTS_SUBSCRIPTION_KEY is not set. Daily lists come from the separate 'Extracts' product: " +
            "subscribe to it on https://developer.cbso.nbb.be and put its key in that variable.",
        );
      }
      return this.config.extractsKey;
    }
    if (!this.config.subscriptionKey) {
      throw new CbsoError(
        "NBB_CBSO_SUBSCRIPTION_KEY is not set. Get a key for the 'Authentic Data' product on https://developer.cbso.nbb.be (see README).",
      );
    }
    return this.config.subscriptionKey;
  }

  /** One GET against https://<host>/<api><path>. Throws CbsoError with the HTTP status and the NBB's message. */
  async get(api: ApiName, path: string, accept: string, query: Record<string, string | number | undefined> = {}): Promise<RawResponse> {
    const key = this.keyFor(api);
    const url = new URL(`${this.config.baseUrl}/${api}${path}`);
    for (const [k, v] of Object.entries(query)) if (v !== undefined) url.searchParams.set(k, String(v));
    const doFetch = this.config.fetchImpl ?? fetch;
    let res: Response;
    try {
      res = await doFetch(url.toString(), {
        method: "GET",
        headers: {
          "NBB-CBSO-Subscription-Key": key,
          "X-Request-Id": crypto.randomUUID(), // a fresh type-4 UUID per request, as the NBB asks
          Accept: accept,
        },
        signal: AbortSignal.timeout(this.config.timeoutMs),
      });
    } catch (e) {
      const why = e instanceof Error ? e.message : String(e);
      throw new CbsoError(`Could not reach the NBB CBSO web service at ${url.origin}: ${why}`);
    }
    const body = Buffer.from(await res.arrayBuffer());
    const contentType = res.headers.get("content-type") ?? "";
    if (!res.ok) throw new CbsoError(describeError(res.status, body, res.headers.get("retry-after"), api), res.status);
    return { status: res.status, contentType, body };
  }

  private async cached<T>(cacheKey: string, load: () => Promise<T>): Promise<T> {
    const ttl = this.config.cacheSeconds * 1000;
    const hit = this.cache.get(cacheKey);
    if (ttl > 0 && hit && hit.expires > Date.now()) return hit.value as T;
    const value = await load();
    if (ttl > 0) {
      if (this.cache.size > 500) this.cache.clear();
      this.cache.set(cacheKey, { expires: Date.now() + ttl, value });
    }
    return value;
  }

  private parseJson(raw: RawResponse, what: string): any {
    try {
      return JSON.parse(raw.body.toString("utf8"));
    } catch {
      throw new CbsoError(`The NBB CBSO web service answered HTTP ${raw.status} for ${what}, but the body is not JSON (${raw.contentType || "no content type"}).`);
    }
  }

  /** GET /authentic/legalEntity/{legalEntityId}/references[?year=] */
  async listReferences(enterpriseNumber: string, year?: number): Promise<any[]> {
    const id = requireEnterpriseNumber(enterpriseNumber);
    return this.cached(`refs:${id}:${year ?? ""}`, async () => {
      const raw = await this.get("authentic", `/legalEntity/${id}/references`, MEDIA.json, { year });
      const data = this.parseJson(raw, "the list of references");
      if (!Array.isArray(data)) throw new CbsoError("The NBB CBSO web service did not return a list of references.");
      return data;
    });
  }

  /** GET /authentic/deposit/{referenceNumber}/reference */
  async getReference(reference: string): Promise<any> {
    const ref = requireReference(reference);
    return this.cached(`ref:${ref}`, async () => {
      const raw = await this.get("authentic", `/deposit/${ref}/reference`, MEDIA.json);
      const data = this.parseJson(raw, `reference ${ref}`);
      return Array.isArray(data) ? data[0] : data;
    });
  }

  /** GET /authentic/deposit/{referenceNumber}/accountingData with Accept: application/x.jsonxbrl */
  async getAccountingData(reference: string): Promise<any> {
    const ref = requireReference(reference);
    return this.cached(`data:${ref}`, async () => {
      const raw = await this.get("authentic", `/deposit/${ref}/accountingData`, MEDIA.jsonXbrl);
      return this.parseJson(raw, `the structured data of ${ref}`);
    });
  }

  /** GET /authentic/deposit/{referenceNumber}/accountingData with Accept: application/pdf. Not cached. */
  async getPdf(reference: string): Promise<Buffer> {
    const ref = requireReference(reference);
    const raw = await this.get("authentic", `/deposit/${ref}/accountingData`, MEDIA.pdf);
    if (raw.body.subarray(0, 5).toString("latin1") !== "%PDF-") {
      throw new CbsoError(`The NBB CBSO web service answered HTTP ${raw.status} for the PDF of ${ref}, but the body is not a PDF (${raw.contentType || "no content type"}).`);
    }
    return raw.body;
  }

  /** GET /extracts/batch/{date}/references with Accept: application/x.zip+json. Returns every reference found in the zip. */
  async listDailyReferences(date: string): Promise<any[]> {
    return this.cached(`daily:${date}`, async () => {
      const raw = await this.get("extracts", `/batch/${date}/references`, MEDIA.zipJson);
      const out: any[] = [];
      for (const entry of unzip(raw.body)) {
        if (!entry.name.toLowerCase().endsWith(".json")) continue;
        let parsed: unknown;
        try {
          parsed = JSON.parse(entry.data.toString("utf8"));
        } catch {
          throw new CbsoError(`The file "${entry.name}" in the daily extract of ${date} is not valid JSON.`);
        }
        if (Array.isArray(parsed)) out.push(...parsed);
        else if (parsed && typeof parsed === "object") out.push(parsed);
      }
      // The zip's file layout is not documented beyond "a list of references in JSON". Refuse to guess when it is something else.
      const bad = out.filter((r) => !r || typeof r !== "object" || typeof (r as any).ReferenceNumber !== "string");
      if (bad.length) {
        throw new CbsoError(
          `The daily extract of ${date} holds ${bad.length} JSON item(s) without a ReferenceNumber, so this server cannot read it as a list of references.`,
        );
      }
      return out;
    });
  }
}

/** Turn an error answer into one clear sentence: HTTP status, the NBB's own message, and what to do about it. */
export function describeError(status: number, body: Buffer, retryAfter: string | null, api: ApiName): string {
  const text = body.toString("utf8").trim();
  let vendor = "";
  try {
    const j = JSON.parse(text);
    // Azure API Management gateway: { statusCode, message }. CBSO application: problem+json { title, status, violations[] }.
    const parts = [j.message, j.title, j.detail].filter((p) => typeof p === "string" && p);
    if (Array.isArray(j.violations)) {
      for (const v of j.violations) {
        const line = [v?.field, v?.defaultMessage ?? v?.messageKey].filter(Boolean).join(": ");
        if (line) parts.push(line);
      }
    }
    vendor = parts.join(" | ");
  } catch {
    vendor = text.slice(0, 300);
  }
  const product = api === "extracts" ? "Extracts" : "Authentic Data";
  const keyVar = api === "extracts" ? "NBB_CBSO_EXTRACTS_SUBSCRIPTION_KEY" : "NBB_CBSO_SUBSCRIPTION_KEY";
  let hint = "";
  if (status === 401) hint = ` Check ${keyVar}: it must be the key of an approved '${product}' subscription on the matching environment (production keys do not work on the test host and the other way round).`;
  else if (status === 403) hint = ` The key is known but not allowed here. The '${product}' subscription may still be waiting for the NBB's approval.`;
  else if (status === 404) hint = " Probably nothing at this address (the NBB documents only 400 and 500, so this reading is unverified): the number or reference may be wrong, or the filing has no document in the requested format (JSON exists only for XBRL filings filed from 4 April 2022).";
  else if (status === 429) hint = ` The NBB is limiting the number of calls.${retryAfter ? ` Retry after ${retryAfter} seconds.` : " Wait before trying again."}`;
  return `NBB CBSO answered HTTP ${status}${vendor ? `: ${vendor}` : " without a message."}${hint}`;
}
