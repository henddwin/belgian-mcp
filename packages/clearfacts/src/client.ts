// ClearFacts API client.
// Docs: https://developer.clearfacts.be/ (schema reference: https://assets-prod.cdn.clearfacts.be/doc/index.html)
// - One GraphQL endpoint: POST https://api.clearfacts.be/graphql with "Authorization: Bearer <token>".
//   Queries go as JSON ({ query, variables }); file uploads go as multipart form-data with the
//   fields `query`, `variables` and `file`.
// - Two ways to get a token:
//   1. A personal access token (80 characters, never expires), created in ClearFacts under profile > Integrations.
//   2. OpenID Connect authorization code flow with the `offline_access` scope: the access token lives one hour,
//      the refresh token 30 days, and every refresh returns a NEW refresh token and revokes the old pair (no grace
//      period). So the token file is written atomically and refreshes are serialised (in-process and across
//      processes) by a lock. Token requests go to the login domain (login.clearfacts.be or the accountant's own
//      domain); the docs say not to use api.clearfacts.be for them.
// - GraphQL errors come back with HTTP 200 and an `errors` array, so the body is always inspected. A call without a
//   token gets "User is not authenticated." with extensions.category = "authentication" (seen on the live endpoint);
//   an expired access token gets "The resource owner or authorization server denied the request. Access token is
//   expired" without a category (documented in the Refresh Token FAQ).
// - ClearFacts documents no rate limit.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export const API_URL = "https://api.clearfacts.be/graphql";
/** Generic login domain. An accountant's own domain (acme.clearfacts.be) may be used instead. */
export const LOGIN_BASE = "https://login.clearfacts.be";
/** Path of the token endpoint on the login domain (discovery document and "Refresh Tokens" on developer.clearfacts.be). */
export const TOKEN_PATH = "/oauth2-server/token";

/**
 * Messages that mean the bearer token was refused. The first is what the live endpoint returns without a token;
 * the second is the documented prefix for an expired, malformed or revoked access token.
 */
const AUTH_MESSAGE = /User is not authenticated|The resource owner or authorization server denied the request/i;

/** Scopes from the "Scopes and Claims" table on developer.clearfacts.be. */
export const READ_SCOPES = [
  "openid",
  "offline_access",
  "email",
  "profile",
  "accountant",
  "statistics",
  "read_administrations",
  "associate_read",
  "journal_read",
  "contact_read",
  "archive_read",
];
export const WRITE_SCOPES = ["upload_document", "archive_actions", "associate_actions"];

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

export class ClearfactsError extends Error {
  constructor(
    message: string,
    readonly status?: number,
    readonly body?: unknown,
  ) {
    super(message);
    this.name = "ClearfactsError";
  }
}

export class NotAuthenticatedError extends ClearfactsError {
  constructor(detail = "") {
    super(
      `Not connected to ClearFacts${detail ? ` (${detail})` : ""}. Set CLEARFACTS_ACCESS_TOKEN to a personal access token, ` +
        "or set CLEARFACTS_CLIENT_ID and CLEARFACTS_CLIENT_SECRET and run `npm run auth` (or `belgian-mcp-clearfacts auth`) once to log in.",
    );
    this.name = "NotAuthenticatedError";
  }
}

// ---------- token storage (OpenID Connect mode only) ----------

export function defaultTokenDir(): string {
  return process.env.TOKEN_DIR || path.join(os.homedir(), ".belgian-mcp", "clearfacts");
}

export class FileTokenStore implements TokenStore {
  readonly file: string;
  private readonly lockDir: string;
  private chain: Promise<unknown> = Promise.resolve();

