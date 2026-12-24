// Adapter for mcp.vandam.ai: one stateless function serves this server.
// Matches hosted/src/contract.ts structurally; nothing is imported from hosted/.
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { DeLijnClient, configFromEnv } from "./client.js";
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
  slug: "delijn",
  kind: "public",
  hostable: true,
  // A caller may bring their own De Lijn key (own call quota); otherwise VANDAM's free key is used.
  credentialVars: ["DELIJN_SUBSCRIPTION_KEY"],
  hostVars: ["DELIJN_SUBSCRIPTION_KEY"],
  requiredAnyOf: [["DELIJN_SUBSCRIPTION_KEY"]],
};

/**
 * Fresh client and server per call. Only the subscription key is taken from env: base URLs stay
 * at De Lijn's defaults so a caller cannot redirect the key elsewhere. De Lijn is GET-only, so every
 * tool is read-only regardless of opts.
 */
export function createHostedServer(env: Env, _opts: HostedOptions): McpServer {
  const config = configFromEnv({ DELIJN_SUBSCRIPTION_KEY: env.DELIJN_SUBSCRIPTION_KEY });
  return createServer(new DeLijnClient(config));
}
