// Hosting adapter for mcp.vandam.ai (one stateless function serves every server in this repo).
// It matches hosted/src/contract.ts structurally; nothing is imported from there.
//
// - createHostedServer builds a fresh client on every call from `env` only. No module-level client, no cache.
// - It never reads process.env and never touches the disk.
// - Write tools are never registered: allowWrite is hard-coded false, whatever YESPLAN_ALLOW_WRITE says.
// - YESPLAN_URL is caller-chosen (every installation has its own address). normalizeBaseUrl refuses anything that is
//   not https on a subdomain of yesplan.be, and the host checks it again through UPSTREAM_DOMAINS (yesplan.be).
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { YesplanClient, normalizeBaseUrl } from "./client.js";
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

// YESPLAN_URL travels as X-Yesplan-Url, YESPLAN_API_KEY as X-Yesplan-Api-Key.
export const HOSTED: HostedSpec = {
  slug: "yesplan",
  kind: "account",
  hostable: true,
  credentialVars: ["YESPLAN_URL", "YESPLAN_API_KEY"],
  requiredAnyOf: [["YESPLAN_URL", "YESPLAN_API_KEY"]],
};

/** A fresh, read-only Yesplan server built from env only. Never reads process.env; no state is shared between calls. */
export function createHostedServer(env: Env, _opts: HostedOptions): McpServer {
  const client = new YesplanClient({
    apiKey: env.YESPLAN_API_KEY?.trim() ?? "",
    baseUrl: normalizeBaseUrl(env.YESPLAN_URL),
    allowWrite: false,
    timeoutMs: 30_000,
  });
  return createServer(client);
}
