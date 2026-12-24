// Hosting adapter for mcp.vandam.ai (one stateless function serves every server in this repo).
// It matches hosted/src/contract.ts structurally; nothing is imported from there.
//
// Rules (the hosted audit in hosted/audit.mjs and test/hosted.test.ts check them):
// - createHostedServer builds a fresh client on every call from `env` only. No module-level client, no cache.
//   A client credentials token lives only inside that one client, so each hosted request asks for its own token.
// - Never read process.env here, and never touch the disk.
// - Write tools are never registered: allowWrite is hard-coded false, whatever TRUSTPILOT_ALLOW_WRITE says.
// - There is no URL variable: both Trustpilot hosts are fixed in src/client.ts.
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { TrustpilotClient } from "./client.js";
import { createServer } from "./tools.js";

// Local copies of the shapes in hosted/src/contract.ts (matched structurally, not imported).
export type Env = Record<string, string | undefined>;

export interface HostedTokenStore {
  read(): Promise<unknown | null>;
  write(value: unknown): Promise<void>;
  withLock<T>(fn: () => Promise<T>): Promise<T>;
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

export interface HostedOptions {
  allowWrite: false;
  tokenStore?: HostedTokenStore;
}

// TRUSTPILOT_API_KEY travels as X-Trustpilot-Api-Key, TRUSTPILOT_API_SECRET as X-Trustpilot-Api-Secret, and so on.
export const HOSTED: HostedSpec = {
  slug: "trustpilot",
  kind: "account",
  hostable: true,
  credentialVars: ["TRUSTPILOT_API_KEY", "TRUSTPILOT_API_SECRET", "TRUSTPILOT_BUSINESS_UNIT_ID", "TRUSTPILOT_BUSINESS_USER_ID"],
  requiredAnyOf: [["TRUSTPILOT_API_KEY"]],
};

/** A fresh, read-only Trustpilot server built from env only. Never reads process.env; no state is shared between calls. */
export function createHostedServer(env: Env, _opts: HostedOptions): McpServer {
  const client = new TrustpilotClient({
    apiKey: env.TRUSTPILOT_API_KEY?.trim() ?? "",
    apiSecret: env.TRUSTPILOT_API_SECRET?.trim() ?? "",
    businessUnitId: env.TRUSTPILOT_BUSINESS_UNIT_ID?.trim() ?? "",
    businessUserId: env.TRUSTPILOT_BUSINESS_USER_ID?.trim() ?? "",
    allowWrite: false,
    timeoutMs: 30_000,
  });
  return createServer(client);
}
