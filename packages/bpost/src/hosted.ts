// Hosting adapter for mcp.vandam.ai: one stateless function serves every belgian-mcp server.
// bpost uses static credentials (Basic auth and x-api-keys), no OAuth, so no token store is needed.
// Matches hosted/src/contract.ts structurally; types are defined here on purpose.
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { BpostClient, configFromEnv } from "./client.js";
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

const CREDENTIAL_VARS = [
  "BPOST_ACCOUNT_ID",
  "BPOST_PASSPHRASE",
  "BPOST_TRACKING_PASSWORD",
  "BPOST_GEOLOCATOR_API_KEY",
  "BPOST_ADDRESS_API_KEY",
];

export const HOSTED: HostedSpec = {
  slug: "bpost",
  kind: "account",
  hostable: true,
  credentialVars: CREDENTIAL_VARS,
  // Each bpost service has its own credential; any one complete set is enough to start.
  requiredAnyOf: [
    ["BPOST_ACCOUNT_ID", "BPOST_PASSPHRASE"],
    ["BPOST_ACCOUNT_ID", "BPOST_TRACKING_PASSWORD"],
    ["BPOST_ACCOUNT_ID", "BPOST_GEOLOCATOR_API_KEY"],
    ["BPOST_ADDRESS_API_KEY"],
  ],
};

const HOSTED_INSTRUCTIONS = INSTRUCTIONS + " On mcp.vandam.ai this server is read-only: write tools are never registered.";

export function createHostedServer(env: Env, _opts: HostedOptions): McpServer {
  // Only the caller's credentials go in. Base URL overrides are ignored so credentials always go to bpost itself,
  // and BPOST_ALLOW_WRITE is never passed through.
  const picked: Env = {};
  for (const v of CREDENTIAL_VARS) picked[v] = env[v];
  const config = { ...configFromEnv(picked), allowWrite: false };
  const bpost = new BpostClient(config); // fresh client and cache per call
  const server = new McpServer(SERVER_INFO, { instructions: HOSTED_INSTRUCTIONS });
  registerTools(server, bpost);
  return server;
}
