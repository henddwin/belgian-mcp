// Hosting adapter for mcp.vandam.ai. Matches hosted/src/contract.ts structurally (not imported).
// Companyweb is an account server: every request carries the caller's own Companyweb credentials.
// No OAuth, no token store: the login hash is computed per call from the credentials.
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { CompanywebClient, DEFAULT_BASE_URL, configFromEnv } from "./client.js";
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

const REQUIRED = ["COMPANYWEB_LOGIN", "COMPANYWEB_PASSWORD", "COMPANYWEB_SERVICE_INTEGRATOR", "COMPANYWEB_INTEGRATOR_SECRET"];

export const HOSTED: HostedSpec = {
  slug: "companyweb",
  kind: "account",
  hostable: true,
  credentialVars: [...REQUIRED, "COMPANYWEB_LANGUAGE"],
  requiredAnyOf: [REQUIRED],
};

/**
 * Builds a fresh read-only server for one caller. Only the credential variables are taken from env;
 * the service URL is always Companyweb's own (a caller cannot point the host elsewhere), and
 * COMPANYWEB_ALLOW_WRITE is ignored. The answer cache lives inside this client instance only.
 */
export function createHostedServer(env: Env, opts: HostedOptions): McpServer {
  void opts;
  const picked: Env = {};
  for (const v of HOSTED.credentialVars) picked[v] = env[v];
  const config = { ...configFromEnv(picked), baseUrl: DEFAULT_BASE_URL, allowWrite: false };
  const cw = new CompanywebClient(config);
  const server = new McpServer(SERVER_INFO, { instructions: INSTRUCTIONS });
  registerTools(server, cw);
  return server;
}
