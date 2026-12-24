/**
 * Minimal client for the Combell API v2 (https://api.combell.com/v2/documentation).
 *
 * Every request is signed with HMAC-SHA256 as the documentation's "Authentication"
 * chapter describes. Endpoints, parameters and response fields come from the
 * OpenAPI file Combell publishes at
 * https://api.combell.com/v2/documentation/swagger-v2.json (read 2026-12-15).
 *
 * Read-only by default: anything other than GET is refused before a request
 * leaves the process unless COMBELL_ALLOW_WRITE=1.
 */
import crypto from "node:crypto";

export const DEFAULT_BASE_URL = "https://api.combell.com";
export const API_VERSION_PATH = "/v2";

export type QueryValue = string | number | boolean | undefined;
export type Query = Record<string, QueryValue>;
export type HttpMethod = "GET" | "POST" | "PUT" | "DELETE";

export interface CombellConfig {
  apiKey: string;
  apiSecret: string;
  /** Scheme and host only; the client adds /v2 itself because /v2 is part of the signed path. */
  baseUrl: string;
  allowWrite: boolean;
  cacheSeconds: number;
  timeoutMs: number;
  fetchImpl?: typeof fetch;
  /** Test hooks: fixed clock (unix seconds) and nonce. */
  now?: () => number;
  nonce?: () => string;
}

export class CombellError extends Error {
  constructor(
    message: string,
    readonly status?: number,
    readonly codes: string[] = [],
  ) {
    super(message);
  }
}

export interface Paging {
  skipped: number | null;
  take: number | null;
  totalResults: number | null;
}

export interface RateLimit {
  limit: number | null;
  usage: number | null;
  remaining: number | null;
  resetSeconds: number | null;
}

export interface CombellResponse<T = any> {
  status: number;
  data: T;
  paging: Paging | null;
  location: string | null;
}

export function resolveBaseUrl(env: NodeJS.ProcessEnv = process.env): string {
  const raw = env.COMBELL_BASE_URL?.trim() || DEFAULT_BASE_URL;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new CombellError(`COMBELL_BASE_URL is not a valid URL: "${raw}".`);
  }
  if (url.protocol !== "https:") throw new CombellError("COMBELL_BASE_URL must use https.");
  if (url.pathname !== "/" && url.pathname !== "") {
    throw new CombellError("COMBELL_BASE_URL must be scheme and host only (for example https://api.combell.com); /v2 is added by the client.");
  }
  return url.origin;
}

export function writeEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.COMBELL_ALLOW_WRITE === "1";
}

export function configFromEnv(env: NodeJS.ProcessEnv = process.env): CombellConfig {
  const cache = Number(env.COMBELL_CACHE_SECONDS ?? 60);
  return {
    apiKey: env.COMBELL_API_KEY?.trim() ?? "",
    apiSecret: env.COMBELL_API_SECRET?.trim() ?? "",
    baseUrl: resolveBaseUrl(env),
    allowWrite: writeEnabled(env),
    cacheSeconds: Number.isFinite(cache) && cache >= 0 ? cache : 60,
    timeoutMs: 30_000,
  };
}

// ---------- signing ----------

/**
 * URL-encode the way Combell's own PHP client does (PHP urlencode): everything
 * except letters, digits and "-_." is percent-encoded with uppercase hex, a
 * space becomes "+".
 */
