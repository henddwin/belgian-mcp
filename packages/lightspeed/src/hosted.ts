// Hosting adapter for mcp.vandam.ai (one stateless function serving every server in this repo).
// Matches hosted/src/contract.ts structurally; nothing here reads process.env or the disk.
// Two ways to run:
//   - a caller sends a ready access token (header X-Lightspeed-Access-Token): used as is, never refreshed;
//   - a VANDAM client link: the host passes a locked token store (Upstash Redis). Lightspeed refresh tokens are
//     single use, so every refresh writes the rotated token set there under the store's lock.
// Lightspeed issues one API client per business, so the client id and secret belong to the merchant and come from
// the client configuration, not from the host.
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import {
  DEFAULT_SCOPES,
  LightspeedClient,
  LightspeedError,
  NotAuthenticatedError,
  environmentFromEnv,
  type TokenSet,
  type TokenStore,
} from "./client.js";
import { createServer } from "./tools.js";

export type Env = Record<string, string | undefined>;

export interface HostedTokenStore {
  read(): Promise<unknown | null>;
  write(value: unknown): Promise<void>;
  withLock<T>(fn: () => Promise<T>): Promise<T>;
}

export interface HostedOptions {
  allowWrite: false;
  tokenStore?: HostedTokenStore;
}

export interface HostedSpec {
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

/** Holds only the caller's access token. A refresh is impossible here, so it fails with a clear message. */
class AccessTokenStore implements TokenStore {
  constructor(private readonly token: string) {}
  async load(): Promise<TokenSet> {
    return { access_token: this.token, refresh_token: "", expires_at: Number.MAX_SAFE_INTEGER };
  }
  async save(): Promise<void> {
    throw new LightspeedError("Hosted access-token mode cannot store tokens.");
  }
  async withLock<T>(): Promise<T> {
    throw new NotAuthenticatedError(
      "Lightspeed rejected the access token sent in X-Lightspeed-Access-Token; send a fresh one (they live 25 minutes)",
    );
  }
}

function isTokenSet(v: unknown): v is TokenSet {
  const t = v as Partial<TokenSet> | null;
  return !!t && typeof t === "object" && typeof t.refresh_token === "string" && t.refresh_token.length > 0;
}

/** The host's durable, locked store as the package's TokenStore; seeds from LIGHTSPEED_REFRESH_TOKEN only when empty. */
function adaptStore(store: HostedTokenStore, seedRefreshToken?: string): TokenStore {
  return {
    async load() {
      const v = await store.read();
      if (isTokenSet(v)) return v;
      // an expired access token forces an immediate refresh with the seeded refresh token
      return seedRefreshToken ? { access_token: "", refresh_token: seedRefreshToken, expires_at: 0 } : null;
    },
    save: (t) => store.write(t),
    withLock: (fn) => store.withLock(fn),
  };
}

function buildClient(env: Env, store: TokenStore, redirectUri?: string): LightspeedClient {
  return new LightspeedClient({
    clientId: env.LIGHTSPEED_CLIENT_ID || "",
    clientSecret: env.LIGHTSPEED_CLIENT_SECRET || "",
    redirectUri: redirectUri ?? (env.LIGHTSPEED_REDIRECT_URI || undefined),
    scopes: env.LIGHTSPEED_SCOPES || DEFAULT_SCOPES,
    environment: environmentFromEnv(env),
    defaultBusinessLocationId: env.LIGHTSPEED_BUSINESS_LOCATION_ID || undefined,
    store,
  });
}

/** Client for the OAuth connect flow only: a throwaway in-call store, the host saves the returned token set. */
function oauthClient(env: Env, redirectUri: string): LightspeedClient {
  let saved: TokenSet | null = null;
  const store: TokenStore = {
    load: async () => saved,
    save: async (t) => {
      saved = t;
    },
    withLock: (fn) => fn(),
  };
  return buildClient(env, store, redirectUri);
}

export const HOSTED: HostedSpec = {
  slug: "lightspeed",
  kind: "account",
  hostable: true,
  credentialVars: [
    "LIGHTSPEED_ACCESS_TOKEN",
    "LIGHTSPEED_CLIENT_ID",
    "LIGHTSPEED_CLIENT_SECRET",
    "LIGHTSPEED_REFRESH_TOKEN",
    "LIGHTSPEED_ENV",
    "LIGHTSPEED_SCOPES",
    "LIGHTSPEED_BUSINESS_LOCATION_ID",
  ],
  requiredAnyOf: [["LIGHTSPEED_ACCESS_TOKEN"]],
  oauth: {
    authorizeUrl(env, state, redirectUri) {
      return oauthClient(env, redirectUri).authorizeUrl(state, redirectUri);
    },
    exchangeCode(env, code, redirectUri) {
      return oauthClient(env, redirectUri).exchangeCode(code, redirectUri);
    },
  },
};

export function createHostedServer(env: Env, opts: HostedOptions): McpServer {
  let store: TokenStore;
  if (opts.tokenStore) {
    store = adaptStore(opts.tokenStore, env.LIGHTSPEED_REFRESH_TOKEN || undefined);
  } else if (env.LIGHTSPEED_ACCESS_TOKEN) {
    store = new AccessTokenStore(env.LIGHTSPEED_ACCESS_TOKEN);
  } else {
    // A refresh token without a durable store would rotate once and then be lost, so it is not accepted here.
    throw new LightspeedError(
      "Lightspeed on mcp.vandam.ai needs an access token (header X-Lightspeed-Access-Token) or a VANDAM client link.",
    );
  }
  // hosted routes are always read-only, whatever LIGHTSPEED_ALLOW_WRITE says
  return createServer(buildClient(env, store), { allowWrite: false });
}
