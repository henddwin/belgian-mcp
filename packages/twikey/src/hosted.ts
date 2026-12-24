// Hosting adapter for mcp.vandam.ai (one stateless function serving every server in this repo).
// Twikey logs in with a plain API key (no OAuth), so a caller sends their own key and every call builds a fresh
// TwikeyClient that keeps its 24-hour session token in memory only. No tokenStore is needed.
// Hosted routes are always read-only: write tools are never registered, and feed tools stay off too, because a
// feed read moves the feed position of the caller's API key. TWIKEY_ALLOW_WRITE / TWIKEY_ENABLE_FEEDS in env are ignored.
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { TwikeyClient, normalizeApiUrl } from "./client.js";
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

export const HOSTED: HostedSpec = {
  slug: "twikey",
  kind: "account",
  hostable: true,
  credentialVars: ["TWIKEY_API_KEY", "TWIKEY_API_URL"],
  requiredAnyOf: [["TWIKEY_API_KEY"]],
};

/** A fresh, read-only Twikey server built from env only. Never reads process.env; no state is shared between calls. */
export function createHostedServer(env: Env, _opts: HostedOptions): McpServer {
  const client = new TwikeyClient({
    apiKey: env.TWIKEY_API_KEY?.trim() ?? "",
    apiUrl: normalizeApiUrl(env.TWIKEY_API_URL),
    allowWrite: false,
    enableFeeds: false,
    timeoutMs: 30_000,
  });
  return createServer(client);
}
