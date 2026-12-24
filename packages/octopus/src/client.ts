/**
 * Minimal client for the Octopus REST API (Octopus boekhouden, Belgium).
 *
 * Every path, parameter, header and field name here comes from the vendor's
 * OpenAPI document at https://service.inaras.be/octopus-rest-api/v1/openapi.json
 * (Swagger UI: https://service.inaras.be/octopus-rest-api/swagger/) and the
 * manual at https://login.octopus.be/manual/NL/manual-api.htm, read Dec 2026.
 *
 * Flow (manual, "Quick start"): POST /authentication with the software house
 * ID and user credentials gives a token (10 minutes). POST /dossiers with that
 * token and a dossier ID gives a dossier token (10 minutes), which every
 * dossier call needs in the `dossierToken` header.
 *
 * Only operations in OPERATIONS can be called. The two that change data are
 * refused unless OCTOPUS_ALLOW_WRITE=1.
 */

export const DEFAULT_BASE_URL = "https://service.inaras.be/octopus-rest-api/v1";

export interface Operation {
  method: "GET" | "POST" | "PUT";
  /** Path template as in the OpenAPI document. */
  path: string;
  /** "none": no token. "user": `Token` header. "dossier": `dossierToken` header. */
  auth: "none" | "user" | "dossier";
  /** True when the call changes data in Octopus. */
  write: boolean;
  /** "Maximum allowed calls per day" from the operation description, when stated. */
  maxCallsPerDay: number | null;
  /** Rarely changing lists with a limit of 2 calls per day: cached with the long reference TTL. */
  reference?: boolean;
}

/** Every Octopus operation this server may call, keyed by the operationId in the OpenAPI document. */
export const OPERATIONS = {
  getApiVersion: { method: "GET", path: "/about/version", auth: "none", write: false, maxCallsPerDay: null },
  authenticateUser: { method: "POST", path: "/authentication", auth: "none", write: false, maxCallsPerDay: null },
  getDossiers: { method: "GET", path: "/dossiers", auth: "user", write: false, maxCallsPerDay: 150 },
  connectDossier: { method: "POST", path: "/dossiers", auth: "user", write: false, maxCallsPerDay: 150 },
  getBookyears: { method: "GET", path: "/dossiers/{dossierId}/bookyears", auth: "dossier", write: false, maxCallsPerDay: 24 },
  getJournals: { method: "GET", path: "/dossiers/{dossierId}/bookyears/{bookyearId}/journals", auth: "dossier", write: false, maxCallsPerDay: 24 },
  getFinancialJournalBalance: { method: "GET", path: "/dossiers/{dossierId}/bookyears/{bookyearId}/journals/{journalKey}", auth: "dossier", write: false, maxCallsPerDay: 24 },
  getAccounts: { method: "GET", path: "/dossiers/{dossierId}/accounts", auth: "dossier", write: false, maxCallsPerDay: 2, reference: true },
  getModifiedAccountAmounts: { method: "GET", path: "/dossiers/{dossierId}/accounts/amounts/modified", auth: "dossier", write: false, maxCallsPerDay: 48 },
  getVatCodes: { method: "GET", path: "/dossiers/{dossierId}/vatcodes", auth: "dossier", write: false, maxCallsPerDay: 2, reference: true },
  getCostCentres: { method: "GET", path: "/dossiers/{dossierId}/costcentres", auth: "dossier", write: false, maxCallsPerDay: 2, reference: true },
  // 2 calls per day without search parameters, 400 with (operation description).
  getRelations: { method: "GET", path: "/dossiers/{dossierId}/relations", auth: "dossier", write: false, maxCallsPerDay: null },
  getReportOpenClient: { method: "POST", path: "/dossiers/{dossierId}/reports/clients/open", auth: "dossier", write: false, maxCallsPerDay: 24 },
  getReportOpenSupplier: { method: "POST", path: "/dossiers/{dossierId}/reports/suppliers/open", auth: "dossier", write: false, maxCallsPerDay: 24 },
  getReportHistoryClient: { method: "POST", path: "/dossiers/{dossierId}/reports/clients/history", auth: "dossier", write: false, maxCallsPerDay: 24 },
  getReportHistorySupplier: { method: "POST", path: "/dossiers/{dossierId}/reports/suppliers/history", auth: "dossier", write: false, maxCallsPerDay: 24 },
  getReportHistoryAccount: { method: "POST", path: "/dossiers/{dossierId}/reports/accounts/history", auth: "dossier", write: false, maxCallsPerDay: 24 },
  getBuySellBooking: { method: "GET", path: "/dossiers/{dossierId}/buysellbookings", auth: "dossier", write: false, maxCallsPerDay: 10 },
  getFinancialDiversBooking: { method: "GET", path: "/dossiers/{dossierId}/financialdiversbookings", auth: "dossier", write: false, maxCallsPerDay: 10 },
  getReportModifiedBooking: { method: "GET", path: "/dossiers/{dossierId}/bookyears/{bookyearId}/bookings/modified", auth: "dossier", write: false, maxCallsPerDay: 48 },
  getUnbalancedInvoices: { method: "GET", path: "/dossiers/{dossierId}/bank/invoices", auth: "dossier", write: false, maxCallsPerDay: 48 },
  getRappelInformation: { method: "GET", path: "/dossiers/{dossierId}/rappels", auth: "dossier", write: false, maxCallsPerDay: 400 },
  insertUpdateRelation: { method: "PUT", path: "/dossiers/{dossierId}/relations", auth: "dossier", write: true, maxCallsPerDay: 400 },
  insertBuySellBooking: { method: "POST", path: "/dossiers/{dossierId}/buysellbookings", auth: "dossier", write: true, maxCallsPerDay: 400 },
} as const satisfies Record<string, Operation>;

