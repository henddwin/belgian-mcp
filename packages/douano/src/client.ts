// Douano Public API client: OAuth2 (authorization code + refresh token) and JSON requests.
//
// Every Douano customer has its own subdomain (https://<company>.douano.com), so DOUANO_BASE_URL is required.
// Tokens are kept in a small JSON file (TOKEN_DIR/tokens.json) so a one-time browser login survives restarts.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export const API_PREFIX = "/api/public/v1/";

export interface DouanoConfig {
  baseUrl: string;
  clientId: string;
  clientSecret: string;
  tokenDir: string;
  scope: string;
  allowWrite: boolean;
}

export interface Tokens {
  access_token: string;
  refresh_token: string;
  /** epoch ms after which the access token is treated as expired */
  expires_at: number;
}

export type Query = Record<string, string | number | boolean | undefined>;
export type FetchFn = typeof fetch;

export function defaultTokenDir(): string {
  return path.join(os.homedir(), ".config", "belgian-mcp", "douano");
}

/** Reads configuration from environment variables. Throws a readable error when a required one is missing. */
export function configFromEnv(env: NodeJS.ProcessEnv = process.env): DouanoConfig {
  const missing = ["DOUANO_BASE_URL", "DOUANO_CLIENT_ID", "DOUANO_CLIENT_SECRET"].filter((k) => !env[k]);
  if (missing.length) {
    throw new Error(
      `Missing environment variable(s): ${missing.join(", ")}. ` +
        "DOUANO_BASE_URL is your company's own Douano address, e.g. https://yourcompany.douano.com. See .env.example."
    );
  }
  return {
    baseUrl: normalizeBaseUrl(env.DOUANO_BASE_URL!),
    clientId: env.DOUANO_CLIENT_ID!,
    clientSecret: env.DOUANO_CLIENT_SECRET!,
    tokenDir: env.TOKEN_DIR || defaultTokenDir(),
    scope: env.DOUANO_SCOPE || "read write",
    allowWrite: env.DOUANO_ALLOW_WRITE === "1",
  };
}

export function normalizeBaseUrl(raw: string): string {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    throw new Error(`DOUANO_BASE_URL is not a valid URL: ${raw}`);
  }
  if (u.protocol !== "https:" && u.hostname !== "localhost" && u.hostname !== "127.0.0.1") {
    throw new Error("DOUANO_BASE_URL must use https://");
  }
  return `${u.protocol}//${u.host}`;
}

/** Where the client keeps its token set. load/save may be sync (file) or async (hosted token database). */
export interface TokenStore {
  load(): Tokens | null | Promise<Tokens | null>;
  save(t: Tokens): void | Promise<void>;
  /** Optional cross-process lock so a rotating refresh token is used and saved by one caller at a time. */
  withLock?<T>(fn: () => Promise<T>): Promise<T>;
}

/** Keeps one token set in memory only (hosted routes: nothing touches the disk). */
export class MemoryTokenStore implements TokenStore {
  constructor(private tokens: Tokens | null = null) {}
  load(): Tokens | null {
    return this.tokens;
  }
  save(t: Tokens): void {
    this.tokens = t;
  }
}

export class FileTokenStore implements TokenStore {
  private cached: Tokens | null | undefined;
  constructor(private readonly dir: string) {}

  get file(): string {
    return path.join(this.dir, "tokens.json");
  }

  load(): Tokens | null {
    if (this.cached !== undefined) return this.cached;
    try {
      this.cached = JSON.parse(fs.readFileSync(this.file, "utf8")) as Tokens;
    } catch {
      this.cached = null;
    }
    return this.cached;
  }

  save(t: Tokens): void {
    this.cached = t;
    fs.mkdirSync(this.dir, { recursive: true, mode: 0o700 });
    fs.writeFileSync(this.file, JSON.stringify(t, null, 2), { mode: 0o600 });
  }
}

export class DouanoClient {
  readonly store: TokenStore;
  private refreshing: Promise<void> | null = null;

  constructor(
    readonly config: DouanoConfig,
    private readonly fetchFn: FetchFn = fetch,
    store?: TokenStore
  ) {
    this.store = store ?? new FileTokenStore(config.tokenDir);
  }

  /** The file token store (stdio and self-hosted HTTP). Throws when this client uses another store. */
  get fileStore(): FileTokenStore {
    if (!(this.store instanceof FileTokenStore)) throw new Error("This Douano client does not use a token file.");
    return this.store;
  }

