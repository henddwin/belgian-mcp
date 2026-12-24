// Hosted adapter for mcp.vandam.ai. Stateless: a fresh Douano client per call, read-only, no disk, no process.env.
//
// Two ways to reach a Douano company:
//   - a caller sends a ready access token (X-Douano-Base-Url + X-Douano-Access-Token); no refresh;
//   - a VANDAM client link: the host passes its locked token database (Upstash) as opts.tokenStore, so the
//     refresh token Douano rotates is saved under the lock. The first token set comes from the browser connect
//     flow (HOSTED.oauth) or, when the store is empty, from DOUANO_REFRESH_TOKEN.
// Douano issues OAuth clients per company, so client id and secret are the company's own credentials, not host vars.

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { DouanoClient, DouanoConfig, MemoryTokenStore, normalizeBaseUrl, TokenStore, Tokens } from "./client.js";
import { registerTools } from "./tools.js";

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

const VERSION = "0.1.0";

/** Looks up global fetch per request (never captured at module load). */
const callFetch: typeof fetch = (input, init) => fetch(input, init);

/** Config from the given env only; writes are always off and no token folder is used. */
function hostedConfig(env: Env, needClient: boolean): DouanoConfig {
  const required = needClient ? ["DOUANO_BASE_URL", "DOUANO_CLIENT_ID", "DOUANO_CLIENT_SECRET"] : ["DOUANO_BASE_URL"];
  const missing = required.filter((k) => !env[k]);
  if (missing.length) {
    throw new Error(
      `Missing Douano credential(s): ${missing.join(", ")}. DOUANO_BASE_URL is your company's own Douano address, e.g. https://yourcompany.douano.com.`
    );
  }
  return {
    baseUrl: normalizeBaseUrl(env.DOUANO_BASE_URL!),
    clientId: env.DOUANO_CLIENT_ID ?? "",
    clientSecret: env.DOUANO_CLIENT_SECRET ?? "",
    tokenDir: "",
    scope: env.DOUANO_SCOPE || "read write",
    allowWrite: false,
  };
}

function isTokens(v: unknown): v is Tokens {
  const t = v as Tokens;
  return !!t && typeof t === "object" && typeof t.access_token === "string" && typeof t.expires_at === "number";
}

/** The host's token database behind the package's own TokenStore interface. */
function adaptStore(store: HostedTokenStore, seedRefreshToken?: string): TokenStore {
  return {
    async load() {
      const v = await store.read();
      if (isTokens(v)) return { ...v, refresh_token: v.refresh_token ?? "" };
      // empty store: seed from DOUANO_REFRESH_TOKEN; the first refresh saves the real token set
      if (seedRefreshToken) return { access_token: "", refresh_token: seedRefreshToken, expires_at: 0 };
      return null;
    },
    save: (t) => store.write(t),
    withLock: (fn) => store.withLock(fn),
  };
}

export const HOSTED: HostedSpec = {
  slug: "douano",
  kind: "account",
  hostable: true,
  credentialVars: [
    "DOUANO_BASE_URL",
    "DOUANO_CLIENT_ID",
    "DOUANO_CLIENT_SECRET",
    "DOUANO_SCOPE",
    "DOUANO_ACCESS_TOKEN",
    "DOUANO_REFRESH_TOKEN",
  ],
  hostVars: [],
  requiredAnyOf: [
    ["DOUANO_BASE_URL", "DOUANO_ACCESS_TOKEN"],
    ["DOUANO_BASE_URL", "DOUANO_CLIENT_ID", "DOUANO_CLIENT_SECRET"],
  ],
  oauth: {
    authorizeUrl(env, state, redirectUri) {
      return new DouanoClient(hostedConfig(env, true), callFetch, new MemoryTokenStore()).authorizationUrl(redirectUri, state);
    },
    async exchangeCode(env, code, redirectUri) {
      // returns the package's own Tokens shape, which the host saves with tokenStore.write
      return new DouanoClient(hostedConfig(env, true), callFetch, new MemoryTokenStore()).exchangeCode(code, redirectUri);
    },
  },
};

export function createHostedServer(env: Env, opts: HostedOptions): McpServer {
  let client: DouanoClient;
  if (opts.tokenStore) {
    client = new DouanoClient(hostedConfig(env, true), callFetch, adaptStore(opts.tokenStore, env.DOUANO_REFRESH_TOKEN));
  } else if (env.DOUANO_ACCESS_TOKEN) {
    const store = new MemoryTokenStore({
      access_token: env.DOUANO_ACCESS_TOKEN,
      refresh_token: "",
      expires_at: Number.MAX_SAFE_INTEGER,
    });
    client = new DouanoClient(hostedConfig(env, false), callFetch, store);
  } else {
    throw new Error(
      "Douano needs an access token on hosted routes: send X-Douano-Base-Url and X-Douano-Access-Token, or connect a VANDAM client link."
    );
  }
  const server = new McpServer({ name: "douano", version: VERSION });
  registerTools(server, client);
  return server;
}
