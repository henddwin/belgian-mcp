// Exact Online REST API client.
// Reference: https://start.exactonline.be/docs/HlpRestAPIResources.aspx
// - OData over HTTPS: GET <host>/api/v1/{division}/<service>/<Resource>?$select=...&$filter=...
//   The current division comes from GET /api/v1/current/Me.
// - Single-record APIs return at most 60 rows per request; the next page is the `__next` link in the answer
//   ("Exact Online REST API - Restrictions", support.exactonline.com).
// - OAuth2 authorization code grant at <host>/api/oauth2/auth and <host>/api/oauth2/token ("Authentication (OAuth2)"
//   steps 2-4, support.exactonline.com). Access tokens live 600 s; a new one may only be requested 570 s after the
//   previous one was received. Every refresh returns a NEW refresh token and the old one stops working. So the token
//   file is written atomically and refreshes are serialised (in-process and across processes) by a lock.
// - Limits ("API limits"): 60 calls per minute and 5,000 per day per app per division, HTTP 429 when exceeded; no
//   parallel calls; at most 10 errors (400/401/403/404) per hour per endpoint before the key is blocked.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export const DEFAULT_BASE_URL = "https://start.exactonline.be";

export interface TokenSet {
  access_token: string;
  refresh_token: string;
  /** epoch ms after which we treat the access token as expired (already includes a safety margin) */
  expires_at: number;
  /** epoch ms when Exact issued this access token. Exact refuses a new token within 570 s of the previous one. */
  obtained_at?: number;
}

/** Exact: "You can only request for a new access token after 570 seconds from the time you successfully received the previous access token." */
export const MIN_TOKEN_INTERVAL_MS = 570_000;

export interface TokenStore {
  load(): Promise<TokenSet | null>;
  save(tokens: TokenSet): Promise<void>;
  /** Run fn while holding an exclusive lock, so two processes never spend the same refresh token. */
  withLock<T>(fn: () => Promise<T>): Promise<T>;
}

export class ExactOnlineError extends Error {
  constructor(
    message: string,
    readonly status?: number,
    readonly body?: unknown,
  ) {
    super(message);
    this.name = "ExactOnlineError";
  }
}

export class NotAuthenticatedError extends ExactOnlineError {
  constructor(detail = "") {
    super(
      `Not connected to Exact Online yet${detail ? ` (${detail})` : ""}. Run \`npm run auth\` (or \`belgian-mcp-exact-online auth\`) once to log in.`,
    );
    this.name = "NotAuthenticatedError";
  }
}

// ---------- token storage ----------

export function defaultTokenDir(): string {
  return process.env.TOKEN_DIR || path.join(os.homedir(), ".belgian-mcp", "exact-online");
}

export class FileTokenStore implements TokenStore {
  readonly file: string;
  private readonly lockDir: string;
  private chain: Promise<unknown> = Promise.resolve();

  constructor(
    readonly dir: string = defaultTokenDir(),
    private readonly seedRefreshToken?: string,
  ) {
    this.file = path.join(dir, "exact-online-tokens.json");
    this.lockDir = path.join(dir, "exact-online-tokens.lock");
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
        if (Date.now() > deadline) throw new ExactOnlineError(`Timed out waiting for token lock ${this.lockDir}`);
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

// ---------- OData helpers ----------

const GUID = /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;

/** OData v2 literals, as used in the examples of the Exact reference pages. */
export const odata = {
  str(v: string): string {
    return `'${v.replace(/'/g, "''")}'`;
  },
  guid(v: string): string {
    if (!GUID.test(v)) throw new ExactOnlineError(`Not a valid id (GUID expected): ${v}`);
    return `guid'${v}'`;
  },
  date(v: string): string {
    if (!/^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(:\d{2})?)?$/.test(v)) {
      throw new ExactOnlineError(`Not a valid date (YYYY-MM-DD expected): ${v}`);
    }
    return `datetime'${v}'`;
  },
  and(...parts: (string | undefined | false)[]): string | undefined {
    const p = parts.filter((x): x is string => typeof x === "string" && x.length > 0);
    return p.length ? p.join(" and ") : undefined;
  },
};

/** "/Date(1767225600000)/" -> "2026-01-01" (or a full ISO timestamp when it has a time part). */
export function fromODataDate(v: string): string {
  const m = /^\/Date\((-?\d+)(?:[+-]\d{4})?\)\/$/.exec(v);
  if (!m) return v;
  const iso = new Date(Number(m[1])).toISOString();
  return iso.endsWith("T00:00:00.000Z") ? iso.slice(0, 10) : iso.replace(".000Z", "Z");
}

/** Strips OData bookkeeping (`__metadata`, deferred links) and converts /Date(...)/ values. */
export function normalise<T>(value: T): T {
  if (typeof value === "string") return fromODataDate(value) as unknown as T;
  if (Array.isArray(value)) return value.map((v) => normalise(v)) as unknown as T;
  if (value && typeof value === "object") {
    const o = value as Record<string, unknown>;
    if (o.__deferred) return undefined as unknown as T;
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(o)) {
      if (k === "__metadata") continue;
      // an expanded collection arrives as { results: [...] }
      if (v && typeof v === "object" && Array.isArray((v as { results?: unknown }).results)) {
        out[k] = normalise((v as { results: unknown[] }).results);
        continue;
      }
      const n = normalise(v);
      if (n !== undefined) out[k] = n;
    }
    return out as T;
  }
  return value;
}

