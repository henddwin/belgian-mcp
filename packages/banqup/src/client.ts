// Banqup API client (the current Banqup platform, formerly Billtobox, by Unifiedpost / Banqup Group).
// Docs: https://docs.btx.banqup.com (guides, recipes, API Explorer with downloadable OpenAPI specs).
// - Hosts: api.btx.eu.banqup.com (production, all regions except France), api.uat.btx.eu.banqup.com (sandbox).
//   https://docs.btx.banqup.com/docs/api-guides/getting-started/make-api-call
// - Auth: OAuth 2.0 client credentials. POST https://<host>/oauth2/client_credential/gettoken
//   (form-encoded grant_type, client_id, client_secret) returns { access_token, token_type: "Bearer", ... }.
//   Access tokens are short-lived (the guide says 5 minutes), so the client caches one and asks for a new one
//   shortly before it expires or after a 401.
// - Every resource lives in a space: /<domain>/<service>/.../spaces/{spaceId}/...
// - Lists are paged with a zero-based `page` and `pageSize` (1 to 200).
// - Errors are problem details: { status, error, title, detail, requestId }.
// - Rate limit (production): 100,000 requests per hour, 500,000 per 12 hours. Above it Banqup answers 429 Too Many Requests
//   (RESOURCE_EXHAUSTED); https://docs.btx.banqup.com/docs/api-resources/api-fundamentals/error-handling. 429 is retried.

export const DEFAULT_HOST = "api.btx.eu.banqup.com";
export const MAX_PAGE_SIZE = 200;
/** Used only when the token response carries no expiry at all (the getting-started guide says 5 minutes). */
export const DEFAULT_TOKEN_TTL_MS = 5 * 60_000;

export class BanqupError extends Error {
  constructor(
    message: string,
    readonly status?: number,
    readonly body?: unknown,
  ) {
    super(message);
    this.name = "BanqupError";
  }
}

export type QueryValue = string | number | boolean | undefined | null | (string | number)[];
export type Query = Record<string, QueryValue>;

export interface RequestOptions {
  query?: Query;
  body?: unknown;
  /**
   * true for calls that are safe to repeat (all GETs, and POSTs that only read). Only these are retried on
   * 5xx and network errors, so an action such as "send" is never executed twice.
   */
  idempotent?: boolean;
}

export interface ClientOptions {
  clientId: string;
  clientSecret: string;
  /** API host without scheme, e.g. api.btx.eu.banqup.com */
  host?: string;
  /** default space id (BANQUP_SPACE_ID) */
  spaceId?: string;
  fetch?: typeof fetch;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  /** max retries on 429, and on 5xx / network errors for idempotent calls */
  maxRetries?: number;
}

export interface Page<T> {
  items: T[];
  /** total number of matches reported by Banqup, when it reported one */
  total?: number;
  /** true when more results exist than were fetched */
  truncated: boolean;
}

export interface Binary {
  contentType: string;
  bytes: Buffer;
}

/** Reads the `exp` claim (seconds) of a JWT without verifying it. Returns epoch ms, or undefined. */
export function jwtExpiry(token: string): number | undefined {
  const parts = token.split(".");
  if (parts.length !== 3) return undefined;
  try {
    const payload = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8")) as { exp?: unknown };
    return typeof payload.exp === "number" ? payload.exp * 1000 : undefined;
  } catch {
    return undefined;
  }
}