  hasTokens(): boolean {
    return this.fileStore.load() !== null;
  }

  /** The URL a person opens once to grant this server access to their Douano company. */
  authorizationUrl(redirectUri: string, state: string): string {
    const params = new URLSearchParams({
      response_type: "code",
      client_id: this.config.clientId,
      redirect_uri: redirectUri,
      scope: this.config.scope,
      state,
    });
    return `${this.config.baseUrl}/authorize?${params}`;
  }

  async exchangeCode(code: string, redirectUri: string): Promise<Tokens> {
    return this.tokenRequest({ grant_type: "authorization_code", code, redirect_uri: redirectUri });
  }

  private async tokenRequest(body: Record<string, string>): Promise<Tokens> {
    const res = await this.fetchFn(`${this.config.baseUrl}/oauth/token`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ client_id: this.config.clientId, client_secret: this.config.clientSecret, ...body }),
    });
    if (!res.ok) {
      throw new Error(`Douano token request failed (${res.status}): ${(await res.text()).slice(0, 500)}`);
    }
    const data = (await res.json()) as { access_token: string; refresh_token?: string; expires_in?: number };
    const previous = await this.store.load();
    const tokens: Tokens = {
      access_token: data.access_token,
      // keep the old refresh token if the server does not rotate it
      refresh_token: data.refresh_token ?? previous?.refresh_token ?? "",
      expires_at: Date.now() + Math.max((data.expires_in ?? 3600) - 300, 60) * 1000,
    };
    await this.store.save(tokens);
    return tokens;
  }

  /** Refreshes under the store's lock (when it has one); re-reads first so a token another caller just rotated is reused. */
  private async refresh(): Promise<void> {
    const run = async () => {
      const t = await this.store.load();
      if (t && Date.now() < t.expires_at) return;
      if (!t?.refresh_token) throw new Error("Douano access token expired and no refresh token is stored. Run the auth flow again.");
      await this.tokenRequest({ grant_type: "refresh_token", refresh_token: t.refresh_token });
    };
    await (this.store.withLock ? this.store.withLock(run) : run());
  }

  private async accessToken(): Promise<string> {
    const t = await this.store.load();
    if (!t) {
      throw new Error(
        "Not connected to Douano yet. Run `npx @belgian-mcp/douano auth` once (stdio), or open /auth/<MCP_ACCESS_KEY> on the HTTP server."
      );
    }
    if (Date.now() >= t.expires_at) {
      if (!t.refresh_token) throw new Error("Douano access token expired and no refresh token is stored. Run the auth flow again.");
      this.refreshing ??= this.refresh().finally(() => {
        this.refreshing = null;
      });
      await this.refreshing;
    }
    return (await this.store.load())!.access_token;
  }

  async request(method: "GET" | "POST", apiPath: string, query?: Query, body?: unknown): Promise<unknown> {
    if (!apiPath.startsWith(API_PREFIX)) {
      throw new Error(`Path must start with ${API_PREFIX} (got ${apiPath})`);
    }
    if (apiPath.includes("..")) throw new Error("Path must not contain '..'");
    const token = await this.accessToken();
    const url = new URL(apiPath, this.config.baseUrl);
    for (const [k, v] of Object.entries(query ?? {})) {
      if (v !== undefined && v !== "") url.searchParams.set(k, String(v));
    }
    const res = await this.fetchFn(url, {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: "application/json",
        ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    if (!res.ok) {
      throw new Error(`Douano API ${method} ${apiPath} failed (${res.status}): ${text.slice(0, 2000)}`);
    }
    try {
      return JSON.parse(text);
    } catch {
      return text;
    }
  }

  get(apiPath: string, query?: Query): Promise<unknown> {
    return this.request("GET", apiPath, query);
  }

  post(apiPath: string, body: unknown): Promise<unknown> {
    return this.request("POST", apiPath, undefined, body);
  }

  /** GET one entity and unwrap `{ result: … }`. Updates need its entity_version. */
  async getEntity(apiPath: string): Promise<Record<string, any>> {
    const res = (await this.get(apiPath)) as any;
    const entity = res?.result ?? res;
    if (entity?.entity_version === undefined) {
      throw new Error(`Could not read entity_version from ${apiPath}`);
    }
    return entity;
  }
}
