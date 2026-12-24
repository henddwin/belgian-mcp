// Officient (Exact Officient) HR API client.
// Docs: https://apidocs.officient.io/docs/getting-started and https://apidocs.officient.io/reference
// - REST, JSON only. Base URL https://api.officient.io/1.0. Every request carries `Authorization: Bearer <token>`.
// - Two ways to get a token:
//   1. a temporary access token generated on https://app.officient.io/developer (own account), or
//   2. OAuth2 authorization code: https://app.officient.io/authorize?client_id=..&state=.., then
//      POST /1.0/token (JSON body) with grant_type authorization_code or refresh_token.
//      Access tokens live 3600 s in the documented sample. Refresh tokens are long-lived and can be reused.
// - Pagination: `page` query parameter, zero-based, 30 items per page.
// - Rate limit: 30 calls per 5 seconds. Over the limit the API answers an empty body with HTTP 429.
//   This client throttles itself below that limit and retries a 429 after the window has passed.
//   5xx and network errors are retried for GET only; writes are never repeated automatically.

import { AsyncLocalStorage } from "node:async_hooks";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export const API_BASE = "https://api.officient.io/1.0";
export const AUTHORIZE_URL = "https://app.officient.io/authorize";
export const PAGE_SIZE = 30;
/** documented limit is 30 calls per 5 s; stay a little under it */
export const RATE_LIMIT = { calls: 25, windowMs: 5000 };

export interface TokenSet {
  access_token: string;
  refresh_token: string;
  /** epoch ms after which we treat the access token as expired (already includes a safety margin) */
  expires_at: number;
}

export interface TokenStore {
  load(): Promise<TokenSet | null>;
  save(tokens: TokenSet): Promise<void>;
  /** Run fn while holding an exclusive lock, so two processes do not refresh at the same moment. */
  withLock<T>(fn: () => Promise<T>): Promise<T>;
}

export class OfficientError extends Error {
  constructor(
    message: string,
    readonly status?: number,
    readonly body?: unknown,
  ) {
    super(message);
    this.name = "OfficientError";
  }
}

export class NotAuthenticatedError extends OfficientError {
  constructor(detail = "") {
    super(
      `Not connected to Officient${detail ? ` (${detail})` : ""}. Set OFFICIENT_ACCESS_TOKEN (temporary token from https://app.officient.io/developer) ` +
        "or run `npm run auth` (or `belgian-mcp-officient auth`) once to log in with OAuth.",
    );
    this.name = "NotAuthenticatedError";
  }
}

// ---------- token storage ----------

export function defaultTokenDir(): string {
  return process.env.TOKEN_DIR || path.join(os.homedir(), ".belgian-mcp", "officient");
}

export class FileTokenStore implements TokenStore {
  readonly file: string;
  private readonly lockDir: string;
  private chain: Promise<unknown> = Promise.resolve();

  constructor(
    readonly dir: string = defaultTokenDir(),
    private readonly seedRefreshToken?: string,
  ) {
    this.file = path.join(dir, "officient-tokens.json");
    this.lockDir = path.join(dir, "officient-tokens.lock");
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
        if (Date.now() > deadline) throw new OfficientError(`Timed out waiting for token lock ${this.lockDir}`);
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
  /** temporary access token from the developer page; when set, OAuth is not used */
  staticToken?: string;
  clientId: string;
  clientSecret: string;
  store: TokenStore;
  fetch?: typeof fetch;
  apiBase?: string;
  authorizeUrl?: string;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  /** max retries on 429 / 5xx / network errors */
  maxRetries?: number;
}

export type Query = Record<string, string | number | undefined>;

export interface Page<T> {
  items: T[];
  /** true when more results exist than were fetched */
  truncated: boolean;
  /** total_record_count when the endpoint reports it */
  total?: number;
}

const currentTool = new AsyncLocalStorage<string>();

/** Run fn with the MCP tool name attached, so every API call it makes sends X-Officient-Tool-Name. */
export function withToolName<T>(name: string, fn: () => Promise<T>): Promise<T> {
  return currentTool.run(name, fn);
}

export class OfficientClient {
  private readonly f: typeof fetch;
  private readonly apiBase: string;
  private readonly authorize: string;
  private readonly now: () => number;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly maxRetries: number;
  private memo = new Map<string, { at: number; value: Promise<unknown> }>();
  private sent: number[] = [];
  private slotChain: Promise<unknown> = Promise.resolve();

  constructor(private readonly opts: ClientOptions) {
    this.f = opts.fetch ?? fetch;
    this.apiBase = opts.apiBase ?? API_BASE;
    this.authorize = opts.authorizeUrl ?? AUTHORIZE_URL;
    this.now = opts.now ?? Date.now;
    this.sleep = opts.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
    this.maxRetries = opts.maxRetries ?? 4;
  }

  // ----- OAuth -----

