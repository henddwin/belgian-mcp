// WinBooks on Web REST API client.
// Docs (Developers space): https://help-winbooks.atlassian.net/wiki/spaces/DEV/pages/3211271/WinBooks+on+Web+Rest+API
// - Token: POST {host}/OAuth20/Token, "Authorization: Basic base64(email)", form body grant_type=exchange_token&code=<exchange token>.
// - Data:  {host}/app/{OM}/{CodeOrId}/Folder/{FolderCode} (one object) and {host}/app/{OM}s/Folder/{FolderCode} (list),
//          with "Authorization: Bearer <access_token>". The plural is always the singular name plus "s" (GLTranss, Addresss).
// - Search: POST {host}/app/{OM}s/Folder/{FolderCode}/ExecuteCriteria with a JSON criteria body.
// - Chunking: the API handles 100 objects per call and returns a ContinuePath header; resend the same request with that
//   header until it is no longer returned.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export interface TokenSet {
  access_token: string;
  refresh_token: string;
  /** epoch ms after which the access token is treated as expired (already includes a safety margin) */
  expires_at: number;
}

export interface TokenStore {
  load(): Promise<TokenSet | null>;
  save(tokens: TokenSet): Promise<void>;
  /**
   * Optional exclusive lock across processes (the hosted token database). When present, a renewal reads the stored
   * tokens again inside the lock, so two requests never spend the same refresh token.
   */
  withLock?<T>(fn: () => Promise<T>): Promise<T>;
}

export class WinbooksError extends Error {
  constructor(
    message: string,
    readonly status?: number,
    readonly body?: unknown,
  ) {
    super(message);
    this.name = "WinbooksError";
  }
}

// ---------- token storage ----------

export function defaultTokenDir(): string {
  return process.env.TOKEN_DIR || path.join(os.homedir(), ".belgian-mcp", "winbooks");
}

export class FileTokenStore implements TokenStore {
  readonly file: string;

  constructor(
    readonly dir: string = defaultTokenDir(),
    private readonly seedRefreshToken?: string,
  ) {
    this.file = path.join(dir, "winbooks-tokens.json");
  }

  async load(): Promise<TokenSet | null> {
    try {
      const t = JSON.parse(fs.readFileSync(this.file, "utf8")) as TokenSet;
      if (t.access_token || t.refresh_token) return t;
    } catch {
      /* no file yet */
    }
    if (this.seedRefreshToken) return { access_token: "", refresh_token: this.seedRefreshToken, expires_at: 0 };
    return null;
  }

