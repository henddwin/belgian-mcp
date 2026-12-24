/**
 * Trustpilot Business API client.
 *
 * Built from the official developer documentation at https://developers.trustpilot.com (read 24 December 2026):
 * - Hosts: https://api.trustpilot.com for business units and reviews, https://invitations-api.trustpilot.com for
 *   invitations (https://developers.trustpilot.com/invitation-api). Neither can be configured: both are fixed here.
 * - Public endpoints take the application's API key in an HTTP header named "apikey"; the docs advise against a
 *   query-string key (https://developers.trustpilot.com/authentication).
 * - Private endpoints (/v1/private/...) take "Authorization: Bearer <access token>". This client gets that token with
 *   the client credentials grant: POST https://api.trustpilot.com/v1/oauth/oauth-business-users-for-applications/accesstoken
 *   with "Authorization: Basic base64(key:secret)", form body grant_type=client_credentials. The token is not tied to a
 *   user and cannot be refreshed; request a new one when it expires
 *   (https://developers.trustpilot.com/grant-type-client-credentials/). It is kept in memory only, for this client.
 * - Endpoints that need a user (for example sending e-mail invitations with a client credentials token) take the
 *   business user's id in the "x-business-user-id" header (https://developers.trustpilot.com/invitation-api).
 * - Status codes: https://developers.trustpilot.com/common-error-messages. The docs show no error body shape, so the
 *   body is passed through as text. 429 means rate limited (https://developers.trustpilot.com/rate-limiting).
 *
 * One lock lives here, before any request leaves the process: anything other than GET is refused unless
 * TRUSTPILOT_ALLOW_WRITE=1. The token request is the single exception, because it reads a token and changes nothing.
 */

export class TrustpilotError extends Error {
  constructor(
    message: string,
    readonly status?: number,
  ) {
    super(message);
  }
}

export interface TrustpilotConfig {
  /** The application's API key (client id), from Trustpilot Business > Integrations > Developers > APIs. */
  apiKey: string;
  /** The application's API secret. Only needed for private endpoints. */
  apiSecret: string;
  /** Default business unit id, so tools can leave it out. */
  businessUnitId: string;
  /** Business user id, sent as x-business-user-id and used as the reply author. Only needed for some writes. */
  businessUserId: string;
  allowWrite: boolean;
  timeoutMs: number;
  fetchImpl?: typeof fetch;
}

export const API_URL = "https://api.trustpilot.com";
export const INVITATIONS_URL = "https://invitations-api.trustpilot.com";
export const TOKEN_PATH = "/v1/oauth/oauth-business-users-for-applications/accesstoken";

const USER_AGENT = "belgian-mcp-trustpilot/0.1.0";

const flag = (v: string | undefined) => ["1", "true", "yes"].includes((v ?? "").trim().toLowerCase());

export function configFromEnv(env: NodeJS.ProcessEnv = process.env): TrustpilotConfig {
  return {
    apiKey: env.TRUSTPILOT_API_KEY?.trim() ?? "",
    apiSecret: env.TRUSTPILOT_API_SECRET?.trim() ?? "",
    businessUnitId: env.TRUSTPILOT_BUSINESS_UNIT_ID?.trim() ?? "",
    businessUserId: env.TRUSTPILOT_BUSINESS_USER_ID?.trim() ?? "",
    allowWrite: flag(env.TRUSTPILOT_ALLOW_WRITE),
    timeoutMs: 30_000,
  };
}

export type Query = Record<string, string | number | boolean | undefined>;

export interface RequestOptions {
  query?: Query;
  /** Sent as application/json. */
  json?: unknown;
  /** "apikey" for public endpoints, "oauth" for /v1/private endpoints. */
  auth: "apikey" | "oauth";
  /** api.trustpilot.com (default) or invitations-api.trustpilot.com. */
  host?: "api" | "invitations";
  /** Adds the x-business-user-id header from TRUSTPILOT_BUSINESS_USER_ID. */
  businessUser?: boolean;
}

