// Hosting adapter for mcp.vandam.ai: one stateless function serves this server.
// Matches hosted/src/contract.ts structurally; nothing is imported from hosted/.
// NBB CBSO filings are public data. VANDAM's own approved subscription keys come in as hostVars;
// a caller may send their own key (own quota) as a header, which overrides VANDAM's.
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { CbsoClient, configFromEnv } from "./client.js";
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
  slug: "nbb-cbso",
  kind: "public",
  hostable: true,
  credentialVars: ["NBB_CBSO_SUBSCRIPTION_KEY", "NBB_CBSO_EXTRACTS_SUBSCRIPTION_KEY", "NBB_CBSO_ENV"],
  hostVars: ["NBB_CBSO_SUBSCRIPTION_KEY", "NBB_CBSO_EXTRACTS_SUBSCRIPTION_KEY"],
  requiredAnyOf: [["NBB_CBSO_SUBSCRIPTION_KEY"]],
};

/**
 * Fresh client and server per call. Only the keys and the prod/uat selector are taken from env;
 * NBB_CBSO_BASE_URL is never honoured, so a caller cannot send a key to another host. The NBB web
 * services are GET-only, so every tool is read-only whatever opts or env say. The answer cache
 * lives inside this client instance only, so callers never share answers.
 */
export function createHostedServer(env: Env, opts: HostedOptions): McpServer {
  void opts;
  const config = configFromEnv({
    NBB_CBSO_SUBSCRIPTION_KEY: env.NBB_CBSO_SUBSCRIPTION_KEY,
    NBB_CBSO_EXTRACTS_SUBSCRIPTION_KEY: env.NBB_CBSO_EXTRACTS_SUBSCRIPTION_KEY,
    NBB_CBSO_ENV: env.NBB_CBSO_ENV,
  });
  return createServer(new CbsoClient(config));
}
