// Ponto API client for a "custom integration" (one organisation, its own bank accounts).
// Docs: https://documentation.myponto.com/api and https://documentation.myponto.com/developers/custom-integrations
// - Base URL https://api.myponto.com, HTTPS only, JSON:API style payloads ({ data, links, meta }).
// - Auth: OAuth2 client credentials. POST /oauth2/token with "Authorization: Basic base64(client_id:client_secret)"
//   and grant_type=client_credentials returns { access_token, expires_in (about 1800 s), scope, token_type }.
//   There is no refresh token: when the access token expires we simply request a new one.
// - Sandbox and live use the same host; the client credentials decide which one you reach.
// - Paging is cursor based: page[limit] (1-100, default 10), page[after], page[before]; links.next carries the cursor.
// - Errors: HTTP 4xx/5xx with { errors: [{ code, detail }] }.
// The Ponto Connect API for software vendors (api.ibanity.com/ponto-connect, mutual TLS, signed requests,
// per-customer refresh tokens) is a different product and is not what this client talks to.

export const API_BASE = "https://api.myponto.com";
export const MAX_PAGE_SIZE = 100;

export class PontoError extends Error {
  constructor(
    message: string,
    readonly status?: number,
    readonly body?: unknown,
  ) {
    super(message);
    this.name = "PontoError";
  }
}

export class NotConfiguredError extends PontoError {
  constructor() {
    super(
      "PONTO_CLIENT_ID and PONTO_CLIENT_SECRET must be set. Create a custom integration in the Ponto dashboard (Integrations page) to get them.",
    );
    this.name = "NotConfiguredError";
  }
}

export interface ClientOptions {
  clientId: string;
  clientSecret: string;
  fetch?: typeof fetch;
  apiBase?: string;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  /** max retries on 429 / 5xx / network errors (5xx and network errors are retried for GET only) */
  maxRetries?: number;
}

export type Json = Record<string, any>;
export type Query = Record<string, string | number | undefined>;

export interface PageResult<T> {
  data: T[];
  /** cursor for the next page, undefined on the last page */
  after?: string;
}

export interface ListResult<T> {
  items: T[];
  /** true when more results exist than were fetched */
  truncated: boolean;
}

interface CachedToken {
  value: string;
  expiresAt: number;
  scope: string;
}

export class PontoClient {
  private readonly f: typeof fetch;
  private readonly apiBase: string;
  private readonly now: () => number;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly maxRetries: number;
  private token: CachedToken | null = null;
  private pendingToken: Promise<CachedToken> | null = null;
  private memo = new Map<string, { at: number; value: Promise<unknown> }>();

  constructor(private readonly opts: ClientOptions) {
    this.f = opts.fetch ?? fetch;
    this.apiBase = (opts.apiBase ?? API_BASE).replace(/\/$/, "");
    this.now = opts.now ?? Date.now;
    this.sleep = opts.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
    this.maxRetries = opts.maxRetries ?? 3;
  }

  // ----- OAuth2 client credentials -----