export interface TrustpilotResponse {
  status: number;
  headers: Headers;
  /** Parsed JSON, or null for an empty body. */
  body: any;
}

export function buildQuery(query: Query = {}): string {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(query)) if (v !== undefined && v !== "") p.append(k, String(v));
  const s = p.toString();
  return s ? `?${s}` : "";
}

const ID = /^[A-Za-z0-9_-]{1,64}$/;

/** Ids go into URL paths; refuse anything that could change the path. */
export function safeId(value: string, what: string): string {
  const v = value.trim();
  if (!ID.test(v)) throw new TrustpilotError(`${what} "${value}" is not a valid Trustpilot id (letters, digits, - and _ only).`);
  return v;
}

export class TrustpilotClient {
  /** "METHOD path" of every request sent, for tests and debugging. Never contains secrets. */
  readonly calls: string[] = [];
  private token: { value: string; expiresAt: number } | null = null;
  private tokenPending: Promise<string> | null = null;

  constructor(readonly config: TrustpilotConfig) {}

  get configured(): boolean {
    return Boolean(this.config.apiKey);
  }

  get privateConfigured(): boolean {
    return Boolean(this.config.apiKey && this.config.apiSecret);
  }

  /** The business unit to use: the argument, else TRUSTPILOT_BUSINESS_UNIT_ID, else a clear error. */
  businessUnit(arg?: string): string {
    const v = (arg ?? "").trim() || this.config.businessUnitId;
    if (!v) {
      throw new TrustpilotError(
        "No business unit id: pass business_unit_id, or set TRUSTPILOT_BUSINESS_UNIT_ID. trustpilot_find_business_unit returns the id for a domain.",
      );
    }
    return safeId(v, "business_unit_id");
  }

  private assertConfigured() {
    if (!this.config.apiKey) {
      throw new TrustpilotError(
        "Trustpilot is not connected yet: TRUSTPILOT_API_KEY is not set. Create an application in Trustpilot Business under Integrations > Developers > APIs and copy its API key.",
      );
    }
  }

  private async fetchRaw(url: string, init: RequestInit, label: string): Promise<Response> {
    const doFetch = this.config.fetchImpl ?? fetch;
    this.calls.push(label);
    try {
      return await doFetch(url, { ...init, signal: AbortSignal.timeout(this.config.timeoutMs) });
    } catch (e) {
      throw new TrustpilotError(`Network error calling Trustpilot (${label}): ${e instanceof Error ? e.message : e}`);
    }
  }

  /** A client credentials access token, kept in memory for this client until shortly before it expires. */
  async accessToken(): Promise<string> {
    this.assertConfigured();
    if (!this.config.apiSecret) {
      throw new TrustpilotError(
        "This tool uses a private Trustpilot endpoint and TRUSTPILOT_API_SECRET is not set. Copy the API secret of the same application (Trustpilot Business > Integrations > Developers > APIs).",
      );
    }
    if (this.token && this.token.expiresAt > Date.now()) return this.token.value;
    if (!this.tokenPending) {
      this.tokenPending = this.requestToken().finally(() => {
        this.tokenPending = null;
      });
    }
    return this.tokenPending;
  }

  private async requestToken(): Promise<string> {
    const label = `POST ${TOKEN_PATH}`;
    const basic = Buffer.from(`${this.config.apiKey}:${this.config.apiSecret}`).toString("base64");
    const res = await this.fetchRaw(
      `${API_URL}${TOKEN_PATH}`,
      {
        method: "POST",
        headers: {
          Authorization: `Basic ${basic}`,
          "Content-Type": "application/x-www-form-urlencoded",
          Accept: "application/json",
          "User-Agent": USER_AGENT,
        },
        body: "grant_type=client_credentials",
      },
      label,
    );
    const text = await res.text();
    if (!res.ok) {
      const hint =
        res.status === 401 || res.status === 403
          ? " Check that TRUSTPILOT_API_KEY and TRUSTPILOT_API_SECRET belong to the same application."
          : res.status === 429
            ? " Trustpilot rate limited the token request; wait before trying again."
            : "";
      throw new TrustpilotError(`Trustpilot returned HTTP ${res.status} for the access token request: ${this.detail(text)}.${hint}`, res.status);
    }
    let body: any;
    try {
      body = JSON.parse(text);
    } catch {
      throw new TrustpilotError("Trustpilot answered the access token request with a body that is not JSON.", res.status);
    }
    const value = typeof body?.access_token === "string" ? body.access_token : "";
    if (!value) throw new TrustpilotError("Trustpilot answered the access token request without an access_token.", res.status);
    // expires_in is documented without a unit; the sample (359999) matches the documented 100 hours in seconds.
    const seconds = Number(body.expires_in);
    const lifetime = Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : 60 * 60 * 1000;
    this.token = { value, expiresAt: Date.now() + lifetime - 5 * 60 * 1000 };
    return value;
  }