// ---------- client ----------

export interface ClientOptions {
  clientId: string;
  clientSecret: string;
  redirectUri?: string;
  store: TokenStore;
  /** e.g. https://start.exactonline.be */
  baseUrl?: string;
  /** division (company) number to use when a call does not name one */
  division?: number;
  fetch?: typeof fetch;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  /** max retries on 429 (all calls) and on 408 / 503 / network errors (GET only) */
  maxRetries?: number;
}

export type Query = Record<string, string | number | undefined>;

export interface Page<T> {
  items: T[];
  /** true when more results exist than were fetched */
  truncated: boolean;
}

export class ExactOnlineClient {
  private readonly f: typeof fetch;
  readonly baseUrl: string;
  private readonly now: () => number;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly maxRetries: number;
  private memo = new Map<string, { at: number; value: Promise<unknown> }>();

  constructor(private readonly opts: ClientOptions) {
    this.f = opts.fetch ?? fetch;
    this.baseUrl = (opts.baseUrl || DEFAULT_BASE_URL).replace(/\/+$/, "");
    this.now = opts.now ?? Date.now;
    this.sleep = opts.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
    this.maxRetries = opts.maxRetries ?? 3;
  }

  // ----- OAuth -----

  authorizeUrl(state: string, redirectUri = this.opts.redirectUri): string {
    const q = new URLSearchParams({ client_id: this.opts.clientId, response_type: "code", state });
    if (redirectUri) q.set("redirect_uri", redirectUri);
    return `${this.baseUrl}/api/oauth2/auth?${q}`;
  }

  async exchangeCode(code: string, redirectUri = this.opts.redirectUri): Promise<TokenSet> {
    return this.opts.store.withLock(() =>
      this.grant({ grant_type: "authorization_code", code, ...(redirectUri ? { redirect_uri: redirectUri } : {}) }),
    );
  }

  private async grant(extra: Record<string, string>): Promise<TokenSet> {
    if (!this.opts.clientId || !this.opts.clientSecret) {
      throw new ExactOnlineError("EXACT_ONLINE_CLIENT_ID and EXACT_ONLINE_CLIENT_SECRET must be set.");
    }
    const res = await this.f(`${this.baseUrl}/api/oauth2/token`, {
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
      let detail = text.slice(0, 500);
      try {
        const p = JSON.parse(text) as { error?: string; error_description?: string };
        if (p.error) detail = [p.error, p.error_description].filter(Boolean).join(": ");
      } catch {
        /* not JSON */
      }
      if (/access.?token not expired/i.test(text)) {
        // Exact: "Rate limit exceeded: access_token not expired" when a token is requested within 570 s.
        throw new ExactOnlineError(
          `Exact Online refused a new access token (${res.status}): ${detail}. Exact allows one token request per 570 seconds; try again later.`,
          res.status,
          text,
        );
      }
      if (extra.grant_type === "refresh_token" && (res.status === 400 || res.status === 401)) {
        throw new NotAuthenticatedError(`refresh token rejected (${res.status}): ${detail}`);
      }
      throw new ExactOnlineError(`Exact Online token request failed (${res.status}): ${detail}`, res.status, text);
    }
    const data = JSON.parse(text) as { access_token: string; refresh_token: string; expires_in?: number | string };
    if (!data.access_token || !data.refresh_token) {
      throw new ExactOnlineError("Exact Online token answer has no access_token or refresh_token.", res.status, text);
    }
    const lifetime = Number(data.expires_in);
    if (!Number.isFinite(lifetime) || lifetime <= 0) {
      throw new ExactOnlineError("Exact Online token answer has no valid expires_in.", res.status, text);
    }
    const now = this.now();
    const tokens: TokenSet = {
      access_token: data.access_token,
      refresh_token: data.refresh_token,
      // Exact documents expires_in 600 and refuses a new token within 570 s, so we use the token until 30 s before
      // its end and never ask for a new one earlier than 570 s after this one.
      expires_at: now + Math.max(MIN_TOKEN_INTERVAL_MS, (lifetime - 30) * 1000),
      obtained_at: now,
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
      if (t.obtained_at !== undefined && this.now() - t.obtained_at < MIN_TOKEN_INTERVAL_MS) {
        // A 401 on a token younger than 570 s: Exact would refuse the refresh (and count another error), so stop here.
        throw new ExactOnlineError(
          "Exact Online rejected the access token (401), and a new token cannot be requested within 570 seconds of the previous one. " +
            "Check that the user still has access to this division, or run `npm run auth` again.",
          401,
        );
      }
      const fresh = await this.grant({ grant_type: "refresh_token", refresh_token: t.refresh_token });
      return fresh.access_token;
    });
  }

