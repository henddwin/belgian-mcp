// Hosting adapter for mcp.vandam.ai: one stateless function serves every package.
// Matches hosted/src/contract.ts structurally (no import from hosted/).
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { DEFAULT_BASE_URL, FlexmailClient, configFromEnv } from "./client.js";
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

/**
 * Flexmail uses HTTP Basic auth with a personal access token: no OAuth, no token rotation,
 * so opts.tokenStore is never needed. FLEXMAIL_BASE_URL is not accepted on hosted routes:
 * credentials always go to the official API.
 */
export const HOSTED: HostedSpec = {
  slug: "flexmail",
  kind: "account",
  hostable: true,
  credentialVars: ["FLEXMAIL_ACCOUNT_ID", "FLEXMAIL_PERSONAL_ACCESS_TOKEN"],
  requiredAnyOf: [["FLEXMAIL_ACCOUNT_ID", "FLEXMAIL_PERSONAL_ACCESS_TOKEN"]],
};

export function createHostedServer(env: Env, _opts: HostedOptions): McpServer {
  const config = configFromEnv({
    FLEXMAIL_ACCOUNT_ID: env.FLEXMAIL_ACCOUNT_ID,
    FLEXMAIL_PERSONAL_ACCESS_TOKEN: env.FLEXMAIL_PERSONAL_ACCESS_TOKEN,
    FLEXMAIL_BASE_URL: DEFAULT_BASE_URL,
  });
  // A fresh client per call, writes always off whatever env says.
  const flexmail = new FlexmailClient({ ...config, allowWrite: false });
  return createServer(flexmail);
}
