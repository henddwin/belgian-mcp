// Hosting adapter for mcp.vandam.ai (one stateless function serves every server in this repo).
// It matches hosted/src/contract.ts structurally; nothing is imported from there.
//
// Rules (the hosted audit in hosted/audit.mjs and test/hosted.test.ts check them):
// - createHostedServer builds a fresh client on every call from `env` only. No module-level client, no cache.
// - Never read process.env here, and never touch the disk.
// - Write tools are never registered: allowWrite is hard-coded false, whatever KIYOH_ALLOW_WRITE says.
// - There is no URL variable: KIYOH_PLATFORM picks one of the two documented hosts (www.kiyoh.com or
//   www.klantenvertellen.nl) from a fixed table, and anything else is refused.
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { KiyohClient, parsePlatform } from "./client.js";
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

// KIYOH_API_TOKEN travels as X-Kiyoh-Api-Token, KIYOH_LOCATION_ID as X-Kiyoh-Location-Id, KIYOH_PLATFORM as
// X-Kiyoh-Platform.
export const HOSTED: HostedSpec = {
  slug: "kiyoh",
  kind: "account",
  hostable: true,
  credentialVars: ["KIYOH_API_TOKEN", "KIYOH_LOCATION_ID", "KIYOH_PLATFORM"],
  requiredAnyOf: [["KIYOH_API_TOKEN"]],
};

/** A fresh, read-only Kiyoh server built from env only. Never reads process.env; no state is shared between calls. */
export function createHostedServer(env: Env, _opts: HostedOptions): McpServer {
  const client = new KiyohClient({
    apiToken: env.KIYOH_API_TOKEN?.trim() ?? "",
    locationId: env.KIYOH_LOCATION_ID?.trim() ?? "",
    platform: parsePlatform(env.KIYOH_PLATFORM),
    allowWrite: false,
    timeoutMs: 30_000,
  });
  return createServer(client);
}
