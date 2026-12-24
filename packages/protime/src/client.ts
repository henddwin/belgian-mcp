/**
 * Protime API client.
 *
 * Built from the official Protime API documentation at https://documentation.myprotime.eu/protimeapi/ and its OpenAPI
 * document https://documentation.myprotime.eu/protimeapi/swagger/swagger.json ("Public Protime API v1"), read on
 * 24 December 2026:
 * - Each customer is a tenant. Production API: https://<tenant>.myprotime.eu/connector/protimeapi/api/v1/...; sandbox:
 *   the same on myprotimesandbox.eu (Reference > Authentication, Concepts > Multi-tenancy).
 * - Auth: OAuth 2.0 client credentials. POST https://authentication.<environment>/tenants/<tenant>/connect/token with
 *   grant_type=client_credentials, client_id, client_secret and scope (form-encoded). The answer has access_token,
 *   expires_in (seconds, 1800 in the samples), token_type Bearer and the granted scope. Full-access credentials must
 *   send a scope; a scope outside the entitlement fails with {"error": "invalid_scope"}.
 * - Every API call sends "Authorization: Bearer <token>" and a User-Agent "ServiceName/Version (Company Name)", which
 *   the API requires (Reference > General specs).
 * - Lists answer {value: [...], nextLink?, deltaLink?}. nextLink is a relative URI for the next page; an empty value
 *   with a nextLink does not mean the end (How-to > Fetch resources).
 * - Errors: {error: {code, message, reasons?}}, or for model validation {code, message, validationErrors}
 *   (Reference > Responses). Application rate limiting is not active; a 429 comes from the infrastructure.
 *
 * The token lives only in this object's memory. It is fetched on first use, reused until shortly before it expires,
 * and fetched again once if the API answers 401.
 *
 * One lock lives here, before any request leaves the process: anything other than GET is refused unless
 * PROTIME_ALLOW_WRITE=1. The server registers no write tools today; the lock stays anyway. The token request itself is
 * a POST to the authentication host and changes no data.
 */

export class ProtimeError extends Error {
  constructor(
    message: string,
    readonly status?: number,
    readonly code?: string,
  ) {
    super(message);
  }
}

export type ProtimeEnvironment = "production" | "sandbox";

export interface ProtimeConfig {
  /** Tenant name, the subdomain of https://<tenant>.myprotime.eu. */
  tenant: string;
  clientId: string;
  clientSecret: string;
  /** Space-separated scopes to request. */
  scope: string;
  environment: ProtimeEnvironment;
  allowWrite: boolean;
  timeoutMs: number;
  fetchImpl?: typeof fetch;
}

/** The two documented environment domains. The tenant is always a single label in front of one of them. */
export const ENVIRONMENT_DOMAINS: Record<ProtimeEnvironment, string> = {
  production: "myprotime.eu",
  sandbox: "myprotimesandbox.eu",
};
export const VENDOR_DOMAINS = Object.values(ENVIRONMENT_DOMAINS);

/** The general read scope, accepted by every endpoint that needs a .read scope (Concepts > OAuth2 scope model). */
export const DEFAULT_SCOPE = "connector-protimeapi-all.read";

export const API_PREFIX = "/connector/protimeapi/api/v1/";

/** Documented User-Agent format: "ServiceName/Version (Company Name)". */
export const USER_AGENT = "belgian-mcp-protime/0.1.0 (belgian-mcp)";

const flag = (v: string | undefined) => ["1", "true", "yes"].includes((v ?? "").trim().toLowerCase());

/** A tenant name is one DNS label, so it can never move the request to another domain. */
export function normalizeTenant(raw: string | undefined): string {
  const value = (raw ?? "").trim().toLowerCase();
  if (!value) return "";
  if (!/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(value)) {
    throw new ProtimeError(
      `PROTIME_TENANT must be the tenant name only (letters, digits and hyphens), e.g. "acme" from https://acme.myprotime.eu; got "${raw}".`,
    );
  }
  return value;
}

export function normalizeEnvironment(raw: string | undefined): ProtimeEnvironment {
  const value = (raw ?? "").trim().toLowerCase();
  if (!value || value === "production") return "production";
  if (value === "sandbox") return "sandbox";
  throw new ProtimeError(`PROTIME_ENVIRONMENT must be "production" or "sandbox"; got "${raw}".`);
}

export function normalizeScope(raw: string | undefined): string {
  const value = (raw ?? "").trim().split(/\s+/).filter(Boolean);
  if (value.length === 0) return DEFAULT_SCOPE;
  for (const s of value) {
    if (!/^connector-protimeapi-[a-z-]+\.(read|write)$/.test(s)) {
      throw new ProtimeError(`PROTIME_SCOPE has an unexpected scope "${s}". Scopes look like connector-protimeapi-<collection>.read.`);
    }
  }
  return value.join(" ");
}