  constructor(
    readonly dir: string = defaultTokenDir(),
    private readonly seedRefreshToken?: string,
  ) {
    this.file = path.join(dir, "clearfacts-tokens.json");
    this.lockDir = path.join(dir, "clearfacts-tokens.lock");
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
        if (Date.now() > deadline) throw new ClearfactsError(`Timed out waiting for token lock ${this.lockDir}`);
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
  /** Personal access token. When set, OpenID Connect is not used at all. */
  accessToken?: string;
  clientId?: string;
  clientSecret?: string;
  redirectUri?: string;
  /** space-separated scopes for the authorization request */
  scopes?: string;
  store: TokenStore;
  fetch?: typeof fetch;
  apiUrl?: string;
  loginBase?: string;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  /** max retries on 429 / 5xx / network errors (queries only, never mutations) */
  maxRetries?: number;
}

export type Variables = Record<string, unknown>;

export interface UploadFile {
  name: string;
  contentType: string;
  data: Uint8Array;
}

interface GraphqlError {
  message?: string;
  path?: unknown[];
  extensions?: { category?: string };
}

export class ClearfactsClient {
  private readonly f: typeof fetch;
  private readonly apiUrl: string;
  private readonly loginBase: string;
  private readonly now: () => number;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly maxRetries: number;
  private memo = new Map<string, { at: number; value: Promise<unknown> }>();

  constructor(private readonly opts: ClientOptions) {
    this.f = opts.fetch ?? fetch;
    this.apiUrl = opts.apiUrl ?? API_URL;
    this.loginBase = (opts.loginBase ?? LOGIN_BASE).replace(/\/$/, "");
    this.now = opts.now ?? Date.now;
    this.sleep = opts.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
    this.maxRetries = opts.maxRetries ?? 3;
  }

  /** true when a personal access token is configured (no login, no refresh) */
  get usesPersonalToken(): boolean {
    return Boolean(this.opts.accessToken);
  }

  // ----- OpenID Connect -----

  authorizeUrl(state: string, redirectUri = this.opts.redirectUri): string {
    if (!this.opts.clientId) throw new ClearfactsError("CLEARFACTS_CLIENT_ID must be set for the OpenID Connect login.");
    const q = new URLSearchParams({
      client_id: this.opts.clientId,
      response_type: "code",
      scope: this.opts.scopes || READ_SCOPES.join(" "),
      state,
    });
    if (redirectUri) q.set("redirect_uri", redirectUri);
    return `${this.loginBase}/oauth2-server/authorize?${q}`;
  }

  async exchangeCode(code: string, redirectUri = this.opts.redirectUri): Promise<TokenSet> {
    return this.opts.store.withLock(() =>
      this.grant(`${this.loginBase}${TOKEN_PATH}`, {
        grant_type: "authorization_code",
        code,
        ...(redirectUri ? { redirect_uri: redirectUri } : {}),
      }),
    );
  }

  private async grant(url: string, extra: Record<string, string>): Promise<TokenSet> {
    if (!this.opts.clientId || !this.opts.clientSecret) {
      throw new ClearfactsError("CLEARFACTS_CLIENT_ID and CLEARFACTS_CLIENT_SECRET must be set.");
    }
    // token_endpoint_auth_methods_supported = ["client_secret_post"]: credentials go in the form body
    const res = await this.f(url, {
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
        throw new NotAuthenticatedError(`refresh token rejected (${res.status}): ${text.slice(0, 200)}`);
      }
      throw new ClearfactsError(`ClearFacts token request failed (${res.status}): ${text.slice(0, 500)}`, res.status, text);
    }
    let data: { access_token?: string; refresh_token?: string; expires_in?: number };
    try {
      data = JSON.parse(text);
    } catch {
      throw new ClearfactsError(`ClearFacts token endpoint returned no JSON (${res.status}): ${text.slice(0, 200)}`, res.status, text);
    }
    if (!data.access_token) {
      throw new ClearfactsError(`ClearFacts token response has no access_token: ${text.slice(0, 200)}`, res.status, text);
    }
    if (!data.refresh_token) {
      throw new ClearfactsError(
        "ClearFacts returned no refresh token. The authorization request must include the offline_access scope " +
          "(check CLEARFACTS_SCOPES), or use a personal access token in CLEARFACTS_ACCESS_TOKEN instead.",
        res.status,
      );
    }
    const tokens: TokenSet = {
      access_token: data.access_token,
      refresh_token: data.refresh_token,
      // documented lifetime is one hour; refresh 5 minutes early
      expires_at: this.now() + Math.max(60, (data.expires_in ?? 3600) - 300) * 1000,
    };
    await this.opts.store.save(tokens);
    return tokens;
  }