export type OperationId = keyof typeof OPERATIONS;

/** Tokens are valid for 10 minutes (manual); renew a minute early. */
const TOKEN_LIFETIME_MS = 9 * 60 * 1000;

export interface OctopusConfig {
  softwareHouseUuid: string;
  user: string;
  password: string;
  /** Default dossier; tools can override it per call. */
  dossierId?: number;
  baseUrl: string;
  /** Locale put in the dossier token: 0 dossier default, 1 NL, 2 FR, 3 EN, 4 DE. */
  localeId: number;
  allowWrite: boolean;
  cacheSeconds: number;
  referenceCacheSeconds: number;
  timeoutMs: number;
  fetchImpl?: typeof fetch;
  now?: () => number;
}

export class OctopusError extends Error {
  constructor(
    message: string,
    /** HTTP status from Octopus, when the error came from a response. */
    readonly status?: number,
    /** `errorCode` from the vendor's ErrorResult body, when present. */
    readonly errorCode?: number,
    /** operationId of the call that failed. */
    readonly operation?: string,
  ) {
    super(message);
  }
}

function nonNegative(raw: string | undefined, fallback: number): number {
  if (raw === undefined || raw.trim() === "") return fallback;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? n : fallback;
}

export function configFromEnv(env: NodeJS.ProcessEnv = process.env): OctopusConfig {
  const base = env.OCTOPUS_BASE_URL?.trim() || DEFAULT_BASE_URL;
  const dossierRaw = env.OCTOPUS_DOSSIER_ID?.trim();
  let dossierId: number | undefined;
  if (dossierRaw) {
    dossierId = Number(dossierRaw);
    if (!Number.isInteger(dossierId)) throw new OctopusError(`OCTOPUS_DOSSIER_ID must be a whole number, got "${dossierRaw}".`);
  }
  const locale = nonNegative(env.OCTOPUS_LOCALE_ID, 0);
  if (!Number.isInteger(locale) || locale > 4) throw new OctopusError("OCTOPUS_LOCALE_ID must be 0 (dossier default), 1 (NL), 2 (FR), 3 (EN) or 4 (DE).");
  return {
    softwareHouseUuid: env.OCTOPUS_SOFTWARE_HOUSE_UUID?.trim() ?? "",
    user: env.OCTOPUS_USER?.trim() ?? "",
    password: env.OCTOPUS_PASSWORD ?? "",
    dossierId,
    baseUrl: base.replace(/\/+$/, ""),
    localeId: locale,
    allowWrite: env.OCTOPUS_ALLOW_WRITE === "1",
    cacheSeconds: nonNegative(env.OCTOPUS_CACHE_SECONDS, 600),
    referenceCacheSeconds: nonNegative(env.OCTOPUS_REFERENCE_CACHE_SECONDS, 43_200),
    timeoutMs: 30_000,
  };
}

/**
 * Octopus timestamps are "yyyy-MM-dd HH:mm:ss.SSS" (OpenAPI examples, e.g. "2020-02-08 14:55:00.000").
 * Accepts YYYY-MM-DD, or a date with a time separated by a space or "T".
 */
