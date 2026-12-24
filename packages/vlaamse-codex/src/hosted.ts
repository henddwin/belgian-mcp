// Adapter for mcp.vandam.ai: one stateless function hosts this server.
// Matches hosted/src/contract.ts structurally; nothing is imported from the host.
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { CodexClient, DEFAULT_BASE_URL } from "./client.js";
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
 * Public open data: the Vlaamse Codex API needs no key, no account and no auth header,
 * so there are no caller or host credentials at all.
 */
export const HOSTED: HostedSpec = {
  slug: "vlaamse-codex",
  kind: "public",
  hostable: true,
  credentialVars: [],
  hostVars: [],
};

/**
 * A fresh client (with its own response cache) and server per call, built without process.env.
 * The base URL override is not honoured on hosted routes, so a caller cannot point the server at another host.
 * Every tool of this package is read-only (the API has no data-changing operations), so allowWrite changes nothing.
 */
export function createHostedServer(_env: Env, _opts: HostedOptions): McpServer {
  const client = new CodexClient({ baseUrl: DEFAULT_BASE_URL, cacheSeconds: 300, timeoutMs: 30_000 });
  const server = new McpServer(SERVER_INFO, { instructions: INSTRUCTIONS });
  registerTools(server, client);
  return server;
}
