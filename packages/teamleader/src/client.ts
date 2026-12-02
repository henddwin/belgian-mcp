// Teamleader Focus API client.
// Docs: https://developer.focus.teamleader.eu/docs/general-principles and /docs/authentication
// - Every call is `POST https://api.focus.teamleader.eu/<resource>.<action>` with a JSON body.
// - OAuth2 authorization code grant. Access tokens live ~1 hour. Refresh tokens are single use:
//   every refresh returns a NEW refresh token, and the old one stops working. So the token file is
//   written atomically and refreshes are serialised (in-process and across processes) by a lock.
// - Rate limit: 200 requests per sliding minute per integration per account (HTTP 429 + x-ratelimit-* headers).

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export const API_BASE = "https://api.focus.teamleader.eu";
export const AUTH_BASE = "https://focus.teamleader.eu/oauth2";
export const MAX_PAGE_SIZE = 100;

export interface TokenSet {
  access_token: string;
  refresh_token: string;
  /** epoch ms after which we treat the access token as expired (already includes a safety margin) */
  expires_at: number;
}

export interface TokenStore {
  load(): Promise<TokenSet | null>;
  save(tokens: TokenSet): Promise<void>;
  /** Run fn while holding an exclusive lock, so two processes never spend the same refresh token. */
  withLock<T>(fn: () => Promise<T>): Promise<T>;
}

export class TeamleaderError extends Error {
  constructor(
    message: string,
    readonly status?: number,
    readonly body?: unknown,
  ) {
    super(message);
    this.name = "TeamleaderError";
  }
}

export class NotAuthenticatedError extends TeamleaderError {
  constructor(detail = "") {
    super(
      `Not connected to Teamleader yet${detail ? ` (${detail})` : ""}. Run \`npm run auth\` (or \`belgian-mcp-teamleader auth\`) once to log in.`,
    );
    this.name = "NotAuthenticatedError";
  }
}

// ---------- token storage ----------

export function defaultTokenDir(): string {
  return process.env.TOKEN_DIR || path.join(os.homedir(), ".belgian-mcp", "teamleader");
}

export class FileTokenStore implements TokenStore {
  readonly file: string;
  private readonly lockDir: string;
  private chain: Promise<unknown> = Promise.resolve();

  constructor(
    readonly dir: string = defaultTokenDir(),
    private readonly seedRefreshToken?: string,
  ) {
    this.file = path.join(dir, "teamleader-tokens.json");
    this.lockDir = path.join(dir, "teamleader-tokens.lock");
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
        if (Date.now() > deadline) throw new TeamleaderError(`Timed out waiting for token lock ${this.lockDir}`);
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
  store: TokenStore;
  fetch?: typeof fetch;
  apiBase?: string;
  authBase?: string;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  /** max retries on 429 / 5xx / network errors */
  maxRetries?: number;
}

export type Body = Record<string, unknown>;

export interface Page<T> {
  items: T[];
  /** true when more results exist than were fetched */
  truncated: boolean;
}

export class TeamleaderClient {
  private readonly f: typeof fetch;
  private readonly apiBase: string;
  private readonly authBase: string;
  private readonly now: () => number;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly maxRetries: number;
  private memo = new Map<string, { at: number; value: Promise<unknown> }>();

  constructor(private readonly opts: ClientOptions) {
    this.f = opts.fetch ?? fetch;
    this.apiBase = opts.apiBase ?? API_BASE;
    this.authBase = opts.authBase ?? AUTH_BASE;
    this.now = opts.now ?? Date.now;
    this.sleep = opts.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
    this.maxRetries = opts.maxRetries ?? 4;
  }

  // ----- OAuth -----

  authorizeUrl(state: string, redirectUri = this.opts.redirectUri): string {
    const q = new URLSearchParams({ client_id: this.opts.clientId, response_type: "code", state });
    if (redirectUri) q.set("redirect_uri", redirectUri);
    return `${this.authBase}/authorize?${q}`;
  }

  async exchangeCode(code: string, redirectUri = this.opts.redirectUri): Promise<TokenSet> {
    return this.opts.store.withLock(() =>
      this.grant({ grant_type: "authorization_code", code, ...(redirectUri ? { redirect_uri: redirectUri } : {}) }),
    );
  }

