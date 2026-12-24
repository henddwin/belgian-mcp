/**
 * Twikey REST client.
 *
 * Built from the official API reference at https://www.twikey.com/api/ (read 24 December 2026):
 * - The reference uses https://api.twikey.com/creditor/... The official Java SDK uses https://api.beta.twikey.com/creditor
 *   for the test environment, and the official Node and Java SDKs also show the per-company form
 *   https://<company>.twikey.com/api/creditor. All three forms are accepted.
 * - Login is POST {apiUrl}/creditor with form field apiToken. The answer is always HTTP 200; on success the
 *   session token comes back in the Authorization response header (valid 24 hours), on failure the
 *   ApiErrorCode / ApiError response headers are set.
 * - Every other call sends the session token as-is in the Authorization request header.
 * - A 401 means the token is missing or expired: log in again and repeat the call once (Twikey's own advice).
 * - Errors are HTTP 400 with ApiErrorCode / ApiError headers and a JSON body {code, message, extra}.
 *
 * Two locks live here, before any request leaves the process:
 * - Anything other than GET is refused unless TWIKEY_ALLOW_WRITE=1.
 * - Feed endpoints (which move the feed position of this API key) are refused unless TWIKEY_ENABLE_FEEDS=1.
 */

export class TwikeyError extends Error {
  constructor(
    message: string,
    readonly status?: number,
    readonly code?: string,
  ) {
    super(message);
  }
}

export interface TwikeyConfig {
  apiKey: string;
  /** API base without /creditor, e.g. https://api.twikey.com, https://api.beta.twikey.com or https://mycompany.twikey.com/api */
  apiUrl: string;
  allowWrite: boolean;
  enableFeeds: boolean;
  timeoutMs: number;
  fetchImpl?: typeof fetch;
}

/** GET paths that hand out "everything since the last call" and so move the feed position. */
export const FEED_PATHS = new Set([
  "/creditor/mandate",
  "/creditor/transaction",
  "/creditor/invoice",
  "/creditor/invoice/payment/feed",
  "/creditor/payment/link/feed",
]);

const flag = (v: string | undefined) => ["1", "true", "yes"].includes((v ?? "").trim().toLowerCase());

export const DEFAULT_API_URL = "https://api.twikey.com";
const SHARED_API_HOSTS = new Set(["api.twikey.com", "api.beta.twikey.com"]);

/**
 * Returns the API base that "/creditor/..." is appended to.
 * - Empty: the documented production host https://api.twikey.com.
 * - https://api.twikey.com or https://api.beta.twikey.com (with or without /creditor): kept as the bare origin.
 * - A per-company host such as https://x.twikey.com, .../api or .../api/creditor: https://x.twikey.com/api
 */
export function normalizeApiUrl(raw: string | undefined): string {
  const value = (raw ?? "").trim();
  if (!value) return DEFAULT_API_URL;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new TwikeyError(`TWIKEY_API_URL is not a valid URL: "${value}". Use https://api.twikey.com (production) or https://api.beta.twikey.com (beta).`);
  }
  if (url.protocol !== "https:") throw new TwikeyError("TWIKEY_API_URL must start with https://");
  let path = url.pathname.replace(/\/+$/, "");
  if (path.endsWith("/creditor")) path = path.slice(0, -"/creditor".length);
  if (SHARED_API_HOSTS.has(url.hostname.toLowerCase())) return `${url.origin}${path}`;
  if (!path.endsWith("/api")) path = `${path}/api`;
  return `${url.origin}${path}`;
}

export function configFromEnv(env: NodeJS.ProcessEnv = process.env): TwikeyConfig {
  return {
    apiKey: env.TWIKEY_API_KEY?.trim() ?? "",
    apiUrl: normalizeApiUrl(env.TWIKEY_API_URL),
    allowWrite: flag(env.TWIKEY_ALLOW_WRITE),
    enableFeeds: flag(env.TWIKEY_ENABLE_FEEDS),
    timeoutMs: 30_000,
  };
}

export type QueryValue = string | number | boolean | undefined | Array<string | number>;
export type Query = Record<string, QueryValue>;

export interface RequestOptions {
  query?: Query;
  /** Sent as application/x-www-form-urlencoded. */
  form?: Record<string, string | number | boolean | undefined>;
  /** Sent as application/json. */
  json?: unknown;
  headers?: Record<string, string | undefined>;
}

export interface TwikeyResponse {
  status: number;
  headers: Headers;
  /** Parsed JSON, or null for an empty body. */
  body: any;
}

export function buildQuery(query: Query = {}): string {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(query)) {
    if (v === undefined || v === "") continue;
    if (Array.isArray(v)) for (const item of v) p.append(k, String(item));
    else p.append(k, String(v));
  }
  const s = p.toString();
  return s ? `?${s}` : "";
}

function encodeForm(form: Record<string, string | number | boolean | undefined>): string {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(form)) if (v !== undefined && v !== "") p.append(k, String(v));
  return p.toString();
}

export class TwikeyClient {
  private token: string | null = null;
  private loginInFlight: Promise<string> | null = null;
  merchantId: string | null = null;
  /** "METHOD path" of every request sent, for tests and debugging. Never contains secrets. */
  readonly calls: string[] = [];

  constructor(readonly config: TwikeyConfig) {}

  get configured(): boolean {
    return Boolean(this.config.apiKey);
  }

  private assertConfigured() {
    if (!this.config.apiKey) {
      throw new TwikeyError("Twikey is not connected yet: TWIKEY_API_KEY is not set. Create an API key in Twikey under Settings > API.");
    }
    if (!this.config.apiUrl) {
      throw new TwikeyError("TWIKEY_API_URL is not set. Leave it empty in the environment for https://api.twikey.com, or set https://api.beta.twikey.com for the beta environment.");
    }
  }