export function configFromEnv(env: NodeJS.ProcessEnv = process.env): ProtimeConfig {
  return {
    tenant: normalizeTenant(env.PROTIME_TENANT),
    clientId: env.PROTIME_CLIENT_ID?.trim() ?? "",
    clientSecret: env.PROTIME_CLIENT_SECRET?.trim() ?? "",
    scope: normalizeScope(env.PROTIME_SCOPE),
    environment: normalizeEnvironment(env.PROTIME_ENVIRONMENT),
    allowWrite: flag(env.PROTIME_ALLOW_WRITE),
    timeoutMs: 30_000,
  };
}

/** Encodes a query value the way the reference shows: spaces as %20 and single quotes as %27. */
export function encodeQueryValue(value: string): string {
  return encodeURIComponent(value).replace(/'/g, "%27");
}

export function buildQuery(query: Record<string, string | undefined> = {}): string {
  const parts: string[] = [];
  for (const [k, v] of Object.entries(query)) if (v !== undefined && v !== "") parts.push(`${encodeURIComponent(k)}=${encodeQueryValue(v)}`);
  return parts.length ? `?${parts.join("&")}` : "";
}

export interface FilterParts {
  personIds?: number[];
  dateFrom?: string;
  dateTo?: string;
  /** Values for a "multiple" string field, e.g. kind in ('InOut','Reason'). */
  multiple?: Record<string, string[] | undefined>;
}

/** Builds a filter expression in the documented grammar, e.g. person in (1, 2) and date ge '2026-01-01'. */
export function buildFilter(parts: FilterParts): string | undefined {
  const terms: string[] = [];
  if (parts.personIds?.length) terms.push(`person in (${parts.personIds.map((n) => String(Math.trunc(n))).join(", ")})`);
  if (parts.dateFrom) terms.push(`date ge '${parts.dateFrom}'`);
  if (parts.dateTo) terms.push(`date le '${parts.dateTo}'`);
  for (const [field, values] of Object.entries(parts.multiple ?? {})) {
    if (values?.length) terms.push(`${field} in (${values.map((v) => `'${v.replace(/'/g, "")}'`).join(", ")})`);
  }
  return terms.length ? terms.join(" and ") : undefined;
}

export interface ProtimeResponse {
  status: number;
  headers: Headers;
  /** Parsed JSON, or null for an empty body. */
  body: any;
}

export interface TokenInfo {
  accessToken: string;
  expiresAt: number;
  scope: string;
  expiresIn: number;
}

export class ProtimeClient {
  /** "METHOD path" of every request sent, for tests and debugging. Never contains secrets. */
  readonly calls: string[] = [];
  private token: TokenInfo | null = null;

  constructor(readonly config: ProtimeConfig) {}

  get configured(): boolean {
    return Boolean(this.config.tenant && this.config.clientId && this.config.clientSecret);
  }

  get domain(): string {
    return ENVIRONMENT_DOMAINS[this.config.environment];
  }

  /** https://<tenant>.<domain> */
  get apiOrigin(): string {
    return `https://${this.config.tenant || "<tenant>"}.${this.domain}`;
  }

  get tokenUrl(): string {
    return `https://authentication.${this.domain}/tenants/${this.config.tenant}/connect/token`;
  }

  private assertConfigured() {
    const missing = [
      !this.config.tenant && "PROTIME_TENANT",
      !this.config.clientId && "PROTIME_CLIENT_ID",
      !this.config.clientSecret && "PROTIME_CLIENT_SECRET",
    ].filter(Boolean);
    if (missing.length) {
      throw new ProtimeError(
        `Protime is not connected yet: ${missing.join(", ")} ${missing.length > 1 ? "are" : "is"} not set. The client id and secret for your tenant come from Protime (each tenant receives credentials during onboarding).`,
      );
    }
  }

  private async fetchWithTimeout(url: string, init: RequestInit, label: string): Promise<Response> {
    const doFetch = this.config.fetchImpl ?? fetch;
    try {
      return await doFetch(url, { ...init, signal: AbortSignal.timeout(this.config.timeoutMs) });
    } catch (e) {
      throw new ProtimeError(`Network error calling Protime (${label}): ${e instanceof Error ? e.message : e}`);
    }
  }