  private async requestToken(): Promise<CachedToken> {
    if (!this.opts.clientId || !this.opts.clientSecret) throw new NotConfiguredError();
    const basic = Buffer.from(`${this.opts.clientId}:${this.opts.clientSecret}`).toString("base64");
    let res: Response;
    try {
      res = await this.f(`${this.apiBase}/oauth2/token`, {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
          Accept: "application/json",
          Authorization: `Basic ${basic}`,
        },
        body: new URLSearchParams({ grant_type: "client_credentials" }).toString(),
      });
    } catch (e) {
      throw new PontoError(`Network error requesting a Ponto access token: ${e instanceof Error ? e.message : e}`);
    }
    const text = await res.text();
    if (!res.ok) {
      throw new PontoError(`Ponto token request failed (${res.status}): ${errorDetail(text)}`, res.status, text);
    }
    const data = JSON.parse(text) as { access_token: string; expires_in?: number; scope?: string };
    if (!data.access_token) throw new PontoError("Ponto token response has no access_token.", res.status, text);
    return {
      value: data.access_token,
      // renew one minute early
      expiresAt: this.now() + Math.max(30, (data.expires_in ?? 1800) - 60) * 1000,
      scope: data.scope ?? "",
    };
  }

  /** Returns a valid access token, requesting a new one when the cached one expired or was rejected. */
  async accessToken(rejected?: string): Promise<string> {
    const t = this.token;
    if (t && t.value !== rejected && this.now() < t.expiresAt) return t.value;
    if (!this.pendingToken) {
      this.pendingToken = this.requestToken().finally(() => {
        this.pendingToken = null;
      });
    }
    this.token = await this.pendingToken;
    return this.token.value;
  }

  /** Scopes of the integration ("ai" = account information, "pi" = payment initiation). */
  async scopes(): Promise<string[]> {
    await this.accessToken();
    return (this.token?.scope ?? "").split(/\s+/).filter(Boolean);
  }

  // ----- API -----

  /** One API call. GET is retried on 429, 5xx and network errors; other methods only on 429 (never sent twice otherwise). */
  async request<T = any>(method: "GET" | "POST" | "DELETE", path: string, opts: { query?: Query; body?: unknown } = {}): Promise<T> {
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(opts.query ?? {})) if (v !== undefined && v !== "") qs.set(k, String(v));
    const url = `${this.apiBase}${path}${qs.size ? `?${qs}` : ""}`;
    const safe = method === "GET";
    let token = await this.accessToken();
    let renewedAfter401 = false;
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
          body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
        });
      } catch (e) {
        if (safe && attempt < this.maxRetries) {
          await this.sleep(1000 * 2 ** attempt);
          continue;
        }
        throw new PontoError(`Network error calling Ponto ${method} ${path}: ${e instanceof Error ? e.message : e}`);
      }

      if (res.status === 401 && !renewedAfter401) {
        renewedAfter401 = true;
        token = await this.accessToken(token);
        continue;
      }
      if (res.status === 429 && attempt < this.maxRetries) {
        await this.sleep(retryAfterMs(res, attempt));
        continue;
      }
      if (res.status >= 500 && safe && attempt < this.maxRetries) {
        await this.sleep(1000 * 2 ** attempt);
        continue;
      }

      const text = await res.text();
      if (!res.ok) {
        throw new PontoError(`Ponto ${method} ${path} failed (${res.status}): ${errorDetail(text)}`, res.status, text);
      }
      if (!text) return undefined as T;
      return JSON.parse(text) as T;
    }
  }

  get<T = any>(path: string, query?: Query): Promise<T> {
    return this.request<T>("GET", path, { query });
  }

  /** One page of a list endpoint. */
  async page<T = Json>(path: string, pageSize = MAX_PAGE_SIZE, after?: string): Promise<PageResult<T>> {
    const size = Math.max(1, Math.min(MAX_PAGE_SIZE, pageSize));
    const res = await this.get<{ data?: T[]; links?: { next?: string } }>(path, { "page[limit]": size, "page[after]": after });
    return { data: res?.data ?? [], after: cursorFrom(res?.links?.next) };
  }

  /** Walks a list endpoint page by page, following links.next. */
  async *pages<T = Json>(path: string, pageSize = MAX_PAGE_SIZE): AsyncGenerator<PageResult<T>> {
    let after: string | undefined;
    for (;;) {
      const p = await this.page<T>(path, pageSize, after);
      yield p;
      if (!p.after || p.data.length === 0) return;
      after = p.after;
    }
  }

  /** Fetch up to `max` items of a list endpoint. */
  async list<T = Json>(path: string, max = 100): Promise<ListResult<T>> {
    const items: T[] = [];
    for await (const p of this.pages<T>(path, Math.min(MAX_PAGE_SIZE, max))) {
      items.push(...p.data);
      if (items.length >= max) return { items: items.slice(0, max), truncated: items.length > max || Boolean(p.after) };
    }
    return { items, truncated: false };
  }

  /** Small per-client memo for slow-changing lookups (bank names). */
  cached<T>(key: string, ttlMs: number, fn: () => Promise<T>): Promise<T> {
    const hit = this.memo.get(key);
    if (hit && this.now() - hit.at < ttlMs) return hit.value as Promise<T>;
    const value = fn();
    this.memo.set(key, { at: this.now(), value });
    value.catch(() => this.memo.delete(key));
    return value;
  }
}

/** "invalidCredentials: Your credentials are invalid." from { errors: [{ code, detail }] }, else the raw text. */
export function errorDetail(text: string): string {
  try {
    const parsed = JSON.parse(text) as { errors?: { code?: string; detail?: string }[]; error?: string; error_description?: string };
    if (parsed.errors?.length) return parsed.errors.map((e) => [e.code, e.detail].filter(Boolean).join(": ")).join("; ");
    if (parsed.error) return [parsed.error, parsed.error_description].filter(Boolean).join(": ");
  } catch {
    /* not JSON */
  }
  return text.slice(0, 1000) || "(empty response body)";
}

function cursorFrom(next?: string): string | undefined {
  if (!next) return undefined;
  try {
    return new URL(next).searchParams.get("page[after]") ?? undefined;
  } catch {
    return undefined;
  }
}

function retryAfterMs(res: Response, attempt: number): number {
  const header = res.headers.get("retry-after");
  const seconds = header ? Number(header) : NaN;
  if (Number.isFinite(seconds) && seconds > 0) return Math.min(seconds * 1000, 60_000);
  return Math.min(2000 * 2 ** attempt, 60_000);
}

export function clientFromEnv(overrides: Partial<ClientOptions> = {}): PontoClient {
  return new PontoClient({
    clientId: process.env.PONTO_CLIENT_ID || "",
    clientSecret: process.env.PONTO_CLIENT_SECRET || "",
    apiBase: process.env.PONTO_API_BASE || undefined,
    ...overrides,
  });
}

export function writeAllowed(): boolean {
  return ["1", "true", "yes"].includes((process.env.PONTO_ALLOW_WRITE || "").toLowerCase());
}