  /** The documented authorize link takes only client_id and state; the callback URL is set on the client app. */
  authorizeUrl(state: string): string {
    return `${this.authorize}?${new URLSearchParams({ client_id: this.opts.clientId, state })}`;
  }

  async exchangeCode(code: string): Promise<TokenSet> {
    return this.opts.store.withLock(() => this.grant({ grant_type: "authorization_code", code }));
  }

  private async grant(extra: Record<string, string>, previousRefresh?: string): Promise<TokenSet> {
    if (!this.opts.clientId || !this.opts.clientSecret) {
      throw new OfficientError("OFFICIENT_CLIENT_ID and OFFICIENT_CLIENT_SECRET must be set.");
    }
    const res = await this.f(`${this.apiBase}/token`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ client_id: this.opts.clientId, client_secret: this.opts.clientSecret, ...extra }),
    });
    const text = await res.text();
    if (!res.ok) {
      if (extra.grant_type === "refresh_token" && (res.status === 400 || res.status === 401)) {
        throw new NotAuthenticatedError(`refresh token rejected (${res.status}): ${text.slice(0, 200)}`);
      }
      throw new OfficientError(`Officient token request failed (${res.status}): ${text.slice(0, 500)}`, res.status, text);
    }
    const data = JSON.parse(text) as { access_token?: string; refresh_token?: string; expires_in?: number };
    const refresh = data.refresh_token || previousRefresh;
    if (!data.access_token || !refresh) {
      throw new OfficientError(`Officient token response had no ${data.access_token ? "refresh_token" : "access_token"}.`, res.status, text);
    }
    const tokens: TokenSet = {
      access_token: data.access_token,
      refresh_token: refresh,
      // refresh 5 minutes early
      expires_at: this.now() + Math.max(60, (data.expires_in ?? 3600) - 300) * 1000,
    };
    await this.opts.store.save(tokens);
    return tokens;
  }

  /** Returns a valid access token: the static one, or the stored OAuth token (refreshed when needed). */
  async accessToken(force = false, failedToken?: string): Promise<string> {
    if (this.opts.staticToken) {
      if (force) {
        throw new OfficientError(
          "Officient rejected OFFICIENT_ACCESS_TOKEN (HTTP 401). Temporary tokens expire: generate a new one at https://app.officient.io/developer, or switch to the OAuth setup.",
          401,
        );
      }
      return this.opts.staticToken;
    }
    const current = await this.opts.store.load();
    if (!current) throw new NotAuthenticatedError();
    if (!force && current.access_token && this.now() < current.expires_at) return current.access_token;
    return this.opts.store.withLock(async () => {
      // re-read inside the lock: another process may have refreshed already
      const t = await this.opts.store.load();
      if (!t) throw new NotAuthenticatedError();
      const stillValid = t.access_token && this.now() < t.expires_at;
      if (stillValid && (!force || t.access_token !== failedToken)) return t.access_token;
      const fresh = await this.grant({ grant_type: "refresh_token", refresh_token: t.refresh_token }, t.refresh_token);
      return fresh.access_token;
    });
  }

  // ----- API -----

  /** Wait for a free slot in the sliding window (25 calls per 5 s). Calls are queued in order. */
  private slot(): Promise<void> {
    const run = this.slotChain.then(async () => {
      for (;;) {
        const t = this.now();
        this.sent = this.sent.filter((s) => t - s < RATE_LIMIT.windowMs);
        if (this.sent.length < RATE_LIMIT.calls) {
          this.sent.push(t);
          return;
        }
        await this.sleep(Math.max(1, this.sent[0] + RATE_LIMIT.windowMs - t));
      }
    });
    this.slotChain = run.catch(() => undefined);
    return run;
  }

  get<T = any>(pathname: string, query: Query = {}): Promise<T> {
    return this.request<T>("GET", pathname, { query });
  }

  /**
   * One API call, e.g. request("GET", "/people/list", { query: { page: 0 } }).
   * Retries 429 (documented empty response, nothing was processed) for every method; 5xx and network errors for GET only.
   */
  async request<T = any>(method: string, pathname: string, opts: { query?: Query; body?: unknown } = {}): Promise<T> {
    const q = new URLSearchParams();
    for (const [k, v] of Object.entries(opts.query ?? {})) if (v !== undefined && v !== "") q.set(k, String(v));
    const url = `${this.apiBase}${pathname}${q.size ? `?${q}` : ""}`;
    const label = `${method} ${pathname}`;
    const idempotent = method === "GET";
    const tool = currentTool.getStore();
    const toolName = tool && /^[a-zA-Z_]{1,50}$/.test(tool) ? tool : undefined;
    let token = await this.accessToken();
    let refreshedAfter401 = false;
    for (let attempt = 0; ; attempt++) {
      await this.slot();
      let res: Response;
      try {
        res = await this.f(url, {
          method,
          headers: {
            Authorization: `Bearer ${token}`,
            Accept: "application/json",
            // documented optional header that tells Officient's analytics the caller is an MCP server
            "X-Officient-Client-Type": "mcp",
            // documented optional header with the selected tool name (1-50 letters or underscores)
            ...(toolName ? { "X-Officient-Tool-Name": toolName } : {}),
            ...(opts.body !== undefined ? { "Content-Type": "application/json" } : {}),
          },
          ...(opts.body !== undefined ? { body: JSON.stringify(opts.body) } : {}),
        });
      } catch (e) {
        // only GET is retried after a network error: a POST/PUT/DELETE may have reached Officient already
        if (idempotent && attempt < this.maxRetries) {
          await this.sleep(1000 * 2 ** attempt);
          continue;
        }
        throw new OfficientError(`Network error calling Officient ${label}: ${e instanceof Error ? e.message : e}`);
      }

      if (res.status === 401 && !refreshedAfter401) {
        refreshedAfter401 = true;
        token = await this.accessToken(true, token);
        continue;
      }
      if (res.status === 429) {
        if (attempt < this.maxRetries) {
          // the API gives no retry header: wait one full window
          await this.sleep(RATE_LIMIT.windowMs);
          continue;
        }
        throw new OfficientError(`Officient ${label} failed (429): rate limit of 30 calls per 5 seconds still exceeded after ${attempt} retries.`, 429);
      }
      // 5xx is retried for GET only, so a write (or a signature email) is never sent twice
      if (res.status >= 500 && idempotent && attempt < this.maxRetries) {
        await this.sleep(1000 * 2 ** attempt);
        continue;
      }

      const text = await res.text();
      if (!res.ok) {
        throw new OfficientError(`Officient ${label} failed (${res.status}): ${errorDetail(text, res.status)}`, res.status, text);
      }
      if (!text) return undefined as T;
      try {
        return JSON.parse(text) as T;
      } catch {
        throw new OfficientError(`Officient ${label} returned a non-JSON body (${res.status}): ${text.slice(0, 200)}`, res.status, text);
      }
    }
  }

  /**
   * Fetch pages of a list endpoint (`page` = 0, 1, 2, ..; 30 items per page) until `max` items or the last page.
   * A short page ends the list; endpoints that report total_record_count stop there too.
   */
  async list<T = any>(pathname: string, query: Query = {}, max = 300): Promise<Page<T>> {
    const items: T[] = [];
    let total: number | undefined;
    for (let page = 0; ; page++) {
      const res = await this.get<{ data?: T[]; total_record_count?: number }>(pathname, { ...query, page });
      const data = Array.isArray(res?.data) ? res.data : [];
      if (typeof res?.total_record_count === "number") total = res.total_record_count;
      items.push(...data);
      const last = data.length < PAGE_SIZE || (total !== undefined && items.length >= total);
      if (items.length >= max) {
        const more = total !== undefined ? total > max : !last || items.length > max;
        return { items: items.slice(0, max), truncated: more, total };
      }
      if (last) return { items, truncated: false, total };
    }
  }

  /** Small per-client memo for slow-changing lookups (people list, teams). */
  cached<T>(key: string, ttlMs: number, fn: () => Promise<T>): Promise<T> {
    const hit = this.memo.get(key);
    if (hit && this.now() - hit.at < ttlMs) return hit.value as Promise<T>;
    const value = fn();
    this.memo.set(key, { at: this.now(), value });
    value.catch(() => this.memo.delete(key));
    return value;
  }
}