  async save(t: TokenSet): Promise<void> {
    fs.mkdirSync(this.dir, { recursive: true, mode: 0o700 });
    const tmp = `${this.file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(t, null, 2), { mode: 0o600 });
    fs.renameSync(tmp, this.file);
  }
}

export class MemoryTokenStore implements TokenStore {
  constructor(public tokens: TokenSet | null = null) {}
  async load() {
    return this.tokens;
  }
  async save(t: TokenSet) {
    this.tokens = t;
  }
}

// ---------- criteria (the JSON body of ExecuteCriteria) ----------

/** Operator numbers from the "Query Data" page (Get By Criteria). */
export const Op = {
  Eq: 0,
  EqProperty: 1,
  Between: 2,
  Ge: 3,
  Gt: 5,
  In: 7,
  IsNotNull: 8,
  IsNull: 10,
  Le: 14,
  Like: 16,
  Lt: 17,
  Or: 19,
  And: 20,
  Not: 21,
  Select: 22,
  Count: 26,
  Max: 29,
  Min: 30,
  Sum: 31,
  GroupBy: 32,
} as const;

export interface Condition {
  Operator: number;
  PropertyName: string;
  OtherPropertyName: string;
  Values: unknown[];
}

export interface Join {
  /** alias used in property names, e.g. "header" for "header.BookDate" */
  alias: string;
  /** full .NET type, e.g. typeName("Accounting", "Journal") */
  type: string;
  /** foreign key on the owning entity, e.g. "Journal_Id" */
  foreignKey: string;
  /** alias that owns the foreign key when it is not the root entity */
  owner?: string;
  /** left outer join (JoinType 2) instead of the default join (JoinType 1) */
  left?: boolean;
}

export interface CriteriaInput {
  entityType: string;
  joins?: Join[];
  conditions?: Condition[];
  /** property names to return instead of whole objects (Operator 22 = Select) */
  select?: string[];
  orderBy?: { property: string; ascending?: boolean }[];
  /** -1 = no offset */
  firstResult?: number;
  /** -1 = no limit */
  maxResult?: number;
}

/** "Winbooks.TORM.OM.Accounting.GLTrans, Winbooks.TORM.OM" */
export function typeName(namespace: "" | "Accounting" | "Logistics", name: string): string {
  return `Winbooks.TORM.OM.${namespace ? `${namespace}.` : ""}${name}, Winbooks.TORM.OM`;
}

export function cond(operator: number, property: string, ...values: unknown[]): Condition {
  return { Operator: operator, PropertyName: property, OtherPropertyName: "", Values: values };
}

/** Compare two properties (EqProperty and friends): the other property goes in OtherPropertyName, Values stays empty. */
export function condProperty(operator: number, property: string, otherProperty: string): Condition {
  return { Operator: operator, PropertyName: property, OtherPropertyName: otherProperty, Values: [] };
}

/**
 * Wrap conditions in a logical operator (Or, And, Not). The documented Not example puts the inner condition in
 * Values with an empty PropertyName; Or and And are assumed to follow the same shape (unverified).
 */
export function condGroup(operator: number, ...inner: Condition[]): Condition {
  return { Operator: operator, PropertyName: "", OtherPropertyName: "", Values: inner };
}

/** Unset foreign keys come back as the empty GUID in the documented samples, not as null. */
export const EMPTY_GUID = "00000000-0000-0000-0000-000000000000";

export function buildCriteria(c: CriteriaInput): Record<string, unknown> {
  const association: Record<string, unknown> = {};
  for (const j of c.joins ?? []) {
    association[j.alias] = {
      ...(j.owner ? { OwnerAlias: j.owner } : {}),
      AliasName: j.alias,
      Type: j.type,
      JoinType: j.left ? 2 : 1,
      LeftProperty: "Id",
      RightProperty: j.foreignKey,
    };
  }
  return {
    EntityType: c.entityType,
    Alias: "this",
    Association: association,
    Conditions: c.conditions ?? [],
    ProjectionsList: (c.select ?? []).map((p) => ({ PropertyName: p, Operator: Op.Select })),
    Orders: (c.orderBy ?? []).map((o) => ({
      PropertyName: o.property,
      Alias: null,
      Projections: null,
      Ascending: o.ascending !== false,
    })),
    Params: {},
    FirstResult: c.firstResult ?? -1,
    MaxResult: c.maxResult ?? -1,
    ResultState: 0,
  };
}

// ---------- response helpers ----------

/** "/Date(1520982000000+0100)/" -> "2018-03-14" (or a full ISO timestamp when it is not midnight). */
export function parseWinbooksDate(value: string): string | undefined {
  const m = /^\/Date\((-?\d+)([+-]\d{4})?\)\/$/.exec(value);
  if (!m) return undefined;
  const ms = Number(m[1]);
  const offset = m[2];
  const offsetMin = offset ? (offset[0] === "-" ? -1 : 1) * (Number(offset.slice(1, 3)) * 60 + Number(offset.slice(3, 5))) : 0;
  const local = new Date(ms + offsetMin * 60_000).toISOString().slice(0, 19);
  if (local.endsWith("T00:00:00")) return local.slice(0, 10);
  return `${local}${offset ? `${offset.slice(0, 3)}:${offset.slice(3)}` : "Z"}`;
}

/** Recursively convert Microsoft JSON dates to ISO strings. */
export function convertDates<T>(value: T): T {
  if (typeof value === "string") return (parseWinbooksDate(value) ?? value) as T;
  if (Array.isArray(value)) return value.map(convertDates) as T;
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) out[k] = convertDates(v);
    return out as T;
  }
  return value;
}

/**
 * Merge one more chunk into the result: objects are matched on Id or Code (the chunking example writes "ID"),
 * nested lists are appended.
 */
export function mergeChunk(into: unknown[], chunk: unknown[]): void {
  const key = (o: any) => (o && typeof o === "object" && !Array.isArray(o) ? (o.Id ?? o.ID ?? o.Code) : undefined);
  for (const item of chunk) {
    const k = key(item);
    const existing = k === undefined ? undefined : into.find((x) => key(x) === k);
    if (!existing) into.push(item);
    else mergeObject(existing as Record<string, unknown>, item as Record<string, unknown>);
  }
}

function mergeObject(target: Record<string, unknown>, more: Record<string, unknown>): void {
  for (const [k, v] of Object.entries(more)) {
    const cur = target[k];
    if (Array.isArray(cur) && Array.isArray(v)) mergeChunk(cur, v);
    else if (cur && v && typeof cur === "object" && typeof v === "object" && !Array.isArray(cur) && !Array.isArray(v)) {
      mergeObject(cur as Record<string, unknown>, v as Record<string, unknown>);
    } else if (v !== null && v !== undefined) target[k] = v;
  }
}

// ---------- client ----------

export interface ClientOptions {
  /** REST API host, e.g. https://rapi.winbooksonweb.be (no trailing slash needed) */
  host: string;
  email: string;
  exchangeToken: string;
  /** default folder code */
  folder?: string;
  store: TokenStore;
  fetch?: typeof fetch;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  /** max retries on 5xx / network errors for read requests */
  maxRetries?: number;
  /** safety cap on ContinuePath round trips for one request */
  maxChunks?: number;
}

export interface RequestOptions {
  folder?: string;
  maxLevel?: number;
  body?: unknown;
  /** reads are retried on 5xx and network errors; writes never are */
  write?: boolean;
}

export class WinbooksClient {
  private readonly f: typeof fetch;
  private readonly host: string;
  private readonly now: () => number;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly maxRetries: number;
  private readonly maxChunks: number;
  private tokens: TokenSet | null = null;
  private renewing?: Promise<string>;

  constructor(private readonly opts: ClientOptions) {
    this.f = opts.fetch ?? fetch;
    this.host = (opts.host || "").replace(/\/+$/, "");
    this.now = opts.now ?? Date.now;
    this.sleep = opts.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
    this.maxRetries = opts.maxRetries ?? 3;
    this.maxChunks = opts.maxChunks ?? 200;
  }

  get hostUrl(): string {
    return this.host;
  }

  folder(override?: string): string {
    const f = override || this.opts.folder;
    if (!f) throw new WinbooksError("No folder code. Set WINBOOKS_FOLDER or pass the `folder` argument.");
    return f;
  }

  // ----- tokens -----

  private requireConfig() {
    const missing = [
      !this.host && "WINBOOKS_API_HOST",
      !this.opts.email && "WINBOOKS_EMAIL",
      !this.opts.exchangeToken && "WINBOOKS_EXCHANGE_TOKEN",
    ].filter(Boolean);
    if (missing.length) {
      throw new WinbooksError(
        `${missing.join(", ")} must be set. The host and the exchange token are in the e-mail WinBooks sends when a licence admin grants access (see README).`,
      );
    }
  }

  private async grant(grantType: "exchange_token" | "refresh_token", code: string): Promise<TokenSet> {
    let res: Response;
    try {
      res = await this.f(`${this.host}/OAuth20/Token`, {
        method: "POST",
        headers: {
          Authorization: `Basic ${Buffer.from(this.opts.email).toString("base64")}`,
          Accept: "application/json",
          "Content-Type": "application/x-www-form-urlencoded",
        },
        body: new URLSearchParams({ grant_type: grantType, code }).toString(),
      });
    } catch (e) {
      throw new WinbooksError(`Network error calling ${this.host}/OAuth20/Token: ${e instanceof Error ? e.message : e}`);
    }
    const text = await res.text();
    if (!res.ok) {
      throw new WinbooksError(`WinBooks token request (${grantType}) failed (${res.status}): ${text.slice(0, 500)}`, res.status, text);
    }
    let data: { access_token?: string; refresh_token?: string; expires_in?: string | number };
    try {
      data = JSON.parse(text);
    } catch {
      throw new WinbooksError(`WinBooks token request (${grantType}) returned no JSON: ${text.slice(0, 200)}`, res.status, text);
    }
    if (!data.access_token) {
      throw new WinbooksError(`WinBooks token request (${grantType}) returned no access_token: ${text.slice(0, 200)}`, res.status, text);
    }
    const seconds = Number(data.expires_in) > 0 ? Number(data.expires_in) : 900;
    const tokens: TokenSet = {
      access_token: data.access_token,
      refresh_token: data.refresh_token || (grantType === "refresh_token" ? code : ""),
      // renew one minute early
      expires_at: this.now() + Math.max(30, seconds - 60) * 1000,
    };
    this.tokens = tokens;
    await this.opts.store.save(tokens);
    return tokens;
  }

  /** Returns a valid access token. Renews with the refresh token, or logs in again with the exchange token. */
  async accessToken(force = false): Promise<string> {
    if (!force && this.tokens?.access_token && this.now() < this.tokens.expires_at) return this.tokens.access_token;
    if (!this.renewing) {
      this.renewing = this.renew(force).finally(() => {
        this.renewing = undefined;
      });
    }
    return this.renewing;
  }

  private async renew(force: boolean): Promise<string> {
    this.requireConfig();
    const store = this.opts.store;
    if (!store.withLock) return this.renewWith(force, this.tokens ?? (await store.load()));
    // Locked store: another instance may have renewed meanwhile, so read the stored tokens inside the lock and use
    // them when they are valid (and, for a forced renewal, newer than the access token that was just rejected).
    const rejected = force ? this.tokens?.access_token : undefined;
    return store.withLock(async () => {
      const stored = await store.load();
      if (stored?.access_token && this.now() < stored.expires_at && (!force || stored.access_token !== rejected)) {
        this.tokens = stored;
        return stored.access_token;
      }
      return this.renewWith(true, stored ?? this.tokens);
    });
  }

  private async renewWith(force: boolean, current: TokenSet | null): Promise<string> {
    if (!force && current?.access_token && this.now() < current.expires_at) {
      this.tokens = current;
      return current.access_token;
    }
    if (current?.refresh_token) {
      try {
        return (await this.grant("refresh_token", current.refresh_token)).access_token;
      } catch (e) {
        // A rejected refresh token means the session is gone: log in again with the exchange token.
        const status = e instanceof WinbooksError ? e.status : undefined;
        if (status !== 400 && status !== 401 && status !== 403) throw e;
      }
    }
    return (await this.grant("exchange_token", this.opts.exchangeToken)).access_token;
  }

  // ----- requests -----

  private url(pathname: string, o: RequestOptions): string {
    const q = o.maxLevel ? `?maxLevel=${o.maxLevel}` : "";
    return `${this.host}/app/${pathname}/Folder/${encodeURIComponent(this.folder(o.folder))}${q}`;
  }

  /**
   * One API request with token handling, retries for reads and ContinuePath chunking.
   * `pathname` is the part between /app/ and /Folder/, `suffix` what follows the folder code.
   */
  async request<T = any>(method: string, pathname: string, o: RequestOptions = {}, suffix = ""): Promise<T> {
    const base = this.url(pathname, o);
    const url = suffix ? base.replace(/(\?|$)/, `/${suffix}$1`) : base;
    const label = `${method} ${url.slice(this.host.length)}`;
    let result: unknown;
    let continuePath: string | undefined;
    for (let chunk = 0; ; chunk++) {
      if (chunk >= this.maxChunks) {
        throw new WinbooksError(`${label}: more than ${this.maxChunks} chunks. Narrow the question (filters, lower limit).`);
      }
      const { data, next } = await this.send(method, url, label, o, continuePath);
      if (chunk === 0) result = data;
      else if (Array.isArray(result) && Array.isArray(data)) mergeChunk(result, data);
      else if (result && data && typeof result === "object" && typeof data === "object") {
        mergeChunk([result], [data]);
      }
      if (!next) return convertDates(result) as T;
      continuePath = next;
    }
  }

  private async send(method: string, url: string, label: string, o: RequestOptions, continuePath?: string) {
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
            ...(o.body !== undefined ? { "Content-Type": "application/json" } : {}),
            ...(continuePath ? { ContinuePath: continuePath } : {}),
          },
          ...(o.body !== undefined ? { body: JSON.stringify(o.body) } : {}),
        });
      } catch (e) {
        if (!o.write && attempt < this.maxRetries) {
          await this.sleep(1000 * 2 ** attempt);
          continue;
        }
        throw new WinbooksError(`Network error on ${label}: ${e instanceof Error ? e.message : e}`);
      }
      if (res.status === 401 && !renewedAfter401) {
        renewedAfter401 = true;
        token = await this.accessToken(true);
        continue;
      }
      if (res.status >= 500 && !o.write && attempt < this.maxRetries) {
        await this.sleep(1000 * 2 ** attempt);
        continue;
      }
      const text = await res.text();
      if (!res.ok) {
        throw new WinbooksError(`WinBooks ${label} failed (${res.status}): ${text.slice(0, 1000) || res.statusText}`, res.status, text);
      }
      let data: unknown = null;
      if (text.trim()) {
        try {
          data = JSON.parse(text);
        } catch {
          throw new WinbooksError(`WinBooks ${label} returned no JSON (${res.status}): ${text.slice(0, 300)}`, res.status, text);
        }
      }
      return { data, next: res.headers.get("ContinuePath") || undefined };
    }
  }

  /** GET one object by its code or its Id (GUID). `om` is the singular object name, e.g. "Customer". */
  getOne<T = any>(om: string, codeOrId: string, o: RequestOptions = {}): Promise<T> {
    return this.request<T>("GET", `${om}/${encodeURIComponent(codeOrId)}`, o);
  }

  /** POST ExecuteCriteria on the plural of `om`. Returns objects, or rows when the criteria selects properties. */
  async query<T = any>(om: string, criteria: CriteriaInput | Record<string, unknown>, o: RequestOptions = {}): Promise<T[]> {
    const body = "entityType" in criteria ? buildCriteria(criteria as CriteriaInput) : criteria;
    const data = await this.request<T[] | null>("POST", `${om}s`, { ...o, body }, "ExecuteCriteria");
    if (data === null || data === undefined) return [];
    if (!Array.isArray(data)) throw new WinbooksError(`WinBooks ${om}s/ExecuteCriteria returned an unexpected shape.`, 200, data);
    return data;
  }
}

export function clientFromEnv(overrides: Partial<ClientOptions> = {}): WinbooksClient {
  return new WinbooksClient({
    host: process.env.WINBOOKS_API_HOST || "",
    email: process.env.WINBOOKS_EMAIL || "",
    exchangeToken: process.env.WINBOOKS_EXCHANGE_TOKEN || "",
    folder: process.env.WINBOOKS_FOLDER || undefined,
    store: new FileTokenStore(defaultTokenDir(), process.env.WINBOOKS_REFRESH_TOKEN || undefined),
    ...overrides,
  });
}

export function writeAllowed(): boolean {
  return ["1", "true", "yes"].includes((process.env.WINBOOKS_ALLOW_WRITE || "").toLowerCase());
}
