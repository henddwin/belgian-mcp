// Adapter for mcp.vandam.ai: one stateless function hosts every server in this repo.
// Matches hosted/src/contract.ts structurally; nothing is imported from there.
// Teamleader rotates the refresh token on every refresh, so VANDAM client links get a durable, locked
// token store from the host (Upstash Redis). Callers on the public route send a ready access token instead.
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { MemoryTokenStore, TeamleaderClient, TeamleaderError, type TokenSet, type TokenStore } from "./client.js";
import { createServer } from "./tools.js";

type Env = Record<string, string | undefined>;

interface HostedTokenStore {
  read(): Promise<unknown | null>;
  write(value: unknown): Promise<void>;
  withLock<T>(fn: () => Promise<T>): Promise<T>;
}

interface HostedSpec {
  slug: string;
  kind: "public" | "account";
  hostable: boolean;
  notHostableReason?: string;
  credentialVars: string[];
  hostVars?: string[];
  requiredAnyOf?: string[][];
  oauth?: {
    authorizeUrl(env: Env, state: string, redirectUri: string): string;
    exchangeCode(env: Env, code: string, redirectUri: string): Promise<unknown>;
  };
}

interface HostedOptions {
  allowWrite: false;
  tokenStore?: HostedTokenStore;
}

function isTokenSet(v: unknown): v is TokenSet {
  const t = v as Partial<TokenSet> | null;
  return !!t && typeof t.refresh_token === "string" && typeof t.access_token === "string" && typeof t.expires_at === "number";
}

/** The host's durable store in the package's own TokenStore shape; seeds from a refresh token only when empty. */
class HostedStoreAdapter implements TokenStore {
  constructor(
    private readonly store: HostedTokenStore,
    private readonly seedRefreshToken?: string,
  ) {}
  async load(): Promise<TokenSet | null> {
    const v = await this.store.read();
    if (isTokenSet(v) && v.refresh_token) return v;
    if (v == null && this.seedRefreshToken) return { access_token: "", refresh_token: this.seedRefreshToken, expires_at: 0 };
    return null;
  }
  save(tokens: TokenSet): Promise<void> {
    return this.store.write(tokens);
  }
  withLock<T>(fn: () => Promise<T>): Promise<T> {
    return this.store.withLock(fn);
  }
}

/** Holds one caller-supplied access token. No refresh: a rejected token is a clear error, not a retry. */
class AccessTokenStore implements TokenStore {
  constructor(private readonly token: string) {}
  async load(): Promise<TokenSet> {
    return { access_token: this.token, refresh_token: "", expires_at: Number.MAX_SAFE_INTEGER };
  }
  async save(): Promise<void> {}
  withLock<T>(): Promise<T> {
    return Promise.reject(
      new TeamleaderError("Teamleader rejected the access token (expired or revoked). Send a fresh X-Teamleader-Access-Token header."),
    );
  }
}

function oauthClient(env: Env, store: TokenStore, redirectUri?: string): TeamleaderClient {
  return new TeamleaderClient({
    clientId: env.TEAMLEADER_CLIENT_ID || "",
    clientSecret: env.TEAMLEADER_CLIENT_SECRET || "",
    redirectUri: redirectUri ?? env.TEAMLEADER_REDIRECT_URI ?? undefined,
    store,
  });
}

export const HOSTED: HostedSpec = {
  slug: "teamleader",
  kind: "account",
  hostable: true,
  credentialVars: ["TEAMLEADER_ACCESS_TOKEN", "TEAMLEADER_REFRESH_TOKEN"],
  // VANDAM's registered Teamleader integration, used for the connect flow and token refreshes
  hostVars: ["TEAMLEADER_CLIENT_ID", "TEAMLEADER_CLIENT_SECRET", "TEAMLEADER_REDIRECT_URI"],
  requiredAnyOf: [["TEAMLEADER_ACCESS_TOKEN"]],
  oauth: {
    authorizeUrl(env, state, redirectUri) {
      return oauthClient(env, new MemoryTokenStore(), redirectUri).authorizeUrl(state, redirectUri);
    },
    async exchangeCode(env, code, redirectUri) {
      return oauthClient(env, new MemoryTokenStore(), redirectUri).exchangeCode(code, redirectUri);
    },
  },
};

/** A fresh server and client from env only. Writes are always off; TEAMLEADER_ALLOW_WRITE is ignored. */
export function createHostedServer(env: Env, opts: HostedOptions): McpServer {
  let store: TokenStore;
  if (opts.tokenStore) {
    store = new HostedStoreAdapter(opts.tokenStore, env.TEAMLEADER_REFRESH_TOKEN || undefined);
  } else if (env.TEAMLEADER_ACCESS_TOKEN) {
    // a refresh token without a durable store would be spent once and lost, so it is not used here
    store = new AccessTokenStore(env.TEAMLEADER_ACCESS_TOKEN);
  } else {
    throw new Error("teamleader needs an access token (header X-Teamleader-Access-Token) or a connected VANDAM client link.");
  }
  const client = oauthClient(env, store);
  return createServer(client, { allowWrite: false });
}