  /** Authenticated call. Path starts with /v1/. */
  async request(method: "GET" | "POST" | "PUT" | "DELETE", path: string, opts: RequestOptions): Promise<TrustpilotResponse> {
    if (!path.startsWith("/v1/")) throw new TrustpilotError(`Refused: unexpected Trustpilot path ${path}.`);
    if (method !== "GET" && !this.config.allowWrite) {
      throw new TrustpilotError(`Refused: ${method} ${path} changes data in Trustpilot and TRUSTPILOT_ALLOW_WRITE is not set to 1.`);
    }
    this.assertConfigured();
    const base = opts.host === "invitations" ? INVITATIONS_URL : API_URL;
    const label = `${method} ${path}`;
    const url = `${base}${path}${buildQuery(opts.query)}`;

    const headers: Record<string, string> = { Accept: "application/json", "User-Agent": USER_AGENT };
    if (opts.auth === "oauth") headers.Authorization = `Bearer ${await this.accessToken()}`;
    else headers.apikey = this.config.apiKey;
    if (opts.businessUser) {
      if (!this.config.businessUserId) {
        throw new TrustpilotError(
          "This call needs TRUSTPILOT_BUSINESS_USER_ID: the User ID on the Trustpilot Business profile page of an Admin or Manager.",
        );
      }
      headers["x-business-user-id"] = this.config.businessUserId;
    }
    let body: string | undefined;
    if (opts.json !== undefined) {
      headers["Content-Type"] = "application/json";
      body = JSON.stringify(opts.json);
    }

    const res = await this.fetchRaw(url, { method, headers, body }, label);
    const text = await res.text();
    let parsed: any = null;
    if (text.trim()) {
      try {
        parsed = JSON.parse(text);
      } catch {
        if (res.ok) throw new TrustpilotError(`Trustpilot returned HTTP ${res.status} with a body that is not JSON for ${label}.`, res.status);
      }
    }
    if (!res.ok) throw this.toError(res, text, label, opts.auth);
    return { status: res.status, headers: res.headers, body: parsed };
  }

  private detail(text: string): string {
    return text.trim().replace(/\s+/g, " ").slice(0, 300) || "no error body";
  }

  // The docs list status codes but no error body shape, so the body is passed through as text.
  private toError(res: Response, text: string, label: string, auth: "apikey" | "oauth"): TrustpilotError {
    let hint = "";
    if (res.status === 401) {
      hint =
        auth === "oauth"
          ? " Check TRUSTPILOT_API_KEY and TRUSTPILOT_API_SECRET, and that the application belongs to this business unit."
          : " Check TRUSTPILOT_API_KEY.";
    } else if (res.status === 403) {
      hint = " The application or business user lacks access to this; Trustpilot names missing admin rights as the usual cause.";
    } else if (res.status === 404) {
      hint = " Check the id: Trustpilot did not find that business unit, review or resource.";
    } else if (res.status === 429) {
      hint = " Trustpilot rate limited this call; it recommends at most 833 calls per 5 minutes and 10,000 per hour.";
    }
    return new TrustpilotError(`Trustpilot returned HTTP ${res.status} for ${label}: ${this.detail(text)}.${hint}`, res.status);
  }
}
