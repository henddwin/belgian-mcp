// Adapter for mcp.vandam.ai: one stateless function hosts this server.
// Matches hosted/src/contract.ts structurally; nothing is imported from the host.
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { MobilityClient, configFromEnv } from "./client.js";
import { INSTRUCTIONS, SERVER_INFO, registerTools } from "./tools.js";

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

/** Every source (OpenHolidays, GBFS feeds, Stad Gent open data) is public and keyless: no credentials, no OAuth, no token store. */
export const HOSTED: HostedSpec = {
  slug: "mobility-be",
  kind: "public",
  hostable: true,
  credentialVars: [],
};

/**
 * A fresh client (with its own response cache) and server per call, built from env only.
 * Every tool of this package is read-only, so there is nothing to switch off for allowWrite.
 */
export function createHostedServer(env: Env, _opts: HostedOptions): McpServer {
  const client = new MobilityClient(configFromEnv(env));
  const server = new McpServer(SERVER_INFO, { instructions: INSTRUCTIONS });
  registerTools(server, client);
  return server;
}