/** Officient error bodies: {status_code, reason_phrase}, {error, error_description} or {errors}. */
function errorDetail(text: string, status: number): string {
  if (!text) return status === 403 ? "forbidden (the token probably lacks the scope this endpoint needs)" : "empty response body";
  try {
    const p = JSON.parse(text) as Record<string, unknown>;
    if (typeof p.reason_phrase === "string" && p.reason_phrase) return p.reason_phrase;
    if (typeof p.error === "string") return [p.error, p.error_description].filter(Boolean).join(": ");
    if (p.errors !== undefined) return typeof p.errors === "string" ? p.errors : JSON.stringify(p.errors).slice(0, 800);
  } catch {
    /* not JSON */
  }
  return text.slice(0, 800);
}

export function clientFromEnv(overrides: Partial<ClientOptions> = {}): OfficientClient {
  return new OfficientClient({
    staticToken: process.env.OFFICIENT_ACCESS_TOKEN || undefined,
    clientId: process.env.OFFICIENT_CLIENT_ID || "",
    clientSecret: process.env.OFFICIENT_CLIENT_SECRET || "",
    store: new FileTokenStore(defaultTokenDir(), process.env.OFFICIENT_REFRESH_TOKEN || undefined),
    ...overrides,
  });
}

export function writeAllowed(): boolean {
  return ["1", "true", "yes"].includes((process.env.OFFICIENT_ALLOW_WRITE || "").toLowerCase());
}
