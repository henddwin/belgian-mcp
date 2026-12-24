/**
 * Lengow REST client.
 *
 * Built from the official Lengow API reference at https://api.lengow.io/docs/ (OpenAPI 3.0.3, "Lengow API - Channel
 * Execution", read 24 December 2026) and the Lengow help centre articles "Getting started on the Lengow API",
 * "API - Authentication", "API - Overview", "API - Orders" and "API - Use cases" (help.lengow.com, read 24 December
 * 2026):
 * - Production base URL: https://api.lengow.io. There is no documented sandbox.
 * - Login: POST /access/get_token with the two API keys `access_token` and `secret` from the API section of the Lengow
 *   account. It returns `{token, account_id}`. The token is a session token valid for one hour; Lengow asks callers to
 *   reuse it and warns that requesting one per call can get an IP banned. This client keeps it in memory only and
 *   logs in again after 55 minutes, or once when Lengow answers 401/403 on an older token.
 * - Every other call sends the session token in the `Authorization` header. The reference does not show the exact
 *   header value; Lengow's own open-source plugins (github.com/lengow/plugin-magento2, Model/Connector.php) send the
 *   bare token (`Authorization: <token>`) and post the login as form fields, so this client does the same.
 * - Errors come in several documented shapes: `{"error": {"code", "message"}}`, `{"error": "<message>"}`,
 *   `{"detail": "<message>"}`, `{"detail": {"error_code", "message"}}`, `{"detail": [validation errors]}` and, for
 *   order actions, a map of field name to messages or (list of actions, 400) a plain list of messages. 429 carries a Retry-After header in seconds.
 *
 * One lock lives here, before any request leaves the process: anything other than GET is refused unless
 * LENGOW_ALLOW_WRITE=1. The login call is the only POST allowed without it, because it changes no data.
 */

export class LengowError extends Error {
  constructor(
    message: string,
    readonly status?: number,
    readonly code?: string,
  ) {
    super(message);
  }
}

export interface LengowConfig {
  /** The "access token" API key from the API section of the Lengow account (not the session token). */
  accessToken: string;
  /** The "secret" API key from the same page. */
  secret: string;
  /** Always the documented production host. Not configurable, so the keys can never be sent elsewhere. */
  apiUrl: string;
  allowWrite: boolean;
  timeoutMs: number;
  fetchImpl?: typeof fetch;
  /** Clock, for tests of the session lifetime. */
  now?: () => number;
}

export const DEFAULT_API_URL = "https://api.lengow.io";
/** Lengow documents a one-hour session; log in again a little before that. */
export const SESSION_TTL_MS = 55 * 60 * 1000;

const USER_AGENT = "belgian-mcp-lengow/0.1.0";

const flag = (v: string | undefined) => ["1", "true", "yes"].includes((v ?? "").trim().toLowerCase());

export function configFromEnv(env: NodeJS.ProcessEnv = process.env): LengowConfig {
  return {
    accessToken: env.LENGOW_ACCESS_TOKEN?.trim() ?? "",
    secret: env.LENGOW_SECRET?.trim() ?? "",
    apiUrl: DEFAULT_API_URL,
    allowWrite: flag(env.LENGOW_ALLOW_WRITE),
    timeoutMs: 60_000,
  };
}

export type Query = Record<string, string | number | boolean | undefined>;

export interface RequestOptions {
  query?: Query;
  /** Sent as application/json. */
  json?: unknown;
}

export interface LengowResponse {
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

/** Documented path prefixes of the API. Anything else is refused before it leaves the process. */
const ALLOWED_PATH = /^\/(v1\.0|v3\.0|v3\.1)\/|^\/me$|^\/rate-limits$/;

interface Session {
  token: string;
  accountId: number;
  obtainedAt: number;
}

export class LengowClient {
  /** "METHOD path" of every request sent, for tests and debugging. Never contains secrets. */
  readonly calls: string[] = [];
  private session: Session | null = null;
  private loggingIn: Promise<Session> | null = null;

  constructor(readonly config: LengowConfig) {}

  get configured(): boolean {
    return Boolean(this.config.accessToken && this.config.secret);
  }

  private now(): number {
    return (this.config.now ?? Date.now)();
  }

  private assertConfigured() {
    if (!this.configured) {
      throw new LengowError(
        "Lengow is not connected yet: LENGOW_ACCESS_TOKEN or LENGOW_SECRET is not set. In Lengow, open your avatar > Company settings > API (my.lengow.io/company/api) and copy the access token and the secret.",
      );
    }
  }

  /** The account id that belongs to the API keys, as returned by the login. Logs in when needed. */
  async accountId(): Promise<number> {
    return (await this.getSession()).accountId;
  }

  private async getSession(): Promise<Session> {
    this.assertConfigured();
    if (this.session && this.now() - this.session.obtainedAt < SESSION_TTL_MS) return this.session;
    if (!this.loggingIn) {
      this.loggingIn = this.login().finally(() => {
        this.loggingIn = null;
      });
    }
    return this.loggingIn;
  }

  private async login(): Promise<Session> {
    const label = "POST /access/get_token";
    const form = new URLSearchParams({ access_token: this.config.accessToken, secret: this.config.secret });
    const res = await this.send(label, `${this.config.apiUrl}/access/get_token`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json", "User-Agent": USER_AGENT },
      body: form.toString(),
    });
    const token = typeof res.body?.token === "string" ? res.body.token : "";
    const accountId = Number(res.body?.account_id);
    if (!token || !Number.isFinite(accountId)) {
      throw new LengowError("Lengow login answered without a session token or account_id; check LENGOW_ACCESS_TOKEN and LENGOW_SECRET.", res.status);
    }
    this.session = { token, accountId, obtainedAt: this.now() };
    return this.session;
  }

