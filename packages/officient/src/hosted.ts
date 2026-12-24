// Hosting adapter for mcp.vandam.ai (one stateless function serving every server in this repo).
// Matches hosted/src/contract.ts structurally; nothing here reads process.env or the disk.
// Two ways to run:
//   - a caller sends a ready access token (header X-Officient-Access-Token): used as is, never refreshed;
//   - a VANDAM client link: the host passes a locked token store (Upstash), refreshes are saved there under its lock.
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { OfficientClient, OfficientError, type TokenSet, type TokenStore } from "./client.js";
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
  return !!t && typeof t === "object" && typeof t.refresh_token === "string" && t.refresh_token.length > 0;
}

/** The host's durable, locked store as the package's TokenStore; seeds from OFFICIENT_REFRESH_TOKEN only when empty. */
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

/** A store that holds nothing; used where the client never reads or saves tokens through it. */
function scratchStore(): TokenStore {
  let saved: TokenSet | null = null;
  return {
    load: async () => saved,
    save: async (t) => {
      saved = t;
    },
    withLock: (fn) => fn(),
  };
}

/** Client for the OAuth connect flow only; the host saves the returned token set itself. */
function oauthClient(env: Env): OfficientClient {
  return new OfficientClient({
    clientId: env.OFFICIENT_CLIENT_ID || "",
    clientSecret: env.OFFICIENT_CLIENT_SECRET || "",
    store: scratchStore(),
  });
}

export const HOSTED: HostedSpec = {
  slug: "officient",
  kind: "account",
  hostable: true,
  credentialVars: ["OFFICIENT_ACCESS_TOKEN", "OFFICIENT_REFRESH_TOKEN"],
  hostVars: ["OFFICIENT_CLIENT_ID", "OFFICIENT_CLIENT_SECRET", "OFFICIENT_REDIRECT_URI"],
  requiredAnyOf: [["OFFICIENT_ACCESS_TOKEN"]],
  oauth: {
    // Officient's authorize link takes only client_id and state; the callback URL is the one set on the client app.
    authorizeUrl(env, state) {
      return oauthClient(env).authorizeUrl(state);
    },
    exchangeCode(env, code) {
      return oauthClient(env).exchangeCode(code);
    },
  },
};

export function createHostedServer(env: Env, opts: HostedOptions): McpServer {
  let client: OfficientClient;
  if (opts.tokenStore) {
    client = new OfficientClient({
      clientId: env.OFFICIENT_CLIENT_ID || "",
      clientSecret: env.OFFICIENT_CLIENT_SECRET || "",
      store: adaptStore(opts.tokenStore, env.OFFICIENT_REFRESH_TOKEN || undefined),
    });
  } else if (env.OFFICIENT_ACCESS_TOKEN) {
    // static token mode: the client never refreshes and reports a clear error on 401
    client = new OfficientClient({ staticToken: env.OFFICIENT_ACCESS_TOKEN, clientId: "", clientSecret: "", store: scratchStore() });
  } else {
    throw new OfficientError(
      "Officient on mcp.vandam.ai needs an access token (header X-Officient-Access-Token) or a VANDAM client link.",
    );
  }
  // hosted routes are always read-only, whatever OFFICIENT_ALLOW_WRITE says
  return createServer(client, { allowWrite: false });
}