  private async grant(extra: Record<string, string>): Promise<TokenSet> {
    if (!this.opts.clientId || !this.opts.clientSecret) {
      throw new TeamleaderError("TEAMLEADER_CLIENT_ID and TEAMLEADER_CLIENT_SECRET must be set.");
    }
    const res = await this.f(`${this.authBase}/access_token`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
      body: new URLSearchParams({
        client_id: this.opts.clientId,
        client_secret: this.opts.clientSecret,
        ...extra,
      }).toString(),
    });
    const text = await res.text();
    if (!res.ok) {
      if (extra.grant_type === "refresh_token" && (res.status === 400 || res.status === 401)) {
        throw new NotAuthenticatedError(`refresh token rejected: ${text.slice(0, 200)}`);
      }
      throw new TeamleaderError(`Teamleader token request failed (${res.status}): ${text.slice(0, 500)}`, res.status);
    }
    const data = JSON.parse(text) as { access_token: string; refresh_token: string; expires_in?: number };
    const tokens: TokenSet = {
      access_token: data.access_token,
      refresh_token: data.refresh_token,
      // refresh 5 minutes early
      expires_at: this.now() + Math.max(60, (data.expires_in ?? 3600) - 300) * 1000,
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

  // ----- API -----

  /** Call one API method, e.g. call("deals.list", { filter: {...} }). Retries 429/5xx. */
  async call<T = any>(method: string, body: Body = {}): Promise<T> {
    let token = await this.accessToken();
    let refreshedAfter401 = false;
    for (let attempt = 0; ; attempt++) {
      let res: Response;
      try {
        res = await this.f(`${this.apiBase}/${method}`, {
          method: "POST",
          headers: {
            Authorization: `Bearer ${token}`,
            "Content-Type": "application/json",
            Accept: "application/json",
          },
          body: JSON.stringify(body),
        });
      } catch (e) {
        if (attempt < this.maxRetries) {
          await this.sleep(1000 * 2 ** attempt);
          continue;
        }
        throw new TeamleaderError(`Network error calling ${method}: ${e instanceof Error ? e.message : e}`);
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
      if (res.status >= 500 && attempt < this.maxRetries) {
        await this.sleep(1000 * 2 ** attempt);
        continue;
      }

      const text = await res.text();
      if (!res.ok) {
        let detail = text.slice(0, 1000);
        try {
          const parsed = JSON.parse(text) as { errors?: { title?: string; detail?: string }[] };
          if (parsed.errors?.length) detail = parsed.errors.map((e) => e.title || e.detail).join("; ");
        } catch {
          /* not JSON */
        }
        throw new TeamleaderError(`Teamleader ${method} failed (${res.status}): ${detail}`, res.status, text);
      }
      if (!text) return undefined as T; // 204 No Content (e.g. deals.move)
      return JSON.parse(text) as T;
    }
  }

  private retryAfter(res: Response, attempt: number): number {
    const reset = res.headers.get("x-ratelimit-reset");
    if (reset) {
      const ms = Date.parse(reset) - this.now();
      if (Number.isFinite(ms) && ms > 0) return Math.min(ms + 250, 65_000);
    }
    return Math.min(5000 * (attempt + 1), 65_000);
  }

  /**
   * Fetch pages of a `.list` method until `max` items or the last page.
   * Teamleader pages are 1-based ({ page: { size, number } }); a short page means the end.
   */
  async list<T = any>(method: string, body: Body = {}, max = 100, pageSize = MAX_PAGE_SIZE): Promise<Page<T>> {
    const size = Math.max(1, Math.min(MAX_PAGE_SIZE, pageSize, max));
    const items: T[] = [];
    for (let number = 1; ; number++) {
      const res = await this.call<{ data: T[]; meta?: { matches?: number } }>(method, {
        ...body,
        page: { size, number },
      });
      const data = res?.data ?? [];
      items.push(...data);
      if (data.length < size) return { items, truncated: false };
      if (items.length >= max) {
        const matches = res.meta?.matches;
        return { items: items.slice(0, max), truncated: matches === undefined ? true : matches > max };
      }
    }
  }

  /** Small per-client memo for slow-changing lookups (users, phases, pipelines). */
  cached<T>(key: string, ttlMs: number, fn: () => Promise<T>): Promise<T> {
    const hit = this.memo.get(key);
    if (hit && this.now() - hit.at < ttlMs) return hit.value as Promise<T>;
    const value = fn();
    this.memo.set(key, { at: this.now(), value });
    value.catch(() => this.memo.delete(key));
    return value;
  }
}

export function clientFromEnv(overrides: Partial<ClientOptions> = {}): TeamleaderClient {
  return new TeamleaderClient({
    clientId: process.env.TEAMLEADER_CLIENT_ID || "",
    clientSecret: process.env.TEAMLEADER_CLIENT_SECRET || "",
    redirectUri: process.env.TEAMLEADER_REDIRECT_URI || "http://localhost:8765/callback",
    store: new FileTokenStore(defaultTokenDir(), process.env.TEAMLEADER_REFRESH_TOKEN || undefined),
    ...overrides,
  });
}

export function writeAllowed(): boolean {
  return ["1", "true", "yes"].includes((process.env.TEAMLEADER_ALLOW_WRITE || "").toLowerCase());
}
