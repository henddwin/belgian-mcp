/**
 * Minimal Strobbo public services client (REST, JSON).
 *
 * Every operation, parameter name and header comes from Strobbo's own OpenAPI
 * document "owr-public-services" 1.104.0, published at
 * https://services.strobbo.com/api/documentation (read again 24 Dec 2026).
 *
 * Only operations on READ_OPERATIONS can be called by default. The few
 * operations on WRITE_OPERATIONS are refused before a request leaves the
 * process unless STROBBO_ALLOW_WRITE=1. Anything else in the Strobbo API
 * (creating employees, clocking, absences import, webhooks, ...) is not
 * reachable through this client at all.
 */

export const DEFAULT_BASE_URL = "https://services.strobbo.com/api";

/** "METHOD /path/{template}" exactly as in the OpenAPI document. */
export const READ_OPERATIONS = new Set([
  "GET /system",
  "GET /workspaces",
  "GET /statutes",
  "GET /employees",
  "GET /employees/{employeeCompanyId}",
  "GET /employees/{employeeCompanyId}/employments",
  "GET /planning",
  "GET /planning/report",
  "GET /planning/open-worktimes",
  "GET /clock/registered",
  "GET /timeclock-aggregation",
  "GET /absences",
  "GET /payroll",
  "GET /payroll/closures",
  "GET /cost-overview",
  "GET /reporting/planned-vs-clocked",
  "GET /reporting/revenue",
  "GET /reporting/wages",
  "GET /reporting/illness",
  "GET /reporting/payroll",
  "GET /reporting/leave-balance",
  "GET /reporting/hourly-revenue",
]);

export const WRITE_OPERATIONS = new Set([
  "POST /planning/open-worktimes",
  "DELETE /planning/open-worktimes/{openWorktimeId}",
  "POST /revenue/daily",
]);

export type QueryValue = string | number | boolean | undefined | Array<string | number>;
export type Query = Record<string, QueryValue>;

export interface RequestOptions {
  path?: Record<string, string | number>;
  query?: Query;
  body?: unknown;
}

export interface StrobboConfig {
  /** Standard authentication: sent as the `ApiKey` header. */
  apiKey: string;
  /** Tenant pool authentication: sent as `TenantPoolApiKey` together with `CompanyExternalIdentifier`. */
  tenantPoolApiKey: string;
  companyExternalIdentifier: string;
  baseUrl: string;
  allowWrite: boolean;
  /** When false (default), national register numbers, bank accounts and PINs are hidden in tool output. */
  includeSensitive: boolean;
  cacheSeconds: number;
  timeoutMs: number;
  fetchImpl?: typeof fetch;
}

export class StrobboError extends Error {
  constructor(
    message: string,
    readonly status?: number,
  ) {
    super(message);
  }
}

export function resolveBaseUrl(env: NodeJS.ProcessEnv = process.env): string {
  const explicit = env.STROBBO_BASE_URL?.trim();
  return (explicit || DEFAULT_BASE_URL).replace(/\/+$/, "");
}

export function configFromEnv(env: NodeJS.ProcessEnv = process.env): StrobboConfig {
  const cache = Number(env.STROBBO_CACHE_SECONDS ?? 60);
  return {
    apiKey: env.STROBBO_API_KEY?.trim() ?? "",
    tenantPoolApiKey: env.STROBBO_TENANT_POOL_API_KEY?.trim() ?? "",
    companyExternalIdentifier: env.STROBBO_COMPANY_EXTERNAL_IDENTIFIER?.trim() ?? "",
    baseUrl: resolveBaseUrl(env),
    allowWrite: env.STROBBO_ALLOW_WRITE?.trim() === "1",
    includeSensitive: env.STROBBO_INCLUDE_SENSITIVE?.trim() === "1",
    cacheSeconds: Number.isFinite(cache) && cache >= 0 ? cache : 60,
    timeoutMs: 30_000,
  };
}

/** Fill "{name}" placeholders of an operation template. */
export function buildPath(template: string, params: Record<string, string | number> = {}): string {
  return template.replace(/\{(\w+)\}/g, (_m, name: string) => {
    const v = params[name];
    if (v === undefined || v === "") throw new StrobboError(`Missing path parameter ${name} for ${template}.`);
    return encodeURIComponent(String(v));
  });
}

/** Arrays become repeated keys (OpenAPI default: style=form, explode=true). */
export function buildQuery(query: Query = {}): string {
  const usp = new URLSearchParams();
  for (const [k, v] of Object.entries(query)) {
    if (v === undefined) continue;
    if (Array.isArray(v)) for (const item of v) usp.append(k, String(item));
    else usp.append(k, String(v));
  }
  const s = usp.toString();
  return s ? `?${s}` : "";
}