  // ----- API -----

  /** Builds <base>/api/v1/<path>?<query>. OData keys keep their `$`; values are percent-encoded. */
  url(pathAfterV1: string, query: Query = {}): string {
    const parts: string[] = [];
    for (const [k, v] of Object.entries(query)) {
      if (v === undefined || v === "") continue;
      parts.push(`${k}=${encodeURIComponent(String(v))}`);
    }
    return `${this.baseUrl}/api/v1/${pathAfterV1}${parts.length ? `?${parts.join("&")}` : ""}`;
  }

  /**
   * One HTTP call with bearer token. Retries 429 (all methods, unless the daily limit is used up) and 408 / 503 /
   * network errors (GET only). Exact says 500 is mostly a validation error and asks not to retry functional errors.
   */
  async request<T = any>(method: "GET" | "POST", url: string, body?: unknown): Promise<T> {
    if (!url.startsWith(`${this.baseUrl}/api/`)) {
      throw new ExactOnlineError(`Refusing to call a URL outside ${this.baseUrl}/api/: ${url}`);
    }
    const label = `${method} ${url.slice(this.baseUrl.length).split("?")[0]}`;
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
            ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
          },
          ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
        });
      } catch (e) {
        if (method === "GET" && attempt < this.maxRetries) {
          await this.sleep(1000 * 2 ** attempt);
          continue;
        }
        throw new ExactOnlineError(`Network error on ${label}: ${e instanceof Error ? e.message : e}`);
      }

      if (res.status === 401 && !refreshedAfter401) {
        refreshedAfter401 = true;
        token = await this.accessToken(true, token);
        continue;
      }
      if (res.status === 429) {
        // Documented headers: X-RateLimit-Remaining (per day) and X-RateLimit-Minutely-Remaining (per minute).
        const dailyExhausted = res.headers.get("x-ratelimit-remaining") === "0";
        if (!dailyExhausted && attempt < this.maxRetries) {
          await this.sleep(this.untilNextMinute());
          continue;
        }
        const text = await res.text();
        throw new ExactOnlineError(
          `Exact Online ${label} failed (429): ${
            dailyExhausted ? "the daily API limit for this company is used up" : "rate limit still exceeded after retries"
          }. ${errorDetail(text)}`.trim(),
          429,
          text,
        );
      }
      if ((res.status === 408 || res.status === 503) && method === "GET" && attempt < this.maxRetries) {
        await this.sleep(1000 * 2 ** attempt);
        continue;
      }

      const text = await res.text();
      if (!res.ok) {
        throw new ExactOnlineError(`Exact Online ${label} failed (${res.status}): ${errorDetail(text)}`, res.status, text);
      }
      if (!text) return undefined as T;
      try {
        return JSON.parse(text) as T;
      } catch {
        throw new ExactOnlineError(`Exact Online ${label} returned something that is not JSON: ${text.slice(0, 200)}`, res.status, text);
      }
    }
  }

  /**
   * Exact's minutely window is the clock minute ("60 calls between 10:00:00 and 10:00:40 ... rejected until 10:01:00"),
   * so wait until the next full minute plus a small margin.
   */
  private untilNextMinute(): number {
    const now = this.now();
    return 60_000 - (now % 60_000) + 500;
  }

  /** `__next` may be absolute or, as written in Exact's docs, start with "../" (the server URL). */
  private resolveNext(next: string): string {
    if (next.startsWith("../")) return `${this.baseUrl}/${next.slice(3)}`;
    if (next.startsWith("/")) return `${this.baseUrl}${next}`;
    return next;
  }

  /** Division to use: explicit argument, then EXACT_ONLINE_DIVISION, then CurrentDivision of /current/Me. */
  async division(explicit?: number): Promise<number> {
    if (explicit) return explicit;
    if (this.opts.division) return this.opts.division;
    return this.cached("current-division", 10 * 60_000, async () => {
      const me = await this.me();
      const d = Number(me.CurrentDivision);
      if (!Number.isInteger(d) || d <= 0) {
        throw new ExactOnlineError("Exact Online did not report a current division. Set EXACT_ONLINE_DIVISION or pass `division`.");
      }
      return d;
    });
  }

  /** GET /api/v1/current/Me: the logged-in user. */
  async me(): Promise<Record<string, any>> {
    const res = await this.request("GET", this.url("current/Me"));
    const rows = unwrap(res);
    if (!rows.length) throw new ExactOnlineError("Exact Online /current/Me returned no user.");
    return rows[0];
  }

  /**
   * GET a division-scoped resource and follow `__next` until `max` rows or the last page.
   * `resource` is the part after /api/v1/{division}/, e.g. "crm/Accounts".
   */
  async list<T = Record<string, any>>(resource: string, query: Query = {}, max = 60, division?: number): Promise<Page<T>> {
    const div = await this.division(division);
    let url: string | undefined = this.url(`${div}/${resource}`, query);
    const items: T[] = [];
    while (url) {
      const res: any = await this.request("GET", url);
      items.push(...(unwrap(res) as T[]));
      const next: unknown = res?.d?.__next;
      url = typeof next === "string" && next ? this.resolveNext(next) : undefined;
      if (items.length >= max) {
        return { items: items.slice(0, max), truncated: items.length > max || url !== undefined };
      }
    }
    return { items, truncated: false };
  }

  /** POST a new record to a division-scoped resource; returns the created record. */
  async create<T = Record<string, any>>(resource: string, body: unknown, division?: number): Promise<T> {
    const div = await this.division(division);
    const res = await this.request("POST", this.url(`${div}/${resource}`), body);
    return (unwrap(res)[0] ?? {}) as T;
  }

  /** Small per-client memo for slow-changing lookups (current division). */
  cached<T>(key: string, ttlMs: number, fn: () => Promise<T>): Promise<T> {
    const hit = this.memo.get(key);
    if (hit && this.now() - hit.at < ttlMs) return hit.value as Promise<T>;
    const value = fn();
    this.memo.set(key, { at: this.now(), value });
    value.catch(() => this.memo.delete(key));
    return value;
  }
}

