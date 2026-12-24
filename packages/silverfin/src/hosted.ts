// Hosting adapter for mcp.vandam.ai (one stateless function serving every server in this repo).
// Matches hosted/src/contract.ts structurally; nothing here reads process.env or the disk.
// Two ways to run:
//   - a caller sends a ready access token plus the firm id (headers X-Silverfin-Access-Token, X-Silverfin-Firm-Id):
//     used as is, never refreshed;
//   - a VANDAM client link: the host passes a locked token store (Upstash). Silverfin refresh tokens are single use,
//     so every refresh writes the new pair to that store under its lock.
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import {
  AUTH_URL,
  BASE_URL,
  NotAuthenticatedError,
  READ_SCOPES,
  SilverfinClient,
  SilverfinError,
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

/** Only Silverfin hosts: these may come from a caller header and receive the bearer token or the client secret. */
function silverfinHost(value: string | undefined, fallback: string, name: string): string {
  const url = (value || fallback).replace(/\/+$/, "");
  if (!/^https:\/\/[a-z0-9-]+\.getsilverfin\.com$/i.test(url)) {
    throw new SilverfinError(`${name} must be a Silverfin host such as ${fallback}, got ${url}`);
  }
  return url;
}

const firmIdOf = (env: Env) => (env.SILVERFIN_FIRM_ID || "").trim() || undefined;

/** Holds only the caller's access token. A refresh is impossible here, so it fails with a clear message. */
class AccessTokenStore implements TokenStore {
  constructor(
    private readonly token: string,
    private readonly firmId: string,
  ) {}
  async load(): Promise<TokenSet> {
    return { access_token: this.token, refresh_token: "", expires_at: Number.MAX_SAFE_INTEGER, firm_id: this.firmId };
  }
  async save(): Promise<void> {
    throw new SilverfinError("Hosted access-token mode cannot store tokens.");
  }
  async withLock<T>(): Promise<T> {
    throw new NotAuthenticatedError(
      "Silverfin rejected the access token sent in X-Silverfin-Access-Token; send a fresh one (they live 2 hours)",
    );
  }
}

function isTokenSet(v: unknown): v is TokenSet {
  const t = v as Partial<TokenSet> | null;
  return (
    !!t &&
    typeof t === "object" &&
    typeof t.refresh_token === "string" &&
    t.refresh_token.length > 0 &&
    typeof t.firm_id === "string" &&
    t.firm_id.length > 0
  );
}

/** The host's durable, locked store as the package's TokenStore; seeds from SILVERFIN_REFRESH_TOKEN only when empty. */
function adaptStore(store: HostedTokenStore, seed?: { refreshToken: string; firmId: string }): TokenStore {
  return {
    async load() {
      const v = await store.read();
      if (isTokenSet(v)) return v;
      // an expired access token forces an immediate refresh with the seeded refresh token
      return seed ? { access_token: "", refresh_token: seed.refreshToken, expires_at: 0, firm_id: seed.firmId } : null;
    },
    save: (t) => store.write(t),
    withLock: (fn) => store.withLock(fn),
  };
}

/** Client for the OAuth connect flow only: a throwaway in-call store, the host saves the returned token set. */
function oauthClient(env: Env, redirectUri: string): SilverfinClient {
  let saved: TokenSet | null = null;
  const store: TokenStore = {
    load: async () => saved,
    save: async (t) => {
      saved = t;
    },
    withLock: (fn) => fn(),
  };
  return new SilverfinClient({
    clientId: env.SILVERFIN_CLIENT_ID || "",
    clientSecret: env.SILVERFIN_CLIENT_SECRET || "",
    redirectUri,
    store,
    // hosted routes are read-only, so only the read scopes are requested
    scopes: READ_SCOPES.join(" "),
    firmId: firmIdOf(env),
    authUrl: silverfinHost(env.SILVERFIN_AUTH_URL, AUTH_URL, "SILVERFIN_AUTH_URL"),
  });
}

export const HOSTED: HostedSpec = {
  slug: "silverfin",
  kind: "account",
  hostable: true,
  credentialVars: [
    "SILVERFIN_ACCESS_TOKEN",
    "SILVERFIN_FIRM_ID",
    "SILVERFIN_REFRESH_TOKEN",
    "SILVERFIN_LANGUAGE",
    "SILVERFIN_BASE_URL",
    "SILVERFIN_AUTH_URL",
  ],
  hostVars: ["SILVERFIN_CLIENT_ID", "SILVERFIN_CLIENT_SECRET", "SILVERFIN_REDIRECT_URI"],
  requiredAnyOf: [["SILVERFIN_ACCESS_TOKEN", "SILVERFIN_FIRM_ID"]],
  oauth: {
    authorizeUrl(env, state, redirectUri) {
      return oauthClient(env, redirectUri).authorizeUrl(state, redirectUri);
    },
    exchangeCode(env, code, redirectUri) {
      // The token endpoint is firm specific. The host's callback passes only the code, so the firm id comes from
      // the client configuration (SILVERFIN_FIRM_ID), which also pre-selects that firm on the login screen.
      const firmId = firmIdOf(env);
      if (!firmId) {
        return Promise.reject(new SilverfinError("Set SILVERFIN_FIRM_ID in the client configuration before connecting Silverfin."));
      }
      return oauthClient(env, redirectUri).exchangeCode(code, firmId, redirectUri);
    },
  },
};

export function createHostedServer(env: Env, opts: HostedOptions): McpServer {
  const firmId = firmIdOf(env);
  let store: TokenStore;
  if (opts.tokenStore) {
    const refresh = env.SILVERFIN_REFRESH_TOKEN || undefined;
    store = adaptStore(opts.tokenStore, refresh && firmId ? { refreshToken: refresh, firmId } : undefined);
  } else if (env.SILVERFIN_ACCESS_TOKEN && firmId) {
    store = new AccessTokenStore(env.SILVERFIN_ACCESS_TOKEN, firmId);
  } else {
    // A refresh token without a durable store would rotate once and then be lost, so it is not accepted here.
    throw new SilverfinError(
      "Silverfin on mcp.vandam.ai needs an access token and firm id (headers X-Silverfin-Access-Token and X-Silverfin-Firm-Id) or a VANDAM client link.",
    );
  }
  const client = new SilverfinClient({
    clientId: env.SILVERFIN_CLIENT_ID || "",
    clientSecret: env.SILVERFIN_CLIENT_SECRET || "",
    redirectUri: env.SILVERFIN_REDIRECT_URI || "",
    store,
    scopes: READ_SCOPES.join(" "),
    firmId,
    language: env.SILVERFIN_LANGUAGE || undefined,
    baseUrl: silverfinHost(env.SILVERFIN_BASE_URL, BASE_URL, "SILVERFIN_BASE_URL"),
    authUrl: silverfinHost(env.SILVERFIN_AUTH_URL, AUTH_URL, "SILVERFIN_AUTH_URL"),
  });
  // hosted routes are always read-only, whatever SILVERFIN_ALLOW_WRITE says
  return createServer(client, { allowWrite: false });
}
