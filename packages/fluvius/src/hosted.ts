// Adapter for mcp.vandam.ai: one stateless function serves this package. Matches hosted/src/contract.ts structurally.
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { DEFAULT_BASE_URL, FluviusClient } from "./client.js";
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

export const HOSTED: HostedSpec = {
  slug: "fluvius",
  kind: "public",
  hostable: true,
  // Optional: a caller may bring their own Opendatasoft key (own quota); otherwise VANDAM's key, or none, is used.
  credentialVars: ["FLUVIUS_API_KEY"],
  hostVars: ["FLUVIUS_API_KEY"],
};

/**
 * Builds a fresh server with its own client (and its own response cache) from env only.
 * The base URL is fixed to the public portal so a caller cannot point the host at another server.
 * The Fluvius API is GET-only and every tool is read-only, so there is nothing to switch off for writes.
 */
export function createHostedServer(env: Env, _opts: HostedOptions): McpServer {
  const apiKey = env.FLUVIUS_API_KEY?.trim() || undefined;
  const client = new FluviusClient({ baseUrl: DEFAULT_BASE_URL, apiKey, cacheSeconds: 300, timeoutMs: 30_000 });
  return createServer(client);
}
