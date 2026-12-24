// Hosting adapter for mcp.vandam.ai (one stateless function serves every server in this repo).
// It matches hosted/src/contract.ts structurally; nothing is imported from there.
//
// Rules (the hosted audit in hosted/audit.mjs and test/hosted.test.ts check them):
// - createHostedServer builds a fresh client on every call from `env` only. No module-level client, no cache.
// - Never read process.env here, and never touch the disk.
// - Write tools are never registered: allowWrite is hard-coded false, whatever MYPARCEL_ALLOW_WRITE says. That also
//   keeps out the label tool, which registers a concept shipment with the carrier.
// - The caller-chosen MYPARCEL_API_URL must be https://api.myparcel.nl or https://api.sendmyparcel.be. normalizeApiUrl
//   enforces that here; the host should check it again with myparcel.nl and sendmyparcel.be in UPSTREAM_DOMAINS.
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { MyparcelClient, normalizeApiUrl } from "./client.js";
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

// credentialVars travel as headers (MYPARCEL_API_KEY becomes X-Myparcel-Api-Key).
export const HOSTED: HostedSpec = {
  slug: "myparcel",
  kind: "account",
  hostable: true,
  credentialVars: ["MYPARCEL_API_KEY", "MYPARCEL_API_URL"],
  requiredAnyOf: [["MYPARCEL_API_KEY"]],
};

/** A fresh, read-only MyParcel server built from env only. Never reads process.env; no state is shared between calls. */
export function createHostedServer(env: Env, _opts: HostedOptions): McpServer {
  const client = new MyparcelClient({
    apiKey: env.MYPARCEL_API_KEY?.trim() ?? "",
    apiUrl: normalizeApiUrl(env.MYPARCEL_API_URL),
    allowWrite: false,
    timeoutMs: 30_000,
  });
  return createServer(client);
}
