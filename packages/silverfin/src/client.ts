// Silverfin API client (API version 4).
// Docs: https://developer.silverfin.com/reference/authentication and https://developer.silverfin.com/reference/api-limits
// - Every data call is `GET|POST https://live.getsilverfin.com/api/v4/f/<firm_id>/...`. Lists take `page` and `per_page`.
// - OAuth2 authorization code grant. The redirect carries `code` and `authorized_firm_id`; the token endpoint is
//   firm-specific: `POST /f/<firm_id>/oauth/token`. Access tokens live 2 hours, refresh tokens 60 days.
// - OAuth host: the reference (December 2026, after the move to Visma Connect) says to use
//   https://connect.getsilverfin.com by default for authorize AND token, `live` only for firms that have not moved and
//   do not use SSO, and the firm's own `<subdomain>.getsilverfin.com` for SSO. The token request goes to the same host
//   as the authorize request. The API itself stays on https://live.getsilverfin.com (the `servers` entry).
//   Refresh tokens are single use: every refresh returns a NEW pair. So the token file is written atomically and
//   refreshes are serialised (in-process and across processes) by a lock.
// - Limit: one call in progress per company id; a second one is rejected with HTTP 429. Calls for the same company
//   are therefore queued here, and a 429 is retried after a short wait.
// - Errors are JSON `{ "error": "message" }`.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export const BASE_URL = "https://live.getsilverfin.com";
/** Default host for /oauth/authorize and /f/<firm_id>/oauth/token (Visma Connect). */
export const AUTH_URL = "https://connect.getsilverfin.com";
/** Documented default page size of most list endpoints. */
export const PAGE_SIZE = 200;
/** Documented default page size of the users, people and client meetings lists. */
export const SMALL_PAGE_SIZE = 10;

/** Scopes the read tools need. See https://developer.silverfin.com/reference/oauth-application-scopes */
export const READ_SCOPES = [
  "user:profile",
  "user:email",
  "administration:read",
  "financials:read",
  "financials:transactions:read",
  "workflows:read",
  "communication:read",
  "permanent_documents:read",
  "client_meetings:read",
];
/** Extra scopes the write tools need. */
export const WRITE_SCOPES = ["communication:write", "financials:write"];

export interface TokenSet {
  access_token: string;
  refresh_token: string;
  /** epoch ms after which we treat the access token as expired (already includes a safety margin) */
  expires_at: number;
  /** the firm the user granted access to (`authorized_firm_id` on the OAuth redirect) */
  firm_id: string;
}

export interface TokenStore {
  load(): Promise<TokenSet | null>;
  save(tokens: TokenSet): Promise<void>;
  /** Run fn while holding an exclusive lock, so two processes never spend the same refresh token. */
  withLock<T>(fn: () => Promise<T>): Promise<T>;
}

export class SilverfinError extends Error {
  constructor(
    message: string,
    readonly status?: number,
    readonly body?: unknown,
  ) {
    super(message);
    this.name = "SilverfinError";
  }
}

export class NotAuthenticatedError extends SilverfinError {
  constructor(detail = "") {
    super(
      `Not connected to Silverfin yet${detail ? ` (${detail})` : ""}. Run \`npm run auth\` (or \`belgian-mcp-silverfin auth\`) once to log in.`,
    );
    this.name = "NotAuthenticatedError";
  }
}

// ---------- token storage ----------

export function defaultTokenDir(): string {
  return process.env.TOKEN_DIR || path.join(os.homedir(), ".belgian-mcp", "silverfin");
}

export class FileTokenStore implements TokenStore {
  readonly file: string;
  private readonly lockDir: string;
  private chain: Promise<unknown> = Promise.resolve();

  constructor(
    readonly dir: string = defaultTokenDir(),
    private readonly seed?: { refreshToken: string; firmId: string },
  ) {
    this.file = path.join(dir, "silverfin-tokens.json");
    this.lockDir = path.join(dir, "silverfin-tokens.lock");
  }

  async load(): Promise<TokenSet | null> {
    try {
      const t = JSON.parse(fs.readFileSync(this.file, "utf8")) as TokenSet;
      if (t.access_token && t.refresh_token && t.firm_id) return t;
    } catch {
      /* no file yet */
    }
    if (this.seed?.refreshToken && this.seed.firmId) {
      // expired access token forces an immediate refresh with the seeded refresh token
      return { access_token: "", refresh_token: this.seed.refreshToken, expires_at: 0, firm_id: this.seed.firmId };
    }
    return null;
  }

