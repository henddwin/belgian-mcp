// Lightspeed Restaurant K-Series API client.
// Docs: https://api-portal.lsk.lightspeed.app/quick-start/authentication/authorization-overview
// Reference (OpenAPI): https://api-portal.lsk.lightspeed.app/api-reference
// - REST with JSON. Production https://api.lsk.lightspeed.app, trial https://api.trial.lsk.lightspeed.app.
// - OAuth2 authorization code grant only. Client id and secret go in a Basic authorization header on the token
//   endpoint. Access tokens live 25 minutes. Refresh tokens are single use: every refresh returns a NEW refresh
//   token and the old one stops working. So the token file is written atomically and refreshes are serialised
//   (in-process and across processes) by a lock.
// - An API client is bound to one environment: a trial client does not work on production and the reverse.
// - The docs publish no rate limit. A 429 or 5xx is retried a few times, then reported.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export type Environment = "production" | "trial";

export const ENDPOINTS: Record<Environment, { api: string; auth: string }> = {
  production: {
    api: "https://api.lsk.lightspeed.app",
    auth: "https://auth.lsk-prod.app/realms/k-series/protocol/openid-connect",
  },
  trial: {
    api: "https://api.trial.lsk.lightspeed.app",
    auth: "https://auth.lsk-demo.app/realms/k-series/protocol/openid-connect",
  },
};

/** What a merchant's custom integration can be granted, plus the long-lived refresh token. */
export const DEFAULT_SCOPES = "financial-api items offline_access";

export interface TokenSet {
  access_token: string;
  refresh_token: string;
  /** epoch ms after which we treat the access token as expired (already includes a safety margin) */
  expires_at: number;
  /** scopes Lightspeed granted, as returned by the token endpoint */
  scope?: string;
}

export interface TokenStore {
  load(): Promise<TokenSet | null>;
  save(tokens: TokenSet): Promise<void>;
  /** Run fn while holding an exclusive lock, so two processes never spend the same refresh token. */
  withLock<T>(fn: () => Promise<T>): Promise<T>;
}

export class LightspeedError extends Error {
  constructor(
    message: string,
    readonly status?: number,
    readonly body?: unknown,
  ) {
    super(message);
    this.name = "LightspeedError";
  }
}

export class NotAuthenticatedError extends LightspeedError {
  constructor(detail = "") {
    super(
      `Not connected to Lightspeed yet${detail ? ` (${detail})` : ""}. Run \`npm run auth\` (or \`belgian-mcp-lightspeed auth\`) once to log in.`,
    );
    this.name = "NotAuthenticatedError";
  }
}

// ---------- token storage ----------

export function defaultTokenDir(): string {
  return process.env.TOKEN_DIR || path.join(os.homedir(), ".belgian-mcp", "lightspeed");
}

export class FileTokenStore implements TokenStore {
  readonly file: string;
  private readonly lockDir: string;
  private chain: Promise<unknown> = Promise.resolve();

  constructor(
    readonly dir: string = defaultTokenDir(),
    private readonly seedRefreshToken?: string,
    environment: Environment = "production",
  ) {
    // one file per environment: trial and production tokens are not interchangeable
    this.file = path.join(dir, `lightspeed-${environment}-tokens.json`);
    this.lockDir = path.join(dir, `lightspeed-${environment}-tokens.lock`);
  }

  async load(): Promise<TokenSet | null> {
    try {
      const t = JSON.parse(fs.readFileSync(this.file, "utf8")) as TokenSet;
      if (t.access_token && t.refresh_token) return t;
    } catch {
      /* no file yet */
    }
    if (this.seedRefreshToken) {
      // expired access token forces an immediate refresh with the seeded refresh token
      return { access_token: "", refresh_token: this.seedRefreshToken, expires_at: 0 };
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
        if (Date.now() > deadline) throw new LightspeedError(`Timed out waiting for token lock ${this.lockDir}`);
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
  redirectUri?: string;
  /** space-separated scopes to ask for at login */
  scopes?: string;
  environment?: Environment;
  /** business location used when a tool call does not name one */
  defaultBusinessLocationId?: string;
  store: TokenStore;
  fetch?: typeof fetch;
  apiBase?: string;
  authBase?: string;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  /** max retries on 429 / 5xx / network errors */
  maxRetries?: number;
}

export type QueryValue = string | number | boolean | undefined | null | (string | number)[];
export type Query = Record<string, QueryValue>;

export interface RequestOptions {
  query?: Query;
  body?: unknown;
}

/** Array values become repeated parameters (`status=A&status=B`), the OpenAPI default for query arrays. */
export function queryString(query: Query = {}): string {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(query)) {
    if (v === undefined || v === null || v === "") continue;
    if (Array.isArray(v)) for (const item of v) q.append(k, String(item));
    else q.append(k, String(v));
  }
  const s = q.toString();
  return s ? `?${s}` : "";
}

/** Pull the vendor's message out of the error shapes the reference documents. */
function errorDetail(text: string): string {
  try {
    const p = JSON.parse(text) as Record<string, any>;
    const parts: string[] = [];
    if (typeof p.error === "string") parts.push(p.error);
    if (typeof p.error_description === "string") parts.push(p.error_description);
    if (typeof p.message === "string") parts.push(p.message);
    for (const sub of Array.isArray(p.apiSubExceptions) ? p.apiSubExceptions : []) {
      parts.push([sub.field, sub.message, sub.rejectedValue !== undefined ? `(got ${sub.rejectedValue})` : ""].filter(Boolean).join(" "));
    }
    if (parts.length) return parts.join("; ").slice(0, 1000);
  } catch {
    /* not JSON */
  }
  return text.slice(0, 1000) || "(empty response body)";
}

export class LightspeedClient {
  readonly environment: Environment;
  readonly defaultBusinessLocationId?: string;
  private readonly f: typeof fetch;
  private readonly apiBase: string;
  private readonly authBase: string;
  private readonly now: () => number;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly maxRetries: number;
  private memo = new Map<string, { at: number; value: Promise<unknown> }>();