  /** Returns a valid token, fetching a new one when none is cached or it expires within a minute. */
  async getToken(force = false): Promise<TokenInfo> {
    this.assertConfigured();
    if (!force && this.token && this.token.expiresAt - 60_000 > Date.now()) return this.token;
    const label = "POST /connect/token";
    this.calls.push(label);
    const form = new URLSearchParams({
      grant_type: "client_credentials",
      client_id: this.config.clientId,
      client_secret: this.config.clientSecret,
      scope: this.config.scope,
    });
    const res = await this.fetchWithTimeout(
      this.tokenUrl,
      {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json", "User-Agent": USER_AGENT },
        body: form.toString(),
      },
      label,
    );
    const text = await res.text();
    let body: any = null;
    try {
      body = text.trim() ? JSON.parse(text) : null;
    } catch {
      body = null;
    }
    if (!res.ok || typeof body?.access_token !== "string" || !body.access_token) {
      const oauthError = typeof body?.error === "string" ? body.error : undefined;
      const description = typeof body?.error_description === "string" ? body.error_description : undefined;
      let detail = [oauthError, description].filter(Boolean).join(": ") || text.trim().slice(0, 300) || "no error body";
      let hint = " Check PROTIME_TENANT, PROTIME_CLIENT_ID and PROTIME_CLIENT_SECRET.";
      if (oauthError === "invalid_scope") {
        hint = ` The credentials are not entitled to the scope "${this.config.scope}". Set PROTIME_SCOPE to the scopes Protime granted you (space-separated).`;
      } else if (res.status === 400 && !oauthError) {
        hint = " Full-access credentials must request a scope; check PROTIME_SCOPE.";
      }
      if (res.ok) detail = "the answer had no access_token";
      throw new ProtimeError(`Protime refused the token request (HTTP ${res.status}): ${detail}.${hint}`, res.status, oauthError);
    }
    const expiresIn = Number(body.expires_in) > 0 ? Number(body.expires_in) : 0;
    this.token = {
      accessToken: body.access_token,
      expiresIn,
      expiresAt: Date.now() + expiresIn * 1000,
      scope: typeof body.scope === "string" ? body.scope : "",
    };
    return this.token;
  }

  /** Authenticated API call. pathAndQuery starts with /connector/protimeapi/api/v1/. */
  async request(method: "GET" | "POST" | "PUT" | "DELETE", pathAndQuery: string, json?: unknown): Promise<ProtimeResponse> {
    const path = pathAndQuery.split("?")[0];
    if (!path.startsWith(API_PREFIX) || path.includes("..") || /[\s#\\]/.test(path)) {
      throw new ProtimeError(`Refused: unexpected Protime path ${path}.`);
    }
    if (method !== "GET" && !this.config.allowWrite) {
      throw new ProtimeError(`Refused: ${method} ${path} changes data in Protime and PROTIME_ALLOW_WRITE is not set to 1.`);
    }
    this.assertConfigured();
    const label = `${method} ${path}`;
    // new URL() percent-encodes anything left raw in a nextLink (spaces, quotes) and keeps the request on this host.
    const url = new URL(pathAndQuery, `${this.apiOrigin}/`);
    if (url.origin !== this.apiOrigin) throw new ProtimeError(`Refused: ${pathAndQuery} does not stay on ${this.apiOrigin}.`);

    for (let attempt = 0; attempt < 2; attempt++) {
      const token = await this.getToken(attempt > 0);
      const headers: Record<string, string> = {
        Authorization: `Bearer ${token.accessToken}`,
        Accept: "application/json",
        "User-Agent": USER_AGENT,
      };
      let body: string | undefined;
      if (json !== undefined) {
        headers["Content-Type"] = "application/json";
        body = JSON.stringify(json);
      }
      this.calls.push(label);
      const res = await this.fetchWithTimeout(url.toString(), { method, headers, body }, label);
      const text = await res.text();
      let parsed: any = null;
      if (text.trim()) {
        try {
          parsed = JSON.parse(text);
        } catch {
          if (res.ok) throw new ProtimeError(`Protime returned HTTP ${res.status} with a body that is not JSON for ${label}.`, res.status);
        }
      }
      // An expired or revoked token answers 401: fetch a new token once, then report the error.
      if (res.status === 401 && attempt === 0) continue;
      if (!res.ok) throw this.toError(res, parsed, text, label);
      return { status: res.status, headers: res.headers, body: parsed };
    }
    throw new ProtimeError(`Protime kept answering 401 for ${label}.`, 401);
  }

  private toError(res: Response, body: any, text: string, label: string): ProtimeError {
    const err = body?.error && typeof body.error === "object" ? body.error : body;
    const code = typeof err?.code === "string" ? err.code : undefined;
    const message = typeof err?.message === "string" ? err.message : undefined;
    const reasons: string[] = [
      ...(Array.isArray(err?.reasons) ? err.reasons : []),
      ...(Array.isArray(err?.validationErrors) ? err.validationErrors : []),
    ].filter((r) => typeof r === "string");
    let detail = [code, message].filter(Boolean).join(": ");
    if (reasons.length) detail += ` (${reasons.join("; ")})`;
    if (!detail) detail = text.trim().slice(0, 300) || "no error body";
    let hint = "";
    if (res.status === 401) {
      hint = ` The token was refused twice. Protime also answers 401 for a missing scope; granted scopes: "${this.token?.scope || "unknown"}". Check the client credentials, PROTIME_TENANT and PROTIME_SCOPE.`;
    } else if (res.status === 403) {
      hint = ` The token lacks the scope for this collection. Granted scopes: "${this.token?.scope || "unknown"}"; set PROTIME_SCOPE accordingly.`;
    } else if (res.status === 409) {
      hint = " The set of people changed between pages; start again from the first page.";
    } else if (res.status === 429) {
      const wait = res.headers.get("Retry-After");
      hint = ` Protime throttled this call${wait ? `; retry after ${wait} seconds` : ""}. Use a narrower filter.`;
    }
    return new ProtimeError(`Protime returned HTTP ${res.status} for ${label}: ${detail}.${hint}`, res.status, code);
  }
}