  async save(t: TokenSet): Promise<void> {
    fs.mkdirSync(this.dir, { recursive: true, mode: 0o700 });
    const tmp = `${this.file}.${process.pid}.tmp`;
    const fd = fs.openSync(tmp, "w", 0o600);
    try {
      fs.writeSync(fd, JSON.stringify(t, null, 2));
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
    // atomic: a crash mid-write must never lose the only valid refresh token
    fs.renameSync(tmp, this.file);
  }

  withLock<T>(fn: () => Promise<T>): Promise<T> {
    // in-process queue first, then a cross-process lock directory (mkdir is atomic)
    const run = this.chain.then(() => this.crossProcess(fn));
    this.chain = run.catch(() => undefined);
    return run;
  }

  private async crossProcess<T>(fn: () => Promise<T>): Promise<T> {
    fs.mkdirSync(this.dir, { recursive: true, mode: 0o700 });
    const deadline = Date.now() + 30_000;
    for (;;) {
      try {
        fs.mkdirSync(this.lockDir);
        break;
      } catch {
        // stale lock (crashed process): older than 60 s
        try {
          if (Date.now() - fs.statSync(this.lockDir).mtimeMs > 60_000) {
            fs.rmSync(this.lockDir, { recursive: true, force: true });
            continue;
          }
        } catch {
          continue;
        }
        if (Date.now() > deadline) throw new SilverfinError(`Timed out waiting for token lock ${this.lockDir}`);
        await new Promise((r) => setTimeout(r, 100));
      }
    }
    try {
      return await fn();
    } finally {
      fs.rmSync(this.lockDir, { recursive: true, force: true });
    }
  }
}

export class MemoryTokenStore implements TokenStore {
  private chain: Promise<unknown> = Promise.resolve();
  constructor(public tokens: TokenSet | null = null) {}
  async load() {
    return this.tokens;
  }
  async save(t: TokenSet) {
    this.tokens = t;
  }
  withLock<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.chain.then(fn);
    this.chain = run.catch(() => undefined);
    return run;
  }
}

// ---------- client ----------

export interface ClientOptions {
  clientId: string;
  clientSecret: string;
  redirectUri: string;
  store: TokenStore;
  /** space separated OAuth scopes to request at login */
  scopes?: string;
  /** firm to pre-select on the login screen (the user can still pick another one) */
  firmId?: string;
  /** value for the Accept-Language header (nl, fr, en, ...): translates labels in responses */
  language?: string;
  /** API host (default https://live.getsilverfin.com) */
  baseUrl?: string;
  /** OAuth host for authorize and token (default https://connect.getsilverfin.com) */
  authUrl?: string;
  fetch?: typeof fetch;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  maxRetries?: number;
}

export type Query = Record<string, string | number | boolean | undefined | null>;
export type FormFields = [name: string, value: string][];

export interface Page<T> {
  items: T[];
  /** true when reading stopped at `max` and the last page read was full, so more rows may exist */
  truncated: boolean;
}

export class SilverfinClient {
  private readonly f: typeof fetch;
  private readonly now: () => number;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly maxRetries: number;
  readonly baseUrl: string;
  readonly authUrl: string;
  private readonly memo = new Map<string, { at: number; value: Promise<unknown> }>();
  /** one queue per company id: Silverfin allows one call in progress per company */
  private readonly companyQueues = new Map<string, Promise<unknown>>();

  constructor(private readonly opts: ClientOptions) {
    this.f = opts.fetch ?? fetch;
    this.now = opts.now ?? Date.now;
    this.sleep = opts.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
    this.maxRetries = opts.maxRetries ?? 4;
    this.baseUrl = (opts.baseUrl ?? BASE_URL).replace(/\/$/, "");
    this.authUrl = (opts.authUrl ?? AUTH_URL).replace(/\/$/, "");
  }

  // ----- OAuth -----

  /** Login URL. With a firm id it is /f/<firm_id>/oauth/authorize, which pre-selects that firm. */
  authorizeUrl(state: string, redirectUri = this.opts.redirectUri): string {
    const q = new URLSearchParams({
      client_id: this.opts.clientId,
      redirect_uri: redirectUri,
      response_type: "code",
      scope: this.opts.scopes ?? READ_SCOPES.join(" "),
      state,
    });
    const prefix = this.opts.firmId ? `/f/${encodeURIComponent(this.opts.firmId)}` : "";
    return `${this.authUrl}${prefix}/oauth/authorize?${q}`;
  }

  /** Exchange the authorization code (valid 10 minutes). firmId is `authorized_firm_id` from the redirect. */
  async exchangeCode(code: string, firmId: string, redirectUri = this.opts.redirectUri): Promise<TokenSet> {
    if (!firmId) throw new SilverfinError("The Silverfin redirect did not carry authorized_firm_id; cannot request a token without the firm id.");
    return this.opts.store.withLock(() => this.grant(firmId, { grant_type: "authorization_code", code }, redirectUri));
  }