/** The vendor's own message from an error body, whatever shape it has. */
export function vendorMessage(text: string): string {
  const trimmed = text.trim();
  if (!trimmed) return "";
  try {
    const j = JSON.parse(trimmed);
    if (typeof j === "string") return j;
    const parts: string[] = [];
    if (typeof j?.code === "string") parts.push(j.code);
    if (typeof j?.error === "string") parts.push(j.error);
    if (typeof j?.message === "string") parts.push(j.message);
    else if (Array.isArray(j?.message)) parts.push(j.message.map(String).join("; "));
    if (Array.isArray(j?.errors)) parts.push(j.errors.map((e: any) => (typeof e === "string" ? e : JSON.stringify(e))).join("; "));
    return parts.length ? parts.join(": ") : trimmed.slice(0, 500);
  } catch {
    return trimmed.slice(0, 500);
  }
}

function hint(status: number): string {
  if (status === 401) {
    return " Check the API key: Strobbo answers 401 for an invalid key and for a key that is not allowed to use this endpoint.";
  }
  if (status === 403) return " Strobbo answers 403 on the reporting endpoints when the reporting module is not enabled for the company.";
  if (status === 409) return " Strobbo uses 409 for a functional error; the message above says what was wrong with the request.";
  return "";
}

export class StrobboClient {
  private readonly cache = new Map<string, { expires: number; value: unknown }>();
  /** Operation templates called so far, for tests and debugging. */
  readonly calls: string[] = [];

  constructor(readonly config: StrobboConfig) {}

  get configured(): boolean {
    return Boolean(this.config.apiKey || (this.config.tenantPoolApiKey && this.config.companyExternalIdentifier));
  }

  private authHeaders(): Record<string, string> {
    if (this.config.apiKey) return { ApiKey: this.config.apiKey };
    if (this.config.tenantPoolApiKey && this.config.companyExternalIdentifier) {
      return {
        TenantPoolApiKey: this.config.tenantPoolApiKey,
        CompanyExternalIdentifier: this.config.companyExternalIdentifier,
      };
    }
    if (this.config.tenantPoolApiKey || this.config.companyExternalIdentifier) {
      throw new StrobboError(
        "Tenant pool authentication needs both STROBBO_TENANT_POOL_API_KEY and STROBBO_COMPANY_EXTERNAL_IDENTIFIER.",
      );
    }
    throw new StrobboError(
      "Strobbo is not connected yet: STROBBO_API_KEY is not set. Ask Strobbo for an API key (see the README) and set it in the server's environment.",
    );
  }

  /** Call one documented operation, e.g. request("GET /employees/{employeeCompanyId}", { path: { employeeCompanyId: 1 } }). */
  async request(operation: string, opts: RequestOptions = {}): Promise<any> {
    const isRead = READ_OPERATIONS.has(operation);
    const isWrite = WRITE_OPERATIONS.has(operation);
    if (!isRead && !isWrite) throw new StrobboError(`Refused: ${operation} is not on the allowlist of this server.`);
    if (isWrite && !this.config.allowWrite) {
      throw new StrobboError(`Refused: ${operation} changes data in Strobbo and STROBBO_ALLOW_WRITE is not 1.`);
    }
    const headers: Record<string, string> = { Accept: "application/json", ...this.authHeaders() };
    const [method, template] = operation.split(" ");
    const url = `${this.config.baseUrl}${buildPath(template, opts.path)}${buildQuery(opts.query)}`;

    const ttl = this.config.cacheSeconds * 1000;
    if (isRead && ttl > 0) {
      const hit = this.cache.get(url);
      if (hit && hit.expires > Date.now()) return hit.value;
    }

    const init: RequestInit = { method, headers, signal: AbortSignal.timeout(this.config.timeoutMs) };
    if (opts.body !== undefined) {
      headers["Content-Type"] = "application/json";
      init.body = JSON.stringify(opts.body);
    }
    const doFetch = this.config.fetchImpl ?? fetch;
    this.calls.push(operation);
    let res: Response;
    try {
      res = await doFetch(url, init);
    } catch (e) {
      throw new StrobboError(`Network error calling Strobbo (${operation}): ${e instanceof Error ? e.message : e}`);
    }
    const text = await res.text();
    if (!res.ok) {
      const msg = vendorMessage(text);
      throw new StrobboError(
        `Strobbo returned HTTP ${res.status} for ${operation}${msg ? `: ${msg}` : " (empty body)"}.${hint(res.status)}`,
        res.status,
      );
    }
    let value: unknown = null;
    if (text.trim()) {
      try {
        value = JSON.parse(text);
      } catch {
        throw new StrobboError(`Strobbo returned HTTP ${res.status} with a body that is not JSON for ${operation}.`, res.status);
      }
    }
    if (isWrite) this.cache.clear();
    else if (ttl > 0) this.cache.set(url, { expires: Date.now() + ttl, value });
    return value;
  }
}