export function toOctopusTimestamp(input: string): string {
  const m = /^(\d{4}-\d{2}-\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?)?$/.exec(input.trim());
  if (!m) throw new OctopusError(`"${input}" is not a date. Use YYYY-MM-DD or YYYY-MM-DD HH:mm:ss.`);
  const [, date, hh = "00", mm = "00", ss = "00", ms = "0"] = m;
  return `${date} ${hh}:${mm}:${ss}.${ms.padEnd(3, "0")}`;
}

type Scalar = string | number | boolean | undefined;

export interface RequestOptions {
  /** Values for {placeholders} in the path, except dossierId. */
  path?: Record<string, string | number>;
  query?: Record<string, Scalar>;
  body?: unknown;
  /** Dossier to work on; falls back to OCTOPUS_DOSSIER_ID. */
  dossierId?: number;
}

export interface OctopusResponse {
  status: number;
  data: any;
}

export class OctopusClient {
  private token: { value: string; expires: number } | null = null;
  private readonly dossierTokens = new Map<number, { value: string; expires: number }>();
  private readonly cache = new Map<string, { expires: number; value: OctopusResponse }>();
  /** operationIds in call order, for tests and debugging. */
  readonly calls: string[] = [];

  constructor(readonly config: OctopusConfig) {}

  get configured(): boolean {
    return Boolean(this.config.softwareHouseUuid && this.config.user && this.config.password);
  }

  private now(): number {
    return (this.config.now ?? Date.now)();
  }

  private assertConfigured() {
    const missing = [
      !this.config.softwareHouseUuid && "OCTOPUS_SOFTWARE_HOUSE_UUID",
      !this.config.user && "OCTOPUS_USER",
      !this.config.password && "OCTOPUS_PASSWORD",
    ].filter(Boolean);
    if (missing.length) {
      throw new OctopusError(
        `Octopus is not connected yet: ${missing.join(", ")} not set. The software house ID comes from Octopus support; user and password are an Octopus login with the webservice module.`,
      );
    }
  }

  resolveDossierId(explicit?: number): number {
    const id = explicit ?? this.config.dossierId;
    if (id === undefined) {
      throw new OctopusError("No dossier chosen. Pass dossierId (see octopus_list_dossiers) or set OCTOPUS_DOSSIER_ID.");
    }
    return id;
  }

  /** One HTTP exchange. Throws OctopusError with the HTTP status and the vendor's message on any non-2xx answer. */
  private async http(opId: OperationId, url: string, headers: Record<string, string>, body: unknown): Promise<OctopusResponse> {
    const op: Operation = OPERATIONS[opId];
    const doFetch = this.config.fetchImpl ?? fetch;
    this.calls.push(opId);
    let res: Response;
    try {
      res = await doFetch(url, {
        method: op.method,
        headers: { Accept: "application/json, text/plain", ...(body !== undefined ? { "Content-Type": "application/json" } : {}), ...headers },
        body: body !== undefined ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(this.config.timeoutMs),
      });
    } catch (e) {
      throw new OctopusError(`Network error calling Octopus (${opId}): ${e instanceof Error ? e.message : e}`);
    }
    const text = await res.text();
    let data: any = text;
    if ((res.headers.get("content-type") ?? "").includes("json") && text !== "") {
      try {
        data = JSON.parse(text);
      } catch {
        throw new OctopusError(`Octopus returned HTTP ${res.status} with unreadable JSON for ${opId}.`, res.status);
      }
    }
    if (!res.ok) {
      // ErrorResult in the OpenAPI document (and the live sample): errorCode, errorMessage, technicalInfo.
      // The manual's "API Error Handling" page names them octopusErrorCode, description, technicalDescription; read both.
      const parts: string[] = [];
      if (data && typeof data === "object") {
        const message = data.errorMessage ?? data.description;
        const technical = data.technicalInfo ?? data.technicalDescription;
        const code = data.errorCode ?? data.octopusErrorCode;
        if (message) parts.push(String(message));
        if (technical) parts.push(String(technical));
        if (code !== undefined && code !== null) parts.push(`Octopus error code ${code}`);
      } else if (typeof data === "string" && data.trim() && !data.trimStart().startsWith("<")) {
        parts.push(data.trim().slice(0, 300));
      }
      const detail = parts.length ? parts.join(" | ") : "no message in the response body";
      const limit = op.maxCallsPerDay ? ` (Octopus documents a maximum of ${op.maxCallsPerDay} calls per day for this operation.)` : "";
      throw new OctopusError(
        `Octopus returned HTTP ${res.status} for ${opId}: ${detail}${limit}`,
        res.status,
        data && typeof data === "object" && typeof data.errorCode === "number" ? data.errorCode : undefined,
        opId,
      );
    }
    return { status: res.status, data: text === "" ? null : data };
  }

