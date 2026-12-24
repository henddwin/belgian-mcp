// Adapter for mcp.vandam.ai: one stateless function serves this server.
// Matches hosted/src/contract.ts structurally; nothing is imported from hosted/.
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { VdabClient, configFromEnv } from "./client.js";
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
  slug: "vdab",
  kind: "public",
  hostable: true,
  // A caller may bring their own VDAB open data key (own call quota); otherwise VANDAM's free key is used.
  credentialVars: ["VDAB_API_KEY"],
  hostVars: ["VDAB_API_KEY"],
  requiredAnyOf: [["VDAB_API_KEY"]],
};

/**
 * Fresh client and server per call, so the answer cache lives in this instance only. Only the API key is
 * taken from env: base URLs stay at VDAB's defaults so a caller cannot redirect the key elsewhere.
 * VDAB's open data APIs are GET-only and every tool is read-only, so there is nothing to switch off.
 * No OAuth here, so opts.tokenStore is never used.
 */
export function createHostedServer(env: Env, _opts: HostedOptions): McpServer {
  const config = configFromEnv({ VDAB_API_KEY: env.VDAB_API_KEY });
  return createServer(new VdabClient(config));
}