  private async grant(firmId: string, params: Record<string, string>, redirectUri = this.opts.redirectUri): Promise<TokenSet> {
    // The reference documents these as query parameters of POST /f/{firm_id}/oauth/token.
    const q = new URLSearchParams({
      client_id: this.opts.clientId,
      client_secret: this.opts.clientSecret,
      redirect_uri: redirectUri,
      ...params,
    });
    let res: Response;
    try {
      // same host as the authorize request (see the header of this file)
      res = await this.f(`${this.authUrl}/f/${encodeURIComponent(firmId)}/oauth/token?${q}`, {
        method: "POST",
        headers: { Accept: "application/json" },
      });
    } catch (e) {
      throw new SilverfinError(`Network error calling the Silverfin token endpoint: ${e instanceof Error ? e.message : e}`);
    }
    const text = await res.text();
    if (!res.ok) {
      const detail = errorDetail(text);
      if (params.grant_type === "refresh_token" && (res.status === 400 || res.status === 401)) {
        throw new NotAuthenticatedError(`refresh token rejected (${res.status}): ${detail}`);
      }
      throw new SilverfinError(`Silverfin token request failed (${res.status}): ${detail}`, res.status, text);
    }
    const j = JSON.parse(text) as { access_token?: string; refresh_token?: string; expires_in?: number };
    if (!j.access_token || !j.refresh_token) {
      throw new SilverfinError("Silverfin token response did not contain access_token and refresh_token.", res.status, text);
    }
    // Access tokens are documented as valid for 2 hours; keep a 5 minute margin.
    const lifetime = typeof j.expires_in === "number" ? j.expires_in : 7200;
    const tokens: TokenSet = {
      access_token: j.access_token,
      refresh_token: j.refresh_token,
      expires_at: this.now() + (lifetime - 300) * 1000,
      firm_id: String(firmId),
    };
    await this.opts.store.save(tokens);
    return tokens;
  }

  private async session(force = false, failedToken?: string): Promise<TokenSet> {
    const current = await this.opts.store.load();
    if (!current) throw new NotAuthenticatedError();
    if (!force && current.access_token && this.now() < current.expires_at) return current;
    return this.opts.store.withLock(async () => {
      // re-read inside the lock: another process may have refreshed already
      const t = await this.opts.store.load();
      if (!t) throw new NotAuthenticatedError();
      const stillValid = t.access_token && this.now() < t.expires_at;
      if (stillValid && (!force || t.access_token !== failedToken)) return t;
      return this.grant(t.firm_id, { grant_type: "refresh_token", refresh_token: t.refresh_token });
    });
  }

  /** The firm id all calls are scoped to (from the stored login). */
  async firmId(): Promise<string> {
    return (await this.session()).firm_id;
  }

  // ----- API -----

  /** GET a path below /api/v4/f/<firm_id>, e.g. get("/companies/12/periods", { page: 1 }). */
  get<T = any>(apiPath: string, query: Query = {}): Promise<T> {
    return this.request<T>("GET", apiPath, query);
  }

  /** POST multipart/form-data (the content type the reference documents for its write endpoints). */
  post<T = any>(apiPath: string, fields: FormFields): Promise<T> {
    return this.request<T>("POST", apiPath, {}, fields);
  }

  private request<T>(method: string, apiPath: string, query: Query, fields?: FormFields): Promise<T> {
    const company = /^\/companies\/(\d+)(\/|$)/.exec(apiPath)?.[1];
    if (!company) return this.send<T>(method, apiPath, query, fields);
    // one call in progress per company id
    const prev = this.companyQueues.get(company) ?? Promise.resolve();
    const run = prev.then(() => this.send<T>(method, apiPath, query, fields));
    const tail = run.catch(() => undefined);
    this.companyQueues.set(company, tail);
    void tail.then(() => {
      if (this.companyQueues.get(company) === tail) this.companyQueues.delete(company);
    });
    return run;
  }