  private async getToken(force = false): Promise<string> {
    this.assertConfigured();
    if (!force && this.token && this.token.expires > this.now()) return this.token.value;
    const { data } = await this.http(
      "authenticateUser",
      `${this.config.baseUrl}/authentication`,
      { softwareHouseUuid: this.config.softwareHouseUuid },
      { user: this.config.user, password: this.config.password },
    );
    const value = typeof data?.token === "string" ? data.token : "";
    if (!value) throw new OctopusError("Octopus authentication answered without a token.");
    this.token = { value, expires: this.now() + TOKEN_LIFETIME_MS };
    return value;
  }

  private async getDossierToken(dossierId: number, force = false): Promise<string> {
    const hit = this.dossierTokens.get(dossierId);
    if (!force && hit && hit.expires > this.now()) return hit.value;
    const token = await this.getToken(force);
    const qs = new URLSearchParams({ dossierId: String(dossierId), localeId: String(this.config.localeId) });
    const { data } = await this.http("connectDossier", `${this.config.baseUrl}/dossiers?${qs}`, { Token: token }, undefined);
    // The OpenAPI schema DossierTokenResult spells the property "Dossiertoken".
    const value = typeof data?.Dossiertoken === "string" ? data.Dossiertoken : "";
    if (!value) throw new OctopusError(`Octopus answered without a dossier token for dossier ${dossierId}.`);
    this.dossierTokens.set(dossierId, { value, expires: this.now() + TOKEN_LIFETIME_MS });
    return value;
  }

  /**
   * Authenticated call to one allowlisted operation. Read answers are cached.
   * On HTTP 401 the tokens are renewed and the call is repeated once, as the
   * manual prescribes ("Automatically refresh the access token whenever the API returns 401").
   */
  async request(opId: OperationId, opts: RequestOptions = {}): Promise<OctopusResponse> {
    const op: Operation | undefined = OPERATIONS[opId];
    if (!op) throw new OctopusError(`Refused: ${String(opId)} is not on the allowlist.`);
    if (opId === "authenticateUser" || opId === "connectDossier") {
      throw new OctopusError(`Refused: ${opId} is handled by the client itself.`);
    }
    if (op.write && !this.config.allowWrite) {
      throw new OctopusError(`Refused: ${opId} changes data in Octopus and OCTOPUS_ALLOW_WRITE=1 is not set.`);
    }
    if (op.auth !== "none") this.assertConfigured();

    const dossierId = op.auth === "dossier" ? this.resolveDossierId(opts.dossierId) : undefined;
    const pathValues: Record<string, string | number> = { ...(opts.path ?? {}) };
    if (dossierId !== undefined) pathValues.dossierId = dossierId;
    const path = op.path.replace(/\{(\w+)\}/g, (_m, name: string) => {
      const v = pathValues[name];
      if (v === undefined || v === "") throw new OctopusError(`Missing ${name} for ${opId}.`);
      return encodeURIComponent(String(v));
    });
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(opts.query ?? {})) if (v !== undefined) qs.set(k, String(v));
    const query = qs.toString();
    const url = `${this.config.baseUrl}${path}${query ? `?${query}` : ""}`;

    const ttl = (op.reference ? Math.max(this.config.referenceCacheSeconds, this.config.cacheSeconds) : this.config.cacheSeconds) * 1000;
    const cacheKey = `${op.method} ${url} ${opts.body === undefined ? "" : JSON.stringify(opts.body)}`;
    if (!op.write && ttl > 0) {
      const hit = this.cache.get(cacheKey);
      if (hit && hit.expires > this.now()) return hit.value;
    }

    const run = async (force: boolean) => {
      const headers: Record<string, string> = {};
      if (op.auth === "user") headers.Token = await this.getToken(force);
      if (op.auth === "dossier") headers.dossierToken = await this.getDossierToken(dossierId!, force);
      return this.http(opId, url, headers, opts.body);
    };
    let value: OctopusResponse;
    try {
      value = await run(false);
    } catch (e) {
      // Only when the data call itself was refused: a 401 on the login is a wrong password, not an expired token.
      if (op.auth !== "none" && e instanceof OctopusError && e.status === 401 && e.operation === opId) value = await run(true);
      else throw e;
    }
    if (op.write) this.cache.clear();
    else if (ttl > 0) this.cache.set(cacheKey, { expires: this.now() + ttl, value });
    return value;
  }
}
