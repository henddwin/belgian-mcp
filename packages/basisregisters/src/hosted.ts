// Adapter for mcp.vandam.ai: one stateless function hosts this server.
// Matches hosted/src/contract.ts structurally; nothing is imported from the host.
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { BasisregistersClient, DEFAULT_GEO_URL, DEFAULT_REGISTER_URL } from "./client.js";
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

/**
 * Public open data: the register and Geopunt answer anonymously. The optional API key only raises the
 * register's rate limit; VANDAM sets its own as a host variable and a caller may send theirs instead.
 * No requiredAnyOf: the server works without any key.
 */
export const HOSTED: HostedSpec = {
  slug: "basisregisters",
  kind: "public",
  hostable: true,
  credentialVars: ["BASISREGISTERS_API_KEY"],
  hostVars: ["BASISREGISTERS_API_KEY"],
};

/**
 * A fresh client and server per call, built from env only. The base URL overrides are not honoured on
 * hosted routes, so a caller cannot point the server (and the API key) at another host. Every tool of this
 * package is read-only, so there is nothing to switch off for allowWrite.
 */
export function createHostedServer(env: Env, _opts: HostedOptions): McpServer {
  const client = new BasisregistersClient({
    apiKey: env.BASISREGISTERS_API_KEY?.trim() ?? "",
    registerBaseUrl: DEFAULT_REGISTER_URL,
    geoBaseUrl: DEFAULT_GEO_URL,
    timeoutMs: 30_000,
    retryDelayMs: 500,
  });
  const server = new McpServer(SERVER_INFO, { instructions: INSTRUCTIONS });
  registerTools(server, client);
  return server;
}
