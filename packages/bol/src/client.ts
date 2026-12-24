/**
 * Client for the bol Retailer API (https://api.bol.com/retailer/public/Retailer-API/index.html).
 *
 * Auth: OAuth2 client credentials. The client id and secret are sent as HTTP Basic
 * to https://login.bol.com/token with grant_type=client_credentials; the answer is a
 * short-lived JWT (about 5 minutes) that is reused until it expires. bol blocks
 * IP addresses that request a new token for every call, so the token is cached.
 *
 * Paths and media types were checked against bol's published OpenAPI files in
 * December 2026: "Retailer API - v10" (orders, shipments, returns, inventory,
 * invoices, insights, commissions, products, replenishments, retailers),
 * "Offers API v11" and "Process Status API v10".
 *
 * Read-only by default: only GET requests are sent unless allowWrite is true
 * (BOL_ALLOW_WRITE=1). Anything else is refused before a request leaves the process.
 */

export const DEFAULT_API_BASE = "https://api.bol.com";
export const DEFAULT_TOKEN_URL = "https://login.bol.com/token";

export type QueryValue = string | number | boolean | undefined | Array<string | number>;
export type Query = Record<string, QueryValue>;

export interface BolConfig {
  clientId: string;
  clientSecret: string;
  apiBase: string;
  tokenUrl: string;
  /** Use bol's demo environment (/retailer-demo, /shared-demo): fixed sample answers, nothing is changed. */
  demo: boolean;
  allowWrite: boolean;
  timeoutMs: number;
  fetchImpl?: typeof fetch;
}

export interface RateLimit {
  limit: number | null;
  remaining: number | null;
  /** Seconds until the budget for this endpoint is reset, as bol reports it. */
  resetSeconds: number | null;
}

export interface BolResponse<T = any> {
  status: number;
  data: T;
  rateLimit: RateLimit;
}

export interface RequestOptions {
  query?: Query;
  body?: unknown;
  /** Media type version: 10 for the Retailer API and process status, 11 for the Offers API. */
  version?: 10 | 11;
}

export class BolError extends Error {
  constructor(
    message: string,
    readonly status?: number,
    readonly problem?: unknown,
  ) {
    super(message);
  }
}

export function writeAllowed(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.BOL_ALLOW_WRITE === "1";
}

export function configFromEnv(env: NodeJS.ProcessEnv = process.env): BolConfig {
  const base = (env.BOL_API_BASE?.trim() || DEFAULT_API_BASE).replace(/\/+$/, "");
  return {
    clientId: env.BOL_CLIENT_ID?.trim() ?? "",
    clientSecret: env.BOL_CLIENT_SECRET?.trim() ?? "",
    apiBase: base,
    tokenUrl: env.BOL_TOKEN_URL?.trim() || DEFAULT_TOKEN_URL,
    demo: env.BOL_DEMO === "1",
    allowWrite: writeAllowed(env),
    timeoutMs: 30_000,
  };
}

export function mediaType(version: 10 | 11): string {
  return `application/vnd.retailer.v${version}+json`;
}

/** Query string with bol's parameter names; arrays become repeated keys (OpenAPI form style). */
export function buildQuery(query: Query = {}): string {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(query)) {
    if (v === undefined) continue;
    if (Array.isArray(v)) for (const item of v) p.append(k, String(item));
    else p.append(k, String(v));
  }
  const s = p.toString();
  return s ? `?${s}` : "";
}