function normaliseHost(host: string | undefined): string {
  const h = (host || DEFAULT_HOST).trim().replace(/^https?:\/\//, "").replace(/\/+$/, "");
  if (!/^[a-z0-9.-]+(:\d+)?$/i.test(h)) throw new BanqupError(`BANQUP_API_HOST is not a valid host name: "${host}"`);
  return h;
}

export class BanqupClient {
  readonly host: string;
  readonly defaultSpaceId?: string;
  private readonly f: typeof fetch;
  private readonly now: () => number;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly maxRetries: number;
  private token: { value: string; expiresAt: number } | null = null;
  private pending: Promise<string> | null = null;
  private memo = new Map<string, { at: number; value: Promise<unknown> }>();

  constructor(private readonly opts: ClientOptions) {
    this.host = normaliseHost(opts.host);
    this.defaultSpaceId = opts.spaceId || undefined;
    this.f = opts.fetch ?? fetch;
    this.now = opts.now ?? Date.now;
    this.sleep = opts.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
    this.maxRetries = opts.maxRetries ?? 3;
  }

  // ----- OAuth client credentials -----

  /** Returns a valid access token, requesting a new one when the cached one is missing or about to expire. */
  async accessToken(force = false): Promise<string> {
    if (!force && this.token && this.now() < this.token.expiresAt) return this.token.value;
    // one token request at a time, shared by concurrent callers
    this.pending ??= this.requestToken().finally(() => {
      this.pending = null;
    });
    return this.pending;
  }

  private async requestToken(): Promise<string> {
    if (!this.opts.clientId || !this.opts.clientSecret) {
      throw new BanqupError(
        "BANQUP_CLIENT_ID and BANQUP_CLIENT_SECRET must be set. Create an app on https://dev.btx.banqup.com and copy its credentials.",
      );
    }
    const url = `https://${this.host}/oauth2/client_credential/gettoken`;
    let res: Response;
    try {
      res = await this.f(url, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
        body: new URLSearchParams({
          grant_type: "client_credentials",
          client_id: this.opts.clientId,
          client_secret: this.opts.clientSecret,
        }).toString(),
      });
    } catch (e) {
      throw new BanqupError(`Network error requesting a Banqup access token: ${e instanceof Error ? e.message : e}`);
    }
    const text = await res.text();
    if (!res.ok) {
      throw new BanqupError(`Banqup token request failed (${res.status}): ${describeError(text)}`, res.status, text);
    }
    let data: { access_token?: string; expires_in?: number | string };
    try {
      data = JSON.parse(text);
    } catch {
      throw new BanqupError(`Banqup token response was not JSON: ${text.slice(0, 200)}`, res.status, text);
    }
    if (!data.access_token) throw new BanqupError("Banqup token response has no access_token.", res.status, text);
    const expiresIn = Number(data.expires_in);
    const expiry =
      jwtExpiry(data.access_token) ??
      (Number.isFinite(expiresIn) && expiresIn > 0 ? this.now() + expiresIn * 1000 : this.now() + DEFAULT_TOKEN_TTL_MS);
    // renew 30 seconds early, but never treat a fresh token as already expired
    this.token = { value: data.access_token, expiresAt: Math.max(this.now() + 5_000, expiry - 30_000) };
    return data.access_token;
  }

  // ----- requests -----

  url(path: string, query: Query = {}): string {
    const q = new URLSearchParams();
    for (const [k, v] of Object.entries(query)) {
      if (v === undefined || v === null || v === "") continue;
      if (Array.isArray(v)) {
        if (v.length) q.set(k, v.join(","));
      } else q.set(k, String(v));
    }
    const qs = q.toString();
    return `https://${this.host}${path}${qs ? `?${qs}` : ""}`;
  }

  private async send(method: string, path: string, o: RequestOptions, accept: string): Promise<Response> {
    const idempotent = o.idempotent ?? method === "GET";
    const url = this.url(path, o.query);
    let token = await this.accessToken();
    let retried401 = false;
    for (let attempt = 0; ; attempt++) {
      let res: Response;
      try {
        res = await this.f(url, {
          method,
          headers: {
            Authorization: `Bearer ${token}`,
            Accept: accept,
            ...(o.body !== undefined ? { "Content-Type": "application/json" } : {}),
          },
          body: o.body !== undefined ? JSON.stringify(o.body) : undefined,
        });
      } catch (e) {
        if (idempotent && attempt < this.maxRetries) {
          await this.sleep(1000 * 2 ** attempt);
          continue;
        }
        throw new BanqupError(`Network error calling Banqup ${method} ${path}: ${e instanceof Error ? e.message : e}`);
      }
      if (res.status === 401 && !retried401) {
        retried401 = true;
        token = await this.accessToken(true);
        continue;
      }
      if (res.status === 429 && attempt < this.maxRetries) {
        const after = Number(res.headers.get("retry-after"));
        await this.sleep(Number.isFinite(after) && after > 0 ? Math.min(after * 1000, 60_000) : 5000 * (attempt + 1));
        continue;
      }
      if (res.status >= 500 && idempotent && attempt < this.maxRetries) {
        await this.sleep(1000 * 2 ** attempt);
        continue;
      }
      if (!res.ok) {
        const text = await res.text();
        throw new BanqupError(`Banqup ${method} ${path} failed (${res.status}): ${describeError(text)}${hint(res.status)}`, res.status, text);
      }
      return res;
    }
  }

  /** Call one endpoint and parse the JSON answer. Returns undefined for an empty body (202, 204). */
  async request<T = any>(method: string, path: string, o: RequestOptions = {}): Promise<T> {
    const res = await this.send(method, path, o, "application/json");
    const text = await res.text();
    if (!text) return undefined as T;
    try {
      return JSON.parse(text) as T;
    } catch {
      throw new BanqupError(`Banqup ${method} ${path} returned a non-JSON body: ${text.slice(0, 200)}`, res.status, text);
    }
  }

  get<T = any>(path: string, query?: Query): Promise<T> {
    return this.request<T>("GET", path, { query });
  }

  /** Download raw content (PDF, UBL XML, images). */
  async getBinary(path: string): Promise<Binary> {
    const res = await this.send("GET", path, {}, "*/*");
    return {
      contentType: res.headers.get("content-type") || "application/octet-stream",
      bytes: Buffer.from(await res.arrayBuffer()),
    };
  }

  /**
   * Fetch pages of a list endpoint until `max` items or the last page.
   * Banqup pages are zero-based (`page`, `pageSize` up to 200); `key` is the array in the answer
   * ("documents", "connections", "spaces", ...). A short page means the end.
   */
  async list<T = any>(path: string, key: string, query: Query = {}, max = 100): Promise<Page<T>> {
    const pageSize = Math.max(1, Math.min(MAX_PAGE_SIZE, max));
    const items: T[] = [];
    let total: number | undefined;
    for (let page = 0; ; page++) {
      const res = await this.get<Record<string, any>>(path, { ...query, page, pageSize, includeTotalElements: true });
      const rows = res?.[key];
      if (res && rows !== undefined && !Array.isArray(rows)) {
        throw new BanqupError(`Banqup GET ${path} returned "${key}" that is not a list.`);
      }
      const data: T[] = rows ?? [];
      if (typeof res?.totalElements === "number") total = res.totalElements;
      items.push(...data);
      const done = data.length < pageSize || (total !== undefined && items.length >= total);
      if (done) return { items: items.slice(0, max), total: total ?? items.length, truncated: items.length > max };
      if (items.length >= max) return { items: items.slice(0, max), total, truncated: total === undefined ? true : total > max };
    }
  }

  /** Small per-client memo for slow-changing lookups (the list of spaces). */
  cached<T>(key: string, ttlMs: number, fn: () => Promise<T>): Promise<T> {
    const hit = this.memo.get(key);
    if (hit && this.now() - hit.at < ttlMs) return hit.value as Promise<T>;
    const value = fn();
    this.memo.set(key, { at: this.now(), value });
    value.catch(() => this.memo.delete(key));
    return value;
  }
}

