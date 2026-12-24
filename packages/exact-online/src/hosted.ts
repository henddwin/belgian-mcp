// Hosting adapter for mcp.vandam.ai (one stateless function serving every server in this repo).
// Matches hosted/src/contract.ts structurally; nothing here reads process.env or the disk.
// Two ways to run:
//   - a caller sends a ready access token (header X-Exact-Online-Access-Token): used as is, never refreshed;
//   - a VANDAM client link: the host passes a locked token store (Upstash), refreshes rotate the refresh token there.
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import {
  DEFAULT_BASE_URL,
  ExactOnlineClient,
  ExactOnlineError,
  NotAuthenticatedError,
  type TokenSet,
  type TokenStore,
} from "./client.js";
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

/** Only Exact's own country hosts: the base URL may come from a caller header and receives the bearer token. */
function baseUrl(env: Env): string {
  const url = (env.EXACT_ONLINE_BASE_URL || DEFAULT_BASE_URL).replace(/\/+$/, "");
  if (!/^https:\/\/start\.exactonline\.[a-z]{2,3}(\.[a-z]{2})?$/.test(url)) {
    throw new ExactOnlineError(`EXACT_ONLINE_BASE_URL must be an Exact Online host such as ${DEFAULT_BASE_URL}, got ${url}`);
  }
  return url;
}

function division(env: Env): number | undefined {
  const d = Number(env.EXACT_ONLINE_DIVISION);
  return Number.isInteger(d) && d > 0 ? d : undefined;
}

/** Holds only the caller's access token. A refresh is impossible here, so it fails with a clear message. */
class AccessTokenStore implements TokenStore {
  constructor(private readonly token: string) {}
  async load(): Promise<TokenSet> {
    return { access_token: this.token, refresh_token: "", expires_at: Number.MAX_SAFE_INTEGER };
  }
  async save(): Promise<void> {
    throw new ExactOnlineError("Hosted access-token mode cannot store tokens.");
  }
  async withLock<T>(): Promise<T> {
    throw new NotAuthenticatedError(
      "Exact Online rejected the access token sent in X-Exact-Online-Access-Token; send a fresh one (they live 10 minutes)",
    );
  }
}

function isTokenSet(v: unknown): v is TokenSet {
  const t = v as Partial<TokenSet> | null;
  return !!t && typeof t === "object" && typeof t.refresh_token === "string" && t.refresh_token.length > 0;
}

/** The host's durable, locked store as the package's TokenStore; seeds from EXACT_ONLINE_REFRESH_TOKEN only when empty. */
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

/** Client for the OAuth connect flow only: a throwaway in-call store, the host saves the returned token set. */
function oauthClient(env: Env, redirectUri: string): ExactOnlineClient {
  let saved: TokenSet | null = null;
  const store: TokenStore = {
    load: async () => saved,
    save: async (t) => {
      saved = t;
    },
    withLock: (fn) => fn(),
  };
  return new ExactOnlineClient({
    clientId: env.EXACT_ONLINE_CLIENT_ID || "",
    clientSecret: env.EXACT_ONLINE_CLIENT_SECRET || "",
    redirectUri,
    baseUrl: baseUrl(env),
    store,
  });
}

export const HOSTED: HostedSpec = {
  slug: "exact-online",
  kind: "account",
  hostable: true,
  credentialVars: [
    "EXACT_ONLINE_ACCESS_TOKEN",
    "EXACT_ONLINE_REFRESH_TOKEN",
    "EXACT_ONLINE_BASE_URL",
    "EXACT_ONLINE_DIVISION",
  ],
  hostVars: ["EXACT_ONLINE_CLIENT_ID", "EXACT_ONLINE_CLIENT_SECRET", "EXACT_ONLINE_REDIRECT_URI"],
  requiredAnyOf: [["EXACT_ONLINE_ACCESS_TOKEN"]],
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
    store = adaptStore(opts.tokenStore, env.EXACT_ONLINE_REFRESH_TOKEN || undefined);
  } else if (env.EXACT_ONLINE_ACCESS_TOKEN) {
    store = new AccessTokenStore(env.EXACT_ONLINE_ACCESS_TOKEN);
  } else {
    // A refresh token without a durable store would rotate once and then be lost, so it is not accepted here.
    throw new ExactOnlineError(
      "Exact Online on mcp.vandam.ai needs an access token (header X-Exact-Online-Access-Token) or a VANDAM client link.",
    );
  }
  const client = new ExactOnlineClient({
    clientId: env.EXACT_ONLINE_CLIENT_ID || "",
    clientSecret: env.EXACT_ONLINE_CLIENT_SECRET || "",
    redirectUri: env.EXACT_ONLINE_REDIRECT_URI || undefined,
    baseUrl: baseUrl(env),
    division: division(env),
    store,
  });
  // hosted routes are always read-only, whatever EXACT_ONLINE_ALLOW_WRITE says
  return createServer(client, { allowWrite: false });
}
