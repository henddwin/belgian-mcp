// Adapter for mcp.vandam.ai: one stateless host serves this package.
// Matches hosted/src/contract.ts structurally (types are defined here on purpose).
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { YukiClient, configFromEnv } from "./client.js";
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

/**
 * Yuki uses a static webservice access key (no OAuth), so no token store is needed.
 * YUKI_BASE_URL is deliberately not a caller variable: on a shared host it would let a
 * caller point the server at any URL. Callers pick the region with YUKI_REGION instead.
 */
export const HOSTED: HostedSpec = {
  slug: "yuki",
  kind: "account",
  hostable: true,
  credentialVars: ["YUKI_ACCESS_KEY", "YUKI_ADMINISTRATION_ID", "YUKI_REGION", "YUKI_DOMAIN_ID"],
  requiredAnyOf: [["YUKI_ACCESS_KEY", "YUKI_ADMINISTRATION_ID"]],
};

/** Builds a fresh, read-only server with its own Yuki client (own session and cache) from env only. */
export function createHostedServer(env: Env, _opts: HostedOptions): McpServer {
  const config = configFromEnv({
    YUKI_ACCESS_KEY: env.YUKI_ACCESS_KEY,
    YUKI_ADMINISTRATION_ID: env.YUKI_ADMINISTRATION_ID,
    YUKI_REGION: env.YUKI_REGION,
    YUKI_DOMAIN_ID: env.YUKI_DOMAIN_ID,
    YUKI_CACHE_SECONDS: env.YUKI_CACHE_SECONDS,
  });
  // Every Yuki tool is read-only; the client refuses any method off its read-only allowlist.
  return createServer(new YukiClient(config));
}