function headerNumber(res: Response, name: string): number | null {
  const v = res.headers.get(name); // Headers.get is case-insensitive; bol varies the capitalisation.
  if (v === null || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

/** Turns bol's RFC 7807 problem body into one readable sentence. */
export function problemText(problem: any): string {
  if (!problem || typeof problem !== "object") return "";
  const parts: string[] = [];
  if (problem.title) parts.push(String(problem.title));
  if (problem.detail && problem.detail !== problem.title) parts.push(String(problem.detail));
  if (problem.error_description) parts.push(String(problem.error_description));
  else if (problem.error && typeof problem.error === "string") parts.push(problem.error);
  const violations = Array.isArray(problem.violations) ? problem.violations : [];
  if (violations.length) {
    parts.push(violations.map((v: any) => `${v.name ?? "field"}: ${v.reason ?? "invalid"}`).join("; "));
  }
  return parts.join(" - ");
}

export class BolClient {
  private token: { value: string; expiresAt: number } | null = null;
  private tokenInFlight: Promise<string> | null = null;
  /** Every request that left the process, as "METHOD /path". */
  readonly calls: string[] = [];

  constructor(readonly config: BolConfig) {}

  get configured(): boolean {
    return Boolean(this.config.clientId && this.config.clientSecret);
  }

  get allowWrite(): boolean {
    return this.config.allowWrite;
  }

  private assertConfigured() {
    if (!this.configured) {
      throw new BolError(
        "bol is not connected yet: BOL_CLIENT_ID and BOL_CLIENT_SECRET are not set. Create client credentials in the bol seller dashboard (Instellingen > Diensten > API instellingen) and set both in the server's environment.",
      );
    }
  }

  /** /retailer/... becomes /retailer-demo/... and /shared/... becomes /shared-demo/... in demo mode. */
  resolvePath(path: string): string {
    if (!this.config.demo) return path;
    return path.replace(/^\/(retailer|shared)\//, "/$1-demo/");
  }

  private doFetch(url: string, init: RequestInit): Promise<Response> {
    return (this.config.fetchImpl ?? fetch)(url, { ...init, signal: AbortSignal.timeout(this.config.timeoutMs) });
  }

  private async fetchToken(): Promise<string> {
    const basic = Buffer.from(`${this.config.clientId}:${this.config.clientSecret}`).toString("base64");
    let res: Response;
    try {
      res = await this.doFetch(this.config.tokenUrl, {
        method: "POST",
        headers: {
          Authorization: `Basic ${basic}`,
          Accept: "application/json",
          "Content-Type": "application/x-www-form-urlencoded",
        },
        body: "grant_type=client_credentials",
      });
    } catch (e) {
      throw new BolError(`Network error calling the bol login service: ${e instanceof Error ? e.message : e}`);
    }
    const text = await res.text();
    let json: any = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      json = null;
    }
    if (!res.ok) {
      const detail = problemText(json) || text.slice(0, 300);
      const hint = res.status === 401 ? " Check BOL_CLIENT_ID and BOL_CLIENT_SECRET." : "";
      const said = detail ? `: ${detail.replace(/\.+$/, "")}` : "";
      throw new BolError(`bol login failed with HTTP ${res.status}${said}.${hint}`, res.status, json);
    }
    const value = json?.access_token;
    if (typeof value !== "string" || !value) {
      throw new BolError("bol login returned HTTP 200 without an access_token.", res.status, json);
    }
    const expiresIn = Number(json.expires_in);
    const lifetime = Number.isFinite(expiresIn) && expiresIn > 0 ? expiresIn : 299;
    // Renew 30 seconds early so a token never expires mid-request.
    this.token = { value, expiresAt: Date.now() + Math.max(lifetime - 30, 1) * 1000 };
    return value;
  }

  async getToken(force = false): Promise<string> {
    this.assertConfigured();
    if (!force && this.token && this.token.expiresAt > Date.now()) return this.token.value;
    if (!this.tokenInFlight) {
      this.tokenInFlight = this.fetchToken().finally(() => {
        this.tokenInFlight = null;
      });
    }
    return this.tokenInFlight;
  }

  async request<T = any>(method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE", path: string, opts: RequestOptions = {}): Promise<BolResponse<T>> {
    if (method !== "GET" && !this.config.allowWrite) {
      throw new BolError(`Refused: ${method} ${path} changes data and this server is read-only. Set BOL_ALLOW_WRITE=1 to allow it.`);
    }
    this.assertConfigured();
    const type = mediaType(opts.version ?? 10);
    const url = `${this.config.apiBase}${this.resolvePath(path)}${buildQuery(opts.query)}`;
    const send = async (token: string) => {
      const headers: Record<string, string> = { Authorization: `Bearer ${token}`, Accept: type };
      if (opts.body !== undefined) headers["Content-Type"] = type;
      this.calls.push(`${method} ${path}`);
      try {
        return await this.doFetch(url, { method, headers, body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined });
      } catch (e) {
        throw new BolError(`Network error calling bol (${method} ${path}): ${e instanceof Error ? e.message : e}`);
      }
    };

    let res = await send(await this.getToken());
    if (res.status === 401) {
      // The token can be revoked or expire earlier than announced: ask for a new one once, then give up.
      await res.text();
      res = await send(await this.getToken(true));
    }

    const text = await res.text();
    let data: any = null;
    if (text) {
      try {
        data = JSON.parse(text);
      } catch {
        if (res.ok) throw new BolError(`bol returned HTTP ${res.status} with a body that is not JSON for ${method} ${path}.`, res.status);
        data = null;
      }
    }
    if (!res.ok) {
      const detail = problemText(data) || text.slice(0, 300);
      let hint = "";
      if (res.status === 429) {
        const wait = res.headers.get("Retry-After");
        hint = wait ? ` Wait ${wait} seconds before trying again.` : " Wait before trying again.";
      } else if (res.status === 401) {
        hint = " The credentials were accepted by the login service but refused by the API; check that they are Retailer API credentials.";
      } else if (res.status === 403) {
        hint = " The account or these credentials have no permission for this resource.";
      }
      const said = detail ? `: ${detail.replace(/\.+$/, "")}` : "";
      throw new BolError(`bol returned HTTP ${res.status} for ${method} ${path}${said}.${hint}`, res.status, data);
    }
    return {
      status: res.status,
      data: data as T,
      rateLimit: {
        limit: headerNumber(res, "X-RateLimit-Limit"),
        remaining: headerNumber(res, "X-RateLimit-Remaining"),
        resetSeconds: headerNumber(res, "X-RateLimit-Reset"),
      },
    };
  }

  get<T = any>(path: string, opts: RequestOptions = {}) {
    return this.request<T>("GET", path, opts);
  }
}
