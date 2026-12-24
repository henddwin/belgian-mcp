// Hosting adapter for mcp.vandam.ai (one stateless function serves every server in this repo).
// It matches hosted/src/contract.ts structurally; nothing is imported from there.
//
// Rules (the hosted audit in hosted/audit.mjs and test/hosted.test.ts check them):
// - createHostedServer builds a fresh client on every call from `env` only. No module-level client, no cache.
// - Never read process.env here, and never touch the disk.
// - Write tools are never registered: allowWrite is hard-coded false, whatever EXAMPLE_ALLOW_WRITE says.
// - A caller-chosen URL variable (EXAMPLE_API_URL) must stay https on the vendor's domain. normalizeApiUrl enforces
//   that here, and the host checks it again: add the slug and domain to UPSTREAM_DOMAINS in hosted/src/app.ts.
//
// TEMPLATE: this is the API-key shape. For OAuth with rotating refresh tokens, copy packages/teamleader/src/hosted.ts
// instead (oauth.authorizeUrl, oauth.exchangeCode, a HostedTokenStore adapter that saves under its lock).
// For a public-data server with no caller key, set kind "public", credentialVars [] and drop requiredAnyOf.
// If the server cannot run stateless (local data files, a long login), set hostable false with a notHostableReason.
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { ExampleClient, normalizeApiUrl } from "./client.js";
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

// TEMPLATE: credentialVars travel as headers (EXAMPLE_API_KEY becomes X-Example-Api-Key). Never list ALLOW_WRITE,
// MCP_ACCESS_KEY or PORT here.
export const HOSTED: HostedSpec = {
  slug: "example",
  kind: "account",
  hostable: true,
  credentialVars: ["EXAMPLE_API_KEY", "EXAMPLE_API_URL"],
  requiredAnyOf: [["EXAMPLE_API_KEY"]],
};

/** A fresh, read-only Example server built from env only. Never reads process.env; no state is shared between calls. */
export function createHostedServer(env: Env, _opts: HostedOptions): McpServer {
  const client = new ExampleClient({
    apiKey: env.EXAMPLE_API_KEY?.trim() ?? "",
    apiUrl: normalizeApiUrl(env.EXAMPLE_API_URL),
    allowWrite: false,
    timeoutMs: 30_000,
  });
  return createServer(client);
}
