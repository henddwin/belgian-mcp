// Hosting adapter for mcp.vandam.ai (one stateless function serving every server in this repo).
// Matches hosted/src/contract.ts structurally; nothing here reads process.env or the disk.
// WinBooks on Web has no browser login: the caller's e-mail and exchange token (from the access e-mail) are traded for
// an access token. Two ways to run:
//   - caller headers or a client config without a token store: tokens live in memory for this one request only;
//   - with opts.tokenStore (Upstash): the token set is read and saved there, renewals run under its lock.
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { MemoryTokenStore, WinbooksClient, WinbooksError, type TokenSet, type TokenStore } from "./client.js";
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

/**
 * The host may come from a caller header and receives the caller's e-mail, exchange token and bearer token, so only
 * WinBooks' own API hosts are accepted (the documented rapi.winbooksonweb.be and the winbooksapis.be hosts).
 */
export function hostedApiHost(env: Env): string {
  const raw = (env.WINBOOKS_API_HOST || "").trim().replace(/\/+$/, "");
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new WinbooksError(`WINBOOKS_API_HOST must be the API location from the WinBooks access e-mail, such as https://rapi.winbooksonweb.be, got "${raw}"`);
  }
  const okHost = /(^|\.)winbooksonweb\.be$|(^|\.)winbooksapis\.be$/.test(url.hostname);
  if (url.protocol !== "https:" || !okHost || url.username || url.password || url.port || url.search || url.hash) {
    throw new WinbooksError(`WINBOOKS_API_HOST must be an https WinBooks API host (winbooksonweb.be or winbooksapis.be), got ${raw}`);
  }
  return raw;
}

function isTokenSet(v: unknown): v is TokenSet {
  const t = v as Partial<TokenSet> | null;
  return (
    !!t &&
    typeof t === "object" &&
    typeof t.access_token === "string" &&
    typeof t.refresh_token === "string" &&
    typeof t.expires_at === "number" &&
    (t.access_token.length > 0 || t.refresh_token.length > 0)
  );
}

/** The host's durable, locked store as the package's TokenStore; seeds from WINBOOKS_REFRESH_TOKEN only when empty. */
function adaptStore(store: HostedTokenStore, seedRefreshToken?: string): TokenStore {
  return {
    async load() {
      const v = await store.read();
      if (isTokenSet(v)) return v;
      return seedRefreshToken ? { access_token: "", refresh_token: seedRefreshToken, expires_at: 0 } : null;
    },
    save: (t) => store.write(t),
    withLock: (fn) => store.withLock(fn),
  };
}

export const HOSTED: HostedSpec = {
  slug: "winbooks",
  kind: "account",
  hostable: true,
  credentialVars: ["WINBOOKS_API_HOST", "WINBOOKS_EMAIL", "WINBOOKS_EXCHANGE_TOKEN", "WINBOOKS_FOLDER", "WINBOOKS_REFRESH_TOKEN"],
  requiredAnyOf: [["WINBOOKS_API_HOST", "WINBOOKS_EMAIL", "WINBOOKS_EXCHANGE_TOKEN"]],
};

/** A fresh server for one hosted request: its own client and token state, read tools only. */
export function createHostedServer(env: Env, opts: HostedOptions): McpServer {
  const seed = env.WINBOOKS_REFRESH_TOKEN || undefined;
  const store: TokenStore = opts.tokenStore
    ? adaptStore(opts.tokenStore, seed)
    : new MemoryTokenStore(seed ? { access_token: "", refresh_token: seed, expires_at: 0 } : null);
  const client = new WinbooksClient({
    host: hostedApiHost(env),
    email: env.WINBOOKS_EMAIL || "",
    exchangeToken: env.WINBOOKS_EXCHANGE_TOKEN || "",
    folder: env.WINBOOKS_FOLDER || undefined,
    store,
  });
  // hosted routes are read-only whatever WINBOOKS_ALLOW_WRITE says
  return createServer(client, { allowWrite: false });
}