  constructor(private readonly opts: ClientOptions) {
    this.environment = opts.environment ?? "production";
    this.defaultBusinessLocationId = opts.defaultBusinessLocationId || undefined;
    this.f = opts.fetch ?? fetch;
    this.apiBase = opts.apiBase ?? ENDPOINTS[this.environment].api;
    this.authBase = opts.authBase ?? ENDPOINTS[this.environment].auth;
    this.now = opts.now ?? Date.now;
    this.sleep = opts.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
    this.maxRetries = opts.maxRetries ?? 3;
  }

  // ----- OAuth -----

  authorizeUrl(state: string, redirectUri = this.opts.redirectUri): string {
    const q = new URLSearchParams({
      response_type: "code",
      client_id: this.opts.clientId,
      scope: this.opts.scopes || DEFAULT_SCOPES,
      state,
    });
    if (redirectUri) q.set("redirect_uri", redirectUri);
    // Lightspeed's examples encode the space between scopes as %20
    return `${this.authBase}/auth?${q.toString().replace(/\+/g, "%20")}`;
  }

  async exchangeCode(code: string, redirectUri = this.opts.redirectUri): Promise<TokenSet> {
    return this.opts.store.withLock(() =>
      this.grant({ grant_type: "authorization_code", code, ...(redirectUri ? { redirect_uri: redirectUri } : {}) }),
    );
  }

  private async grant(form: Record<string, string>): Promise<TokenSet> {
    if (!this.opts.clientId || !this.opts.clientSecret) {
      throw new LightspeedError("LIGHTSPEED_CLIENT_ID and LIGHTSPEED_CLIENT_SECRET must be set.");
    }
    const basic = Buffer.from(`${this.opts.clientId}:${this.opts.clientSecret}`).toString("base64");
    const res = await this.f(`${this.authBase}/token`, {
      method: "POST",
      headers: {
        Authorization: `Basic ${basic}`,
        "Content-Type": "application/x-www-form-urlencoded",
        Accept: "application/json",
      },
      body: new URLSearchParams(form).toString(),
    });
    const text = await res.text();
    if (!res.ok) {
      if (form.grant_type === "refresh_token" && (res.status === 400 || res.status === 401)) {
        throw new NotAuthenticatedError(`refresh token rejected: ${errorDetail(text).slice(0, 200)}`);
      }
      throw new LightspeedError(`Lightspeed token request failed (${res.status}): ${errorDetail(text)}`, res.status, text);
    }
    const data = JSON.parse(text) as { access_token: string; refresh_token: string; expires_in?: number; scope?: string };
    if (!data.access_token || !data.refresh_token) {
      throw new LightspeedError("Lightspeed token response had no access_token or refresh_token.");
    }
    const lifetime = data.expires_in ?? 1500;
    const tokens: TokenSet = {
      access_token: data.access_token,
      refresh_token: data.refresh_token,
      // refresh 2 minutes early (access tokens live 25 minutes)
      expires_at: this.now() + Math.max(30, lifetime - 120) * 1000,
      scope: data.scope,
    };
    await this.opts.store.save(tokens);
    return tokens;
  }

  /** Returns a valid access token, refreshing (and rotating the refresh token) when needed. */
  async accessToken(force = false, failedToken?: string): Promise<string> {
    const current = await this.opts.store.load();
    if (!current) throw new NotAuthenticatedError();
    if (!force && current.access_token && this.now() < current.expires_at) return current.access_token;
    return this.opts.store.withLock(async () => {
      // re-read inside the lock: another process may have refreshed already
      const t = await this.opts.store.load();
      if (!t) throw new NotAuthenticatedError();
      const stillValid = t.access_token && this.now() < t.expires_at;
      if (stillValid && (!force || t.access_token !== failedToken)) return t.access_token;
      const fresh = await this.grant({ grant_type: "refresh_token", refresh_token: t.refresh_token });
      return fresh.access_token;
    });
  }

