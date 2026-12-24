// Hosting adapter for mcp.vandam.ai. Matches hosted/src/contract.ts structurally (not imported).
// Strobbo is an account server: every request carries the caller's own Strobbo API key
// (or tenant pool key + company identifier). Static key auth: no OAuth, no token store.
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { DEFAULT_BASE_URL, StrobboClient, configFromEnv } from "./client.js";
import { INSTRUCTIONS, SERVER_INFO, registerTools } from "./tools.js";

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
  slug: "strobbo",
  kind: "account",
  hostable: true,
  credentialVars: ["STROBBO_API_KEY", "STROBBO_TENANT_POOL_API_KEY", "STROBBO_COMPANY_EXTERNAL_IDENTIFIER"],
  requiredAnyOf: [["STROBBO_API_KEY"], ["STROBBO_TENANT_POOL_API_KEY", "STROBBO_COMPANY_EXTERNAL_IDENTIFIER"]],
};

/**
 * Builds a fresh read-only server for one caller. Only the credential variables are taken from env:
 * the base URL is always Strobbo's own (a caller cannot point the host and its key elsewhere),
 * STROBBO_ALLOW_WRITE and STROBBO_INCLUDE_SENSITIVE are ignored. The answer cache lives inside
 * this client instance only, so callers never share cached answers.
 */
export function createHostedServer(env: Env, opts: HostedOptions): McpServer {
  void opts;
  const picked: Env = {};
  for (const v of HOSTED.credentialVars) picked[v] = env[v];
  const config = { ...configFromEnv(picked), baseUrl: DEFAULT_BASE_URL, allowWrite: false, includeSensitive: false };
  const client = new StrobboClient(config);
  const server = new McpServer(SERVER_INFO, { instructions: INSTRUCTIONS });
  registerTools(server, client);
  return server;
}
