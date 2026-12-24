// Adapter for mcp.vandam.ai: one stateless function serves this package with the caller's own credentials.
// Matches hosted/src/contract.ts structurally. Never reads process.env or the disk, never shares a client.
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { BolClient, configFromEnv, DEFAULT_API_BASE, DEFAULT_TOKEN_URL } from "./client.js";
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

// bol uses OAuth2 client credentials (no user login), so there is no browser flow and no token store:
// each server gets its own BolClient, which caches the short-lived access token in memory.
export const HOSTED: HostedSpec = {
  slug: "bol",
  kind: "account",
  hostable: true,
  credentialVars: ["BOL_CLIENT_ID", "BOL_CLIENT_SECRET", "BOL_DEMO"],
  requiredAnyOf: [["BOL_CLIENT_ID", "BOL_CLIENT_SECRET"]],
};

export function createHostedServer(env: Env, _opts: HostedOptions): McpServer {
  const config = configFromEnv({
    BOL_CLIENT_ID: env.BOL_CLIENT_ID,
    BOL_CLIENT_SECRET: env.BOL_CLIENT_SECRET,
    BOL_DEMO: env.BOL_DEMO,
  });
  // Hosts are fixed (a caller cannot point the credentials elsewhere) and writes are always off.
  const bol = new BolClient({ ...config, apiBase: DEFAULT_API_BASE, tokenUrl: DEFAULT_TOKEN_URL, allowWrite: false });
  return createServer(bol);
}