/** OData v2 JSON: { d: { results: [...] } }, { d: [...] } or { d: {...} } for one record. */
function unwrap(res: any): Record<string, any>[] {
  const d = res?.d;
  if (d === undefined || d === null) return [];
  if (Array.isArray(d)) return normalise(d);
  if (Array.isArray(d.results)) return normalise(d.results);
  return [normalise(d)];
}

/** Exact error body: { "error": { "code": "", "message": { "lang": "", "value": "..." } } } */
function errorDetail(text: string): string {
  try {
    const p = JSON.parse(text) as { error?: { message?: { value?: string } | string } | string; error_description?: string };
    if (typeof p.error === "string") return [p.error, p.error_description].filter(Boolean).join(": ");
    const m = p.error?.message;
    if (typeof m === "string") return m;
    if (m?.value) return m.value;
  } catch {
    /* not JSON */
  }
  return text.slice(0, 1000);
}

export function clientFromEnv(overrides: Partial<ClientOptions> = {}): ExactOnlineClient {
  const division = Number(process.env.EXACT_ONLINE_DIVISION);
  return new ExactOnlineClient({
    clientId: process.env.EXACT_ONLINE_CLIENT_ID || "",
    clientSecret: process.env.EXACT_ONLINE_CLIENT_SECRET || "",
    redirectUri: process.env.EXACT_ONLINE_REDIRECT_URI || undefined,
    baseUrl: process.env.EXACT_ONLINE_BASE_URL || DEFAULT_BASE_URL,
    division: Number.isInteger(division) && division > 0 ? division : undefined,
    store: new FileTokenStore(defaultTokenDir(), process.env.EXACT_ONLINE_REFRESH_TOKEN || undefined),
    ...overrides,
  });
}

export function writeAllowed(): boolean {
  return ["1", "true", "yes"].includes((process.env.EXACT_ONLINE_ALLOW_WRITE || "").toLowerCase());
}
