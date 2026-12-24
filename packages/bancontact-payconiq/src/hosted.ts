// Adapter for mcp.vandam.ai: one stateless function hosts every server in this repo.
// Matches hosted/src/contract.ts structurally; nothing is imported from there.
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { BancontactClient, configFromEnv } from "./client.js";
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
  slug: "bancontact-payconiq",
  kind: "account",
  hostable: true,
  // The JWS signing key is passed as PEM text, so payouts and refunds work hosted too.
  credentialVars: [
    "BANCONTACT_PAYCONIQ_API_KEY",
    "BANCONTACT_PAYCONIQ_ENV",
    "BANCONTACT_PAYCONIQ_PROFILE_ID",
    "BANCONTACT_PAYCONIQ_MERCHANT_ID",
    "BANCONTACT_PAYCONIQ_JWS_KID",
    "BANCONTACT_PAYCONIQ_JWS_PRIVATE_KEY",
  ],
  requiredAnyOf: [["BANCONTACT_PAYCONIQ_API_KEY"]],
};

/** A fresh server and client from env only. Writes are always off; BASE_URL overrides are not taken from callers. */
export function createHostedServer(env: Env, _opts: HostedOptions): McpServer {
  const scoped: Env = {};
  for (const k of HOSTED.credentialVars) scoped[k] = env[k];
  const config = { ...configFromEnv(scoped as NodeJS.ProcessEnv), allowWrite: false };
  const client = new BancontactClient(config);
  const server = new McpServer(SERVER_INFO, { instructions: INSTRUCTIONS });
  registerTools(server, client);
  return server;
}