  /** Returns a valid bearer token, refreshing (and rotating the refresh token) when needed. */
  async accessToken(force = false, failedToken?: string): Promise<string> {
    if (this.opts.accessToken) return this.opts.accessToken;
    const current = await this.opts.store.load();
    if (!current) throw new NotAuthenticatedError();
    if (!force && current.access_token && this.now() < current.expires_at) return current.access_token;
    return this.opts.store.withLock(async () => {
      // re-read inside the lock: another process may have refreshed already
      const t = await this.opts.store.load();
      if (!t) throw new NotAuthenticatedError();
      const stillValid = t.access_token && this.now() < t.expires_at;
      if (stillValid && (!force || t.access_token !== failedToken)) return t.access_token;
      const fresh = await this.grant(`${this.loginBase}${TOKEN_PATH}`, { grant_type: "refresh_token", refresh_token: t.refresh_token });
      return fresh.access_token;
    });
  }

  // ----- API -----

  /** The OpenID Connect userinfo endpoint: who the token belongs to. */
  async userinfo(): Promise<Record<string, unknown>> {
    const token = await this.accessToken();
    const url = `${this.loginBase}/oauth2-server/userinfo`;
    let res: Response;
    try {
      res = await this.f(url, { method: "GET", headers: { Authorization: `Bearer ${token}`, Accept: "application/json" } });
    } catch (e) {
      throw new ClearfactsError(`Network error calling ClearFacts userinfo: ${e instanceof Error ? e.message : e}`);
    }
    const text = await res.text();
    if (!res.ok) throw new ClearfactsError(`ClearFacts userinfo failed (${res.status}): ${messageOf(text)}`, res.status, text);
    return JSON.parse(text) as Record<string, unknown>;
  }

  /** Run one GraphQL query. Retries 429/5xx/network errors; refreshes the token once when ClearFacts rejects it. */
  async query<T = any>(query: string, variables: Variables = {}): Promise<T> {
    return this.send<T>(query, variables, undefined, true);
  }

  /** Run one GraphQL mutation, optionally with a file (multipart form-data). Never retried, so nothing is created twice. */
  async mutate<T = any>(query: string, variables: Variables = {}, file?: UploadFile): Promise<T> {
    return this.send<T>(query, variables, file, false);
  }

