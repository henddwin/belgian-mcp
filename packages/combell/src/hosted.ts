// Adapter for mcp.vandam.ai: one stateless host serving every server in this repo.
// Combell signs every request with the caller's own API key and secret (HMAC), so there is
// no OAuth and no token store: each call builds a fresh client from the env it is given.
// Hosted routes are always read-only, whatever COMBELL_ALLOW_WRITE says.
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { CombellClient, configFromEnv } from "./client.js";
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

export const HOSTED: HostedSpec = {
  slug: "combell",
  kind: "account",
  hostable: true,
  credentialVars: ["COMBELL_API_KEY", "COMBELL_API_SECRET"],
  requiredAnyOf: [["COMBELL_API_KEY", "COMBELL_API_SECRET"]],
};

export function createHostedServer(env: Env, _opts: HostedOptions): McpServer {
  // Only the caller's credentials matter; COMBELL_BASE_URL stays the default so a caller
  // cannot point the signed requests at another host.
  const config = configFromEnv({
    COMBELL_API_KEY: env.COMBELL_API_KEY,
    COMBELL_API_SECRET: env.COMBELL_API_SECRET,
  });
  // Fresh client per call: its response cache and rate-limit state belong to this caller only.
  const combell = new CombellClient({ ...config, allowWrite: false });
  return createServer(combell);
}