/** Turns a Banqup problem-detail body into one readable line. */
export function describeError(text: string): string {
  try {
    const p = JSON.parse(text) as Record<string, any>;
    // ProblemDetail (title, detail, properties) and ApiErrorProblemDetail (error, requestId, problems[]) in the specs.
    // A 409 on :send "carries a code" (DOCUMENT_NOT_VALIDATED, ...); it may sit at the top level or under properties.
    const code = p.code ?? p.properties?.code;
    const parts = [p.error, code, p.title, p.detail ?? p.message ?? p.error_description].filter((x) => typeof x === "string" && x);
    const nested = p.violations ?? p.errors ?? p.problems;
    const violations = Array.isArray(nested)
      ? nested
          .map((v: any) =>
            typeof v === "string" ? v : [v.field ?? v.path ?? v.error, v.message ?? v.detail ?? v.title].filter(Boolean).join(": "),
          )
          .filter(Boolean)
          .slice(0, 10)
          .join("; ")
      : "";
    const line = [...new Set(parts)].join(": ") + (violations ? ` [${violations}]` : "") + (p.requestId ? ` (requestId ${p.requestId})` : "");
    if (line.trim()) return line;
  } catch {
    /* not JSON */
  }
  return text.slice(0, 500) || "empty response body";
}

function hint(status: number): string {
  if (status === 403) {
    return (
      " Check that the API is enabled for your app on the Banqup Developer Portal and that a space administrator added the app id " +
      "under Settings > External applications with a role that covers this action."
    );
  }
  if (status === 401) return " The client id or secret was rejected for this host (production and sandbox use different credentials).";
  return "";
}

export function clientFromEnv(overrides: Partial<ClientOptions> = {}): BanqupClient {
  return new BanqupClient({
    clientId: process.env.BANQUP_CLIENT_ID || "",
    clientSecret: process.env.BANQUP_CLIENT_SECRET || "",
    host: process.env.BANQUP_API_HOST || undefined,
    spaceId: process.env.BANQUP_SPACE_ID || undefined,
    ...overrides,
  });
}

export function writeAllowed(): boolean {
  return ["1", "true", "yes"].includes((process.env.BANQUP_ALLOW_WRITE || "").toLowerCase());
}