  private async rawFetch(url: string, init: RequestInit, label: string): Promise<Response> {
    const doFetch = this.config.fetchImpl ?? fetch;
    this.calls.push(label);
    try {
      return await doFetch(url, { ...init, signal: AbortSignal.timeout(this.config.timeoutMs) });
    } catch (e) {
      throw new TwikeyError(`Network error calling Twikey (${label}): ${e instanceof Error ? e.message : e}`);
    }
  }

  /** POST /creditor with the API key. Returns the session token (valid 24 hours). */
  async login(): Promise<string> {
    this.assertConfigured();
    if (this.loginInFlight) return this.loginInFlight;
    this.loginInFlight = (async () => {
      const res = await this.rawFetch(
        `${this.config.apiUrl}/creditor`,
        {
          method: "POST",
          headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json", "User-Agent": "belgian-mcp-twikey/0.1.0" },
          body: encodeForm({ apiToken: this.config.apiKey }),
        },
        "POST /creditor",
      );
      await res.text(); // drain; the token is in the headers
      const errCode = res.headers.get("ApiErrorCode");
      if (errCode) {
        const errText = res.headers.get("ApiError") ?? "";
        const hint =
          errCode === "err_not_authorised"
            ? " Too many failed logins: Twikey rate-limits the key for a while."
            : " Check TWIKEY_API_KEY and that TWIKEY_API_URL points at the environment the key belongs to (production https://api.twikey.com or beta https://api.beta.twikey.com).";
        throw new TwikeyError(`Twikey login failed (HTTP ${res.status}, ${errCode}${errText ? `: ${errText}` : ""}).${hint}`, res.status, errCode);
      }
      const token = res.headers.get("Authorization");
      if (!token) {
        throw new TwikeyError(
          `Twikey login returned HTTP ${res.status} without a session token. Check TWIKEY_API_URL (${this.config.apiUrl}). ` +
            "If enhanced security (OTP) is switched on for this key, this server cannot log in with it: create a key without it.",
          res.status,
        );
      }
      this.token = token;
      this.merchantId = res.headers.get("X-MERCHANT-ID");
      return token;
    })();
    try {
      return await this.loginInFlight;
    } finally {
      this.loginInFlight = null;
    }
  }

  /** Authenticated call. Path starts with /creditor. Logs in when needed and once more after a 401. */
  async request(method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE", path: string, opts: RequestOptions = {}): Promise<TwikeyResponse> {
    if (!path.startsWith("/creditor/")) throw new TwikeyError(`Refused: unexpected Twikey path ${path}.`);
    if (method !== "GET" && !this.config.allowWrite) {
      throw new TwikeyError(`Refused: ${method} ${path} changes data in Twikey and TWIKEY_ALLOW_WRITE is not set to 1.`);
    }
    if (method === "GET" && FEED_PATHS.has(path) && !this.config.enableFeeds) {
      throw new TwikeyError(`Refused: ${path} is a feed that moves this API key's feed position and TWIKEY_ENABLE_FEEDS is not set to 1.`);
    }
    this.assertConfigured();
    const label = `${method} ${path}`;
    const url = `${this.config.apiUrl}${path}${buildQuery(opts.query)}`;

    const send = async (token: string) => {
      const headers: Record<string, string> = { Authorization: token, Accept: "application/json", "User-Agent": "belgian-mcp-twikey/0.1.0" };
      for (const [k, v] of Object.entries(opts.headers ?? {})) if (v !== undefined && v !== "") headers[k] = v;
      let body: string | undefined;
      if (opts.json !== undefined) {
        headers["Content-Type"] = "application/json";
        body = JSON.stringify(opts.json);
      } else if (opts.form !== undefined) {
        headers["Content-Type"] = "application/x-www-form-urlencoded";
        body = encodeForm(opts.form);
      }
      return this.rawFetch(url, { method, headers, body }, label);
    };

    let res = await send(this.token ?? (await this.login()));
    if (res.status === 401) {
      await res.text();
      this.token = null;
      res = await send(await this.login());
    }
    const text = await res.text();
    let body: any = null;
    if (text.trim()) {
      try {
        body = JSON.parse(text);
      } catch {
        if (res.ok) throw new TwikeyError(`Twikey returned HTTP ${res.status} with a body that is not JSON for ${label}.`, res.status);
      }
    }
    if (!res.ok) throw this.toError(res, body, text, label);
    return { status: res.status, headers: res.headers, body };
  }

  private toError(res: Response, body: any, text: string, label: string): TwikeyError {
    const code = res.headers.get("ApiErrorCode") ?? (typeof body?.code === "string" ? body.code : undefined);
    const message = res.headers.get("ApiError") ?? (typeof body?.message === "string" ? body.message : undefined);
    const extra = body && body.extra !== undefined ? ` Extra: ${typeof body.extra === "string" ? body.extra : JSON.stringify(body.extra)}.` : "";
    let detail = [code, message].filter(Boolean).join(": ");
    if (!detail) detail = text.trim().slice(0, 300) || "no error body";
    let hint = "";
    if (res.status === 429) {
      const wait = res.headers.get("X-Rate-Limit-Retry-After-Seconds");
      hint = ` This call is rate limited per minute${wait ? `; retry after ${wait} seconds` : ""}.`;
    } else if (res.status === 401) {
      hint = " The session was refused even after a fresh login; check the API key.";
    }
    return new TwikeyError(`Twikey returned HTTP ${res.status} for ${label}: ${detail}.${extra}${hint}`, res.status, code);
  }
}
