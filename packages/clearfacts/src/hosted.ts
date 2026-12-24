// Hosting adapter for mcp.vandam.ai (one stateless function for every server in this repo).
// Matches hosted/src/contract.ts structurally; nothing here reads process.env, touches the disk or keeps module state.
//   - Caller with their own account: header X-Clearfacts-Access-Token (a personal access token or an OIDC access token).
//     No refresh happens: an OIDC access token simply stops working after its hour.
//   - VANDAM client link: the host's registered OpenID Connect app (CLEARFACTS_CLIENT_ID/SECRET/REDIRECT_URI) plus a
//     durable locked token store, so every rotated refresh token is saved under the lock before it is used again.
// Hosted routes are always read-only: write tools are never registered and uploads from local paths are off.
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { ClearfactsClient, MemoryTokenStore, READ_SCOPES, type TokenSet, type TokenStore } from "./client.js";
import { createServer } from "./tools.js";

type Env = Record<string, string | undefined>;

interface HostedTokenStore {
  read(): Promise<unknown | null>;
  write(value: unknown): Promise<void>;
  withLock<T>(fn: () => Promise<T>): Promise<T>;
}

interface HostedOptions {
  allowWrite: false;
  tokenStore?: HostedTokenStore;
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

function isTokenSet(v: unknown): v is TokenSet {
  const t = v as Partial<TokenSet> | null;
  return !!t && typeof t.refresh_token === "string" && t.refresh_token.length > 0 && typeof t.access_token === "string";
}

/** The host's store, seen through the package's own TokenStore interface. */
function adaptStore(store: HostedTokenStore, seedRefreshToken?: string): TokenStore {
  return {
    async load() {
      const v = await store.read();
      if (isTokenSet(v)) return { ...v, expires_at: Number(v.expires_at) || 0 };
      // seed only when the store holds nothing yet; an expired access token forces an immediate refresh
      if (seedRefreshToken) return { access_token: "", refresh_token: seedRefreshToken, expires_at: 0 };
      return null;
    },
    save: (t) => store.write(t),
    withLock: (fn) => store.withLock(fn),
  };
}

function oidcClient(env: Env, store: TokenStore): ClearfactsClient {
  return new ClearfactsClient({
    clientId: env.CLEARFACTS_CLIENT_ID || "",
    clientSecret: env.CLEARFACTS_CLIENT_SECRET || "",
    redirectUri: env.CLEARFACTS_REDIRECT_URI || undefined,
    // hosted routes are read-only, so only the read scopes (plus offline_access) are requested
    scopes: READ_SCOPES.join(" "),
    loginBase: env.CLEARFACTS_LOGIN_URL || undefined,
    store,
  });
}

export const HOSTED: HostedSpec = {
  slug: "clearfacts",
  kind: "account",
  hostable: true,
  credentialVars: ["CLEARFACTS_ACCESS_TOKEN", "CLEARFACTS_REFRESH_TOKEN", "CLEARFACTS_LOGIN_URL"],
  hostVars: ["CLEARFACTS_CLIENT_ID", "CLEARFACTS_CLIENT_SECRET", "CLEARFACTS_REDIRECT_URI"],
  requiredAnyOf: [["CLEARFACTS_ACCESS_TOKEN"]],
  oauth: {
    authorizeUrl(env, state, redirectUri) {
      return oidcClient(env, new MemoryTokenStore(null)).authorizeUrl(state, redirectUri);
    },
    async exchangeCode(env, code, redirectUri) {
      // returns the package's TokenSet; the host saves it with tokenStore.write
      return oidcClient(env, new MemoryTokenStore(null)).exchangeCode(code, redirectUri);
    },
  },
};

export function createHostedServer(env: Env, opts: HostedOptions): McpServer {
  let client: ClearfactsClient;
  if (env.CLEARFACTS_ACCESS_TOKEN) {
    // a ready token from the caller: used as is, never refreshed, nothing stored
    client = new ClearfactsClient({
      accessToken: env.CLEARFACTS_ACCESS_TOKEN,
      loginBase: env.CLEARFACTS_LOGIN_URL || undefined,
      store: new MemoryTokenStore(null),
    });
  } else if (opts.tokenStore) {
    client = oidcClient(env, adaptStore(opts.tokenStore, env.CLEARFACTS_REFRESH_TOKEN || undefined));
  } else {
    throw new Error(
      "ClearFacts needs a token: send X-Clearfacts-Access-Token (a personal access token from ClearFacts > profile > Integrations), " +
        "or connect the account through a VANDAM client link.",
    );
  }
  // writes are always off on hosted routes, whatever CLEARFACTS_ALLOW_WRITE says
  return createServer(client, { allowWrite: false, allowLocalFiles: false });
}