export function urlEncodeForSignature(s: string): string {
  return encodeURIComponent(s)
    .replace(/[!'()*~]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)
    .replace(/%20/g, "+");
}

/**
 * The string that is fed to HMAC-SHA256, per the documentation:
 * api key + lowercased method + urlencoded lowercased path and query (starting with /v2)
 * + unix timestamp in seconds + nonce + base64(md5(body)) when there is a body.
 */
export function buildStringToSign(p: {
  apiKey: string;
  method: string;
  /** Decoded path and query string, e.g. /v2/domains?skip=0&take=10 */
  pathAndQuery: string;
  timestamp: number;
  nonce: string;
  body?: string;
}): string {
  const content = p.body ? crypto.createHash("md5").update(p.body, "utf8").digest("base64") : "";
  return (
    p.apiKey + p.method.toLowerCase() + urlEncodeForSignature(p.pathAndQuery.toLowerCase()) + p.timestamp + p.nonce + content
  );
}

/** Authorization header value: "hmac <apikey>:<signature>:<nonce>:<timestamp>". */
export function buildAuthorizationHeader(p: {
  apiKey: string;
  apiSecret: string;
  method: string;
  pathAndQuery: string;
  timestamp: number;
  nonce: string;
  body?: string;
}): string {
  const signature = crypto.createHmac("sha256", p.apiSecret).update(buildStringToSign(p), "utf8").digest("base64");
  return `hmac ${p.apiKey}:${signature}:${p.nonce}:${p.timestamp}`;
}

// ---------- path and query building ----------

const SAFE_VALUE = /^[A-Za-z0-9._@+-]+$/;

/**
 * Values that end up in the URL (domain names, mailbox names, ids, fingerprints).
 * Only plain characters are accepted, so the signed string and the URL the
 * server sees can never differ.
 */
export function safeValue(label: string, value: string | number): string {
  const s = String(value).trim();
  if (!s || !SAFE_VALUE.test(s)) {
    throw new CombellError(
      `Invalid ${label} "${s}": only letters, digits and . _ @ + - are accepted. Write internationalised domain names in punycode (xn--...).`,
    );
  }
  return s;
}

/** Domain names and e-mail addresses are case-insensitive; Combell signs the lowercased path. */
export function domainValue(label: string, value: string): string {
  return safeValue(label, value).toLowerCase();
}

function buildTarget(path: string, query: Query = {}) {
  if (!path.startsWith("/")) throw new CombellError(`Internal error: path must start with "/": ${path}`);
  const segments = path.split("/").slice(1);
  for (const seg of segments) safeValue("path segment", seg);
  const pairs = Object.entries(query)
    .filter(([, v]) => v !== undefined && v !== "")
    .map(([k, v]) => [k, safeValue(`query parameter ${k}`, String(v))] as const);
  const decodedPath = `${API_VERSION_PATH}/${segments.join("/")}`;
  const decoded = pairs.length ? `${decodedPath}?${pairs.map(([k, v]) => `${k}=${v}`).join("&")}` : decodedPath;
  const encodedPath = `${API_VERSION_PATH}/${segments.map(encodeURIComponent).join("/")}`;
  const encoded = pairs.length
    ? `${encodedPath}?${pairs.map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join("&")}`
    : encodedPath;
  return { decoded, encoded };
}

function headerNumber(res: Response, name: string): number | null {
  const v = res.headers.get(name);
  if (v === null || v.trim() === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

/** Friendlier hints for the documented error codes people actually hit. */
function hint(status: number, codes: string[], rate: RateLimit, retryAfter: string | null): string {
  if (status === 429) {
    const wait = retryAfter ?? (rate.resetSeconds !== null ? String(rate.resetSeconds) : null);
    return ` Rate limit reached${wait ? `; retry after ${wait} seconds` : ""}.`;
  }
  if (codes.includes("ip_address_not_whitelisted")) {
    return " Add the public IP address of the machine running this server to the API IP whitelist in the Combell control panel.";
  }
  if (codes.includes("authorization_hmac_invalid")) {
    return " Check COMBELL_API_KEY and COMBELL_API_SECRET, and that this machine's clock is correct.";
  }
  if (status === 401) {
    return " Check COMBELL_API_KEY and COMBELL_API_SECRET, the IP whitelist in the Combell control panel and this machine's clock.";
  }
  return "";
}

function describeErrorBody(text: string): { message: string; codes: string[] } {
  const trimmed = text.trim();
  if (!trimmed) return { message: "", codes: [] };
  let parsed: any;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    return { message: trimmed.slice(0, 500), codes: [] };
  }
  const list: any[] = Array.isArray(parsed?.validation_errors) ? parsed.validation_errors : Array.isArray(parsed) ? parsed : [parsed];
  const codes: string[] = [];
  const parts: string[] = [];
  for (const e of list) {
    if (e && typeof e === "object" && (e.error_code || e.error_text)) {
      if (e.error_code) codes.push(String(e.error_code));
      parts.push([e.error_code, e.error_text].filter(Boolean).join(": "));
    }
  }
  if (parts.length) return { message: parts.join("; "), codes };
  return { message: JSON.stringify(parsed).slice(0, 500), codes };
}

export class CombellClient {
  private readonly cache = new Map<string, { expires: number; value: CombellResponse }>();
  /** Signed requests sent, as "METHOD /v2/...". Useful in tests. */
  readonly calls: string[] = [];
  lastRateLimit: RateLimit | null = null;

  constructor(readonly config: CombellConfig) {}

  get configured(): boolean {
    return Boolean(this.config.apiKey && this.config.apiSecret);
  }

  get allowWrite(): boolean {
    return this.config.allowWrite;
  }

  private assertConfigured() {
    if (!this.config.apiKey || !this.config.apiSecret) {
      throw new CombellError(
        "Combell is not connected yet: set COMBELL_API_KEY and COMBELL_API_SECRET (created in the Combell control panel) in the server's environment.",
      );
    }
  }

  async request<T = any>(method: HttpMethod, path: string, opts: { query?: Query; body?: unknown } = {}): Promise<CombellResponse<T>> {
    if (method !== "GET" && !this.config.allowWrite) {
      throw new CombellError(`Refused: ${method} ${path} changes data and COMBELL_ALLOW_WRITE is not 1.`);
    }
    this.assertConfigured();
    const target = buildTarget(path, opts.query);

    const ttl = this.config.cacheSeconds * 1000;
    if (method === "GET" && ttl > 0) {
      const hit = this.cache.get(target.decoded);
      if (hit && hit.expires > Date.now()) return hit.value as CombellResponse<T>;
    }

    const body = opts.body === undefined ? undefined : JSON.stringify(opts.body);
    const timestamp = this.config.now ? this.config.now() : Math.floor(Date.now() / 1000);
    const nonce = this.config.nonce ? this.config.nonce() : crypto.randomBytes(12).toString("hex");
    const headers: Record<string, string> = {
      Accept: "application/json",
      Authorization: buildAuthorizationHeader({
        apiKey: this.config.apiKey,
        apiSecret: this.config.apiSecret,
        method,
        pathAndQuery: target.decoded,
        timestamp,
        nonce,
        body,
      }),
    };
    if (body !== undefined) headers["Content-Type"] = "application/json";

    const label = `${method} ${target.decoded}`;
    this.calls.push(label);
    const doFetch = this.config.fetchImpl ?? fetch;
    let res: Response;
    try {
      res = await doFetch(`${this.config.baseUrl}${target.encoded}`, {
        method,
        headers,
        body,
        redirect: "manual",
        signal: AbortSignal.timeout(this.config.timeoutMs),
      });
    } catch (e) {
      throw new CombellError(`Network error calling Combell (${label}): ${e instanceof Error ? e.message : e}`);
    }

    const rate: RateLimit = {
      limit: headerNumber(res, "X-RateLimit-Limit"),
      usage: headerNumber(res, "X-RateLimit-Usage"),
      remaining: headerNumber(res, "X-RateLimit-Remaining"),
      resetSeconds: headerNumber(res, "X-RateLimit-Reset"),
    };
    this.lastRateLimit = rate;
    const text = await res.text();

    if (res.status < 200 || res.status >= 300) {
      const { message, codes } = describeErrorBody(text);
      const location = res.headers.get("Location");
      throw new CombellError(
        `Combell returned HTTP ${res.status} for ${label}${message ? `: ${message}` : res.statusText ? `: ${res.statusText}` : ""}.` +
          (location ? ` Location: ${location}.` : "") +
          hint(res.status, codes, rate, res.headers.get("Retry-After")),
        res.status,
        codes,
      );
    }

    let data: any = null;
    if (text.trim()) {
      try {
        data = JSON.parse(text);
      } catch {
        throw new CombellError(`Combell returned HTTP ${res.status} with a body that is not JSON for ${label}.`, res.status);
      }
    }
    const total = headerNumber(res, "X-Paging-TotalResults");
    const out: CombellResponse<T> = {
      status: res.status,
      data,
      paging:
        total === null && res.headers.get("X-Paging-Take") === null
          ? null
          : { skipped: headerNumber(res, "X-Paging-Skipped"), take: headerNumber(res, "X-Paging-Take"), totalResults: total },
      location: res.headers.get("Location"),
    };

    if (method === "GET") {
      if (ttl > 0) this.cache.set(target.decoded, { expires: Date.now() + ttl, value: out });
    } else {
      this.cache.clear(); // a change makes cached reads stale
    }
    return out;
  }

  get<T = any>(path: string, query?: Query) {
    return this.request<T>("GET", path, { query });
  }

  /**
   * Read a whole paged collection by following skip/take until
   * X-Paging-TotalResults is reached. Fails loudly instead of returning a
   * partial list when the collection is larger than `maxItems`.
   */
  async getAll<T = any>(path: string, query: Query = {}, maxItems = 5000): Promise<T[]> {
    const items: T[] = [];
    const pageSize = 100;
    for (;;) {
      const res = await this.get<T[]>(path, { ...query, skip: items.length, take: pageSize });
      const page = Array.isArray(res.data) ? res.data : [];
      items.push(...page);
      const total = res.paging?.totalResults ?? null;
      if (page.length === 0) break;
      if (total !== null && items.length >= total) break;
      if (items.length >= maxItems) {
        throw new CombellError(
          `More than ${maxItems} items in ${path}; this tool reads the whole collection. Use the paged variant with skip and take instead.`,
        );
      }
    }
    return items;
  }
}