  /** Authenticated call. Path starts with /v1.0/, /v3.0/ or /v3.1/, or is /me or /rate-limits. */
  async request(method: "GET" | "POST" | "PATCH" | "PUT" | "DELETE", path: string, opts: RequestOptions = {}): Promise<LengowResponse> {
    if (!ALLOWED_PATH.test(path)) throw new LengowError(`Refused: unexpected Lengow path ${path}.`);
    if (method !== "GET" && !this.config.allowWrite) {
      throw new LengowError(`Refused: ${method} ${path} changes data in Lengow and LENGOW_ALLOW_WRITE is not set to 1.`);
    }
    const hadSession = Boolean(this.session);
    let session = await this.getSession();
    try {
      return await this.authed(method, path, opts, session.token);
    } catch (e) {
      // A cached token may have expired early on Lengow's side: log in once more and retry, never more than once.
      if (hadSession && e instanceof LengowError && (e.status === 401 || e.status === 403) && method === "GET") {
        this.session = null;
        session = await this.getSession();
        return this.authed(method, path, opts, session.token);
      }
      throw e;
    }
  }

  private authed(method: string, path: string, opts: RequestOptions, token: string): Promise<LengowResponse> {
    const headers: Record<string, string> = { Authorization: token, Accept: "application/json", "User-Agent": USER_AGENT };
    let body: string | undefined;
    if (opts.json !== undefined) {
      headers["Content-Type"] = "application/json";
      body = JSON.stringify(opts.json);
    }
    return this.send(`${method} ${path}`, `${this.config.apiUrl}${path}${buildQuery(opts.query)}`, { method, headers, body });
  }

  private async send(label: string, url: string, init: { method: string; headers: Record<string, string>; body?: string }): Promise<LengowResponse> {
    const doFetch = this.config.fetchImpl ?? fetch;
    this.calls.push(label);
    let res: Response;
    try {
      res = await doFetch(url, { ...init, signal: AbortSignal.timeout(this.config.timeoutMs) });
    } catch (e) {
      throw new LengowError(`Network error calling Lengow (${label}): ${e instanceof Error ? e.message : e}`);
    }
    const text = await res.text();
    let parsed: any = null;
    if (text.trim()) {
      try {
        parsed = JSON.parse(text);
      } catch {
        if (res.ok) throw new LengowError(`Lengow returned HTTP ${res.status} with a body that is not JSON for ${label}.`, res.status);
      }
    }
    if (!res.ok) throw this.toError(res, parsed, text, label);
    return { status: res.status, headers: res.headers, body: parsed };
  }

  private toError(res: Response, body: any, text: string, label: string): LengowError {
    let code: string | undefined;
    let detail = "";
    const err = body?.error;
    const det = body?.detail;
    if (err && typeof err === "object") {
      code = err.code !== undefined ? String(err.code) : undefined;
      detail = typeof err.message === "string" ? err.message : "";
    } else if (typeof err === "string") {
      detail = err;
    } else if (typeof det === "string") {
      detail = det;
    } else if (det && typeof det === "object" && !Array.isArray(det)) {
      code = typeof det.error_code === "string" ? det.error_code : undefined;
      detail = [code, typeof det.message === "string" ? det.message : ""].filter(Boolean).join(": ");
    } else if (Array.isArray(body) && body.every((m: unknown) => typeof m === "string")) {
      // GET /v3.0/orders/actions/ answers 400 with a list of messages, e.g. ["account_id is not a number"].
      detail = body.join("; ");
    } else if (Array.isArray(det)) {
      detail = det
        .map((d: any) => `${Array.isArray(d?.loc) ? d.loc.join(".") : "?"}: ${d?.msg ?? JSON.stringify(d)}`)
        .join("; ");
    } else if (body && typeof body === "object") {
      // Order actions answer validation errors as {field: [messages]}.
      detail = Object.entries(body)
        .map(([k, v]) => `${k}: ${Array.isArray(v) ? v.join(" ") : String(v)}`)
        .join("; ");
    }
    if (!detail) detail = text.trim().slice(0, 300) || "no error body";
    let hint = "";
    if (label === "POST /access/get_token") {
      hint = " The login failed: check LENGOW_ACCESS_TOKEN and LENGOW_SECRET in Lengow > Company settings > API. Renewing them there revokes the old pair.";
    } else if (res.status === 401 || res.status === 403) {
      hint = " Check LENGOW_ACCESS_TOKEN and LENGOW_SECRET (renewing them in Lengow revokes the old pair) and that the API option is active on the account.";
    } else if (res.status === 429) {
      const wait = res.headers.get("Retry-After");
      hint = ` Lengow rate limited this call${wait ? `; retry after ${wait} seconds` : ""}.`;
    } else if (res.status === 530 || res.status === 540) {
      hint = res.status === 530 ? " Lengow calls 530 a logical error, usually a bad input parameter." : " Lengow calls 540 a technical error on its side.";
    }
    return new LengowError(`Lengow returned HTTP ${res.status} for ${label}: ${detail}.${hint}`, res.status, code);
  }
}