  private async send<T>(query: string, variables: Variables, file: UploadFile | undefined, retry: boolean): Promise<T> {
    const op = /(query|mutation)\s+(\w+)/.exec(query)?.[2] ?? "request";
    let token = await this.accessToken();
    let refreshed = false;
    const maxRetries = retry ? this.maxRetries : 0;
    for (let attempt = 0; ; attempt++) {
      let res: Response;
      try {
        const headers: Record<string, string> = { Authorization: `Bearer ${token}`, Accept: "application/json" };
        let body: BodyInit;
        if (file) {
          const form = new FormData();
          form.set("query", query);
          form.set("variables", JSON.stringify(variables));
          form.set("file", new Blob([file.data as BlobPart], { type: file.contentType }), file.name);
          body = form; // fetch sets the multipart boundary itself
        } else {
          headers["Content-Type"] = "application/json";
          body = JSON.stringify({ query, variables });
        }
        res = await this.f(this.apiUrl, { method: "POST", headers, body });
      } catch (e) {
        if (attempt < maxRetries) {
          await this.sleep(1000 * 2 ** attempt);
          continue;
        }
        throw new ClearfactsError(`Network error calling ClearFacts ${op}: ${e instanceof Error ? e.message : e}`);
      }

      if ((res.status === 429 || res.status >= 500) && attempt < maxRetries) {
        const after = Number(res.headers.get("retry-after"));
        await this.sleep(Number.isFinite(after) && after > 0 ? Math.min(after * 1000, 60_000) : 1000 * 2 ** attempt);
        continue;
      }

      const text = await res.text();
      let parsed: { data?: T; errors?: GraphqlError[]; message?: string } | undefined;
      try {
        parsed = JSON.parse(text);
      } catch {
        parsed = undefined;
      }
      const errors = parsed?.errors ?? [];
      const authFailed =
        res.status === 401 || errors.some((e) => e.extensions?.category === "authentication" || AUTH_MESSAGE.test(e.message ?? ""));
      // An authentication error means the resolver did not run, so repeating the call once is safe for mutations too.
      if (authFailed && !refreshed && !this.opts.accessToken) {
        refreshed = true;
        token = await this.accessToken(true, token);
        continue;
      }
      if (!res.ok) {
        const detail = errors.length ? errors.map((e) => e.message).join("; ") : messageOf(text);
        throw new ClearfactsError(`ClearFacts ${op} failed (${res.status}): ${detail}`, res.status, text);
      }
      if (errors.length) {
        const detail = errors.map((e) => (e.path?.length ? `${e.message} (at ${e.path.join(".")})` : e.message)).join("; ");
        const hint = authFailed
          ? " The token is missing, expired, revoked, or lacks the scope this call needs (see the scope table in the README)."
          : /scope|denied|permission|not allowed|authoriz/i.test(detail)
            ? " The token may lack the scope this call needs; see the scope table in the README."
            : "";
        throw new ClearfactsError(`ClearFacts ${op} failed (${res.status}): ${detail}.${hint}`, res.status, parsed);
      }
      if (!parsed || parsed.data === undefined || parsed.data === null) {
        throw new ClearfactsError(`ClearFacts ${op} returned no data (${res.status}): ${text.slice(0, 300)}`, res.status, text);
      }
      return parsed.data;
    }
  }

  /** Small per-client memo for slow-changing lookups (administrations). */
  cached<T>(key: string, ttlMs: number, fn: () => Promise<T>): Promise<T> {
    const hit = this.memo.get(key);
    if (hit && this.now() - hit.at < ttlMs) return hit.value as Promise<T>;
    const value = fn();
    this.memo.set(key, { at: this.now(), value });
    value.catch(() => this.memo.delete(key));
    return value;
  }
}

function messageOf(text: string): string {
  try {
    const j = JSON.parse(text) as { message?: string; error?: string; error_description?: string };
    return j.message || j.error_description || j.error || text.slice(0, 500);
  } catch {
    return text.slice(0, 500) || "empty response";
  }
}

export function writeAllowed(): boolean {
  return ["1", "true", "yes"].includes((process.env.CLEARFACTS_ALLOW_WRITE || "").toLowerCase());
}

export function scopesFromEnv(): string {
  return process.env.CLEARFACTS_SCOPES || [...READ_SCOPES, ...(writeAllowed() ? WRITE_SCOPES : [])].join(" ");
}

export function clientFromEnv(overrides: Partial<ClientOptions> = {}): ClearfactsClient {
  return new ClearfactsClient({
    accessToken: process.env.CLEARFACTS_ACCESS_TOKEN || undefined,
    clientId: process.env.CLEARFACTS_CLIENT_ID || "",
    clientSecret: process.env.CLEARFACTS_CLIENT_SECRET || "",
    redirectUri: process.env.CLEARFACTS_REDIRECT_URI || "http://localhost:8765/callback",
    scopes: scopesFromEnv(),
    loginBase: process.env.CLEARFACTS_LOGIN_URL || undefined,
    store: new FileTokenStore(defaultTokenDir(), process.env.CLEARFACTS_REFRESH_TOKEN || undefined),
    ...overrides,
  });
}