  private async send<T>(method: string, apiPath: string, query: Query, fields?: FormFields): Promise<T> {
    let s = await this.session();
    let refreshedAfter401 = false;
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(query)) if (v !== undefined && v !== null && v !== "") qs.set(k, String(v));
    const label = `${method} ${apiPath}`;
    for (let attempt = 0; ; attempt++) {
      const url = `${this.baseUrl}/api/v4/f/${encodeURIComponent(s.firm_id)}${apiPath}${qs.size ? `?${qs}` : ""}`;
      const headers: Record<string, string> = { Authorization: `Bearer ${s.access_token}`, Accept: "application/json" };
      if (this.opts.language) headers["Accept-Language"] = this.opts.language;
      let body: FormData | undefined;
      if (fields) {
        body = new FormData(); // fetch sets the multipart Content-Type with its boundary
        for (const [k, v] of fields) body.append(k, v);
      }
      let res: Response;
      try {
        res = await this.f(url, { method, headers, body });
      } catch (e) {
        // a write is not repeated after a network error: it may have reached Silverfin
        if (method === "GET" && attempt < this.maxRetries) {
          await this.sleep(1000 * 2 ** attempt);
          continue;
        }
        throw new SilverfinError(`Network error calling Silverfin ${label}: ${e instanceof Error ? e.message : e}`);
      }

      if (res.status === 401 && !refreshedAfter401) {
        refreshedAfter401 = true;
        s = await this.session(true, s.access_token);
        continue;
      }
      // 429 = another call for this company is still in progress; the request was rejected, so it is safe to resend
      if (res.status === 429 && attempt < this.maxRetries) {
        await this.sleep(Math.min(1000 * 2 ** attempt, 30_000));
        continue;
      }
      if (res.status >= 500 && method === "GET" && attempt < this.maxRetries) {
        await this.sleep(1000 * 2 ** attempt);
        continue;
      }

      const text = await res.text();
      if (!res.ok) {
        throw new SilverfinError(`Silverfin ${label} failed (${res.status}): ${errorDetail(text)}`, res.status, text);
      }
      if (!text) return undefined as T;
      try {
        return JSON.parse(text) as T;
      } catch {
        throw new SilverfinError(`Silverfin ${label} returned a non-JSON body (${res.status}): ${text.slice(0, 300)}`, res.status, text);
      }
    }
  }

  /**
   * Read pages of a list endpoint until `max` rows or the last page.
   * Pages are 1-based (`page`, `per_page`); a page shorter than `per_page` is the last one.
   * `pageSize` is the documented default of the endpoint (200, or 10 for users, people and client meetings).
   */
  async list<T = any>(apiPath: string, query: Query = {}, max = PAGE_SIZE, pageSize = PAGE_SIZE): Promise<Page<T>> {
    const items: T[] = [];
    for (let page = 1; ; page++) {
      const rows = await this.get<T[]>(apiPath, { ...query, page, per_page: pageSize });
      if (!Array.isArray(rows)) {
        throw new SilverfinError(`Silverfin GET ${apiPath} did not return a list.`, 200, rows);
      }
      items.push(...rows);
      if (rows.length < pageSize) return { items: items.slice(0, max), truncated: items.length > max };
      if (items.length >= max) return { items: items.slice(0, max), truncated: true };
    }
  }

  /** Small per-client memo for slow-changing lookups (firm, firm workflows). */
  cached<T>(key: string, ttlMs: number, fn: () => Promise<T>): Promise<T> {
    const hit = this.memo.get(key);
    if (hit && this.now() - hit.at < ttlMs) return hit.value as Promise<T>;
    const value = fn();
    this.memo.set(key, { at: this.now(), value });
    value.catch(() => this.memo.delete(key));
    return value;
  }
}

/** Silverfin errors are `{ "error": "message" }`. */
function errorDetail(text: string): string {
  try {
    const parsed = JSON.parse(text) as { error?: unknown; error_description?: unknown };
    const parts = [parsed.error, parsed.error_description].filter((p) => typeof p === "string" && p);
    if (parts.length) return parts.join(": ");
  } catch {
    /* not JSON */
  }
  return text.slice(0, 1000) || "no response body";
}

export function writeAllowed(): boolean {
  return ["1", "true", "yes"].includes((process.env.SILVERFIN_ALLOW_WRITE || "").toLowerCase());
}

/** Scopes requested at login: SILVERFIN_SCOPES, or the read scopes (plus the write scopes when writes are on). */
export function scopesFromEnv(): string {
  const custom = (process.env.SILVERFIN_SCOPES || "").trim();
  if (custom) return custom;
  return [...READ_SCOPES, ...(writeAllowed() ? WRITE_SCOPES : [])].join(" ");
}

export function clientFromEnv(overrides: Partial<ClientOptions> = {}): SilverfinClient {
  const firmId = process.env.SILVERFIN_FIRM_ID || undefined;
  const refresh = process.env.SILVERFIN_REFRESH_TOKEN || undefined;
  return new SilverfinClient({
    clientId: process.env.SILVERFIN_CLIENT_ID || "",
    clientSecret: process.env.SILVERFIN_CLIENT_SECRET || "",
    redirectUri: process.env.SILVERFIN_REDIRECT_URI || "http://localhost:8765/callback",
    store: new FileTokenStore(defaultTokenDir(), refresh && firmId ? { refreshToken: refresh, firmId } : undefined),
    scopes: scopesFromEnv(),
    firmId,
    language: process.env.SILVERFIN_LANGUAGE || undefined,
    baseUrl: process.env.SILVERFIN_BASE_URL || undefined,
    authUrl: process.env.SILVERFIN_AUTH_URL || undefined,
    ...overrides,
  });
}
