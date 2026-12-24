// Adapter for mcp.vandam.ai: one stateless function serves every package.
// Shape matches hosted/src/contract.ts structurally; nothing is imported from there.
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { TedClient, configFromEnv } from "./client.js";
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

/** The TED Search API is public and anonymous: no caller credential, no host key, no OAuth. */
export const HOSTED: HostedSpec = {
  slug: "e-procurement",
  kind: "public",
  hostable: true,
  credentialVars: [],
  hostVars: [],
};

/**
 * Builds a fresh server with its own TedClient (and so its own search cache) from env only.
 * Every tool in this package is read-only, so there is nothing to switch off for allowWrite: false.
 */
export function createHostedServer(env: Env, _opts: HostedOptions): McpServer {
  return createServer(new TedClient(configFromEnv(env)));
}