  /** Scopes of the stored token, when the token endpoint reported them. */
  async grantedScopes(): Promise<string[] | undefined> {
    const t = await this.opts.store.load();
    return t?.scope ? t.scope.split(/\s+/).filter(Boolean) : undefined;
  }

  // ----- API -----

  /** One API request, e.g. request("GET", "/f/data/businesses"). Retries 429/5xx and network errors. */
  async request<T = any>(method: string, apiPath: string, opts: RequestOptions = {}): Promise<T> {
    const url = `${this.apiBase}${apiPath}${queryString(opts.query)}`;
    const label = `${method} ${apiPath}`;
    let token = await this.accessToken();
    let refreshedAfter401 = false;
    for (let attempt = 0; ; attempt++) {
      let res: Response;
      try {
        res = await this.f(url, {
          method,
          headers: {
            Authorization: `Bearer ${token}`,
            Accept: "application/json",
            ...(opts.body !== undefined ? { "Content-Type": "application/json" } : {}),
          },
          ...(opts.body !== undefined ? { body: JSON.stringify(opts.body) } : {}),
        });
      } catch (e) {
        // only repeat requests that are safe to repeat
        if (method === "GET" && attempt < this.maxRetries) {
          await this.sleep(1000 * 2 ** attempt);
          continue;
        }
        throw new LightspeedError(`Network error calling Lightspeed ${label}: ${e instanceof Error ? e.message : e}`);
      }

      if (res.status === 401 && !refreshedAfter401) {
        refreshedAfter401 = true;
        token = await this.accessToken(true, token);
        continue;
      }
      if (res.status === 429 && attempt < this.maxRetries) {
        await this.sleep(this.retryAfter(res, attempt));
        continue;
      }
      if (res.status >= 500 && method === "GET" && attempt < this.maxRetries) {
        await this.sleep(1000 * 2 ** attempt);
        continue;
      }

      const text = await res.text();
      if (!res.ok) {
        let hint = "";
        if (res.status === 403) {
          hint = " The token may lack the scope for this endpoint (financial-api, items or staff-api), or the user has no access to this business location.";
        }
        throw new LightspeedError(`Lightspeed ${label} failed (${res.status}): ${errorDetail(text)}${hint}`, res.status, text);
      }
      if (!text) return undefined as T;
      try {
        return JSON.parse(text) as T;
      } catch {
        throw new LightspeedError(`Lightspeed ${label} returned a body that is not JSON: ${text.slice(0, 200)}`, res.status, text);
      }
    }
  }

  get<T = any>(apiPath: string, query?: Query): Promise<T> {
    return this.request<T>("GET", apiPath, { query });
  }

  private retryAfter(res: Response, attempt: number): number {
    const header = res.headers.get("retry-after");
    const seconds = header ? Number(header) : NaN;
    if (Number.isFinite(seconds) && seconds > 0) return Math.min(seconds * 1000, 60_000);
    return Math.min(2000 * 2 ** attempt, 60_000);
  }

  /** Small per-client memo for slow-changing lookups (businesses, accounting groups). */
  cached<T>(key: string, ttlMs: number, fn: () => Promise<T>): Promise<T> {
    const hit = this.memo.get(key);
    if (hit && this.now() - hit.at < ttlMs) return hit.value as Promise<T>;
    const value = fn();
    this.memo.set(key, { at: this.now(), value });
    value.catch(() => this.memo.delete(key));
    return value;
  }
}

export function environmentFromEnv(env: Record<string, string | undefined> = process.env): Environment {
  const raw = (env.LIGHTSPEED_ENV || "production").toLowerCase();
  if (raw === "production" || raw === "prod") return "production";
  if (raw === "trial" || raw === "demo") return "trial";
  throw new LightspeedError(`LIGHTSPEED_ENV must be "production" or "trial", got "${raw}".`);
}

export function clientFromEnv(overrides: Partial<ClientOptions> = {}): LightspeedClient {
  const environment = environmentFromEnv();
  return new LightspeedClient({
    clientId: process.env.LIGHTSPEED_CLIENT_ID || "",
    clientSecret: process.env.LIGHTSPEED_CLIENT_SECRET || "",
    redirectUri: process.env.LIGHTSPEED_REDIRECT_URI || "https://localhost",
    scopes: process.env.LIGHTSPEED_SCOPES || DEFAULT_SCOPES,
    environment,
    defaultBusinessLocationId: process.env.LIGHTSPEED_BUSINESS_LOCATION_ID || undefined,
    store: new FileTokenStore(defaultTokenDir(), process.env.LIGHTSPEED_REFRESH_TOKEN || undefined, environment),
    ...overrides,
  });
}

export function writeAllowed(): boolean {
  return ["1", "true", "yes"].includes((process.env.LIGHTSPEED_ALLOW_WRITE || "").toLowerCase());
}
