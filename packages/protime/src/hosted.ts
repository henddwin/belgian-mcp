// Hosting adapter for mcp.vandam.ai (one stateless function serves every server in this repo).
// It matches hosted/src/contract.ts structurally; nothing is imported from there.
//
// Rules (the hosted audit in hosted/audit.mjs and test/hosted.test.ts check them):
// - createHostedServer builds a fresh client on every call from `env` only. No module-level client, no cache. The
//   access token lives only inside that one client and is gone when the call ends.
// - Never read process.env here, and never touch the disk.
// - Write tools are never registered: allowWrite is hard-coded false, whatever PROTIME_ALLOW_WRITE says.
// - The caller chooses the host only through PROTIME_TENANT (one DNS label) and PROTIME_ENVIRONMENT (production or
//   sandbox), so every request goes to <tenant>.myprotime.eu, <tenant>.myprotimesandbox.eu or authentication.<same>.
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { ProtimeClient, normalizeEnvironment, normalizeScope, normalizeTenant } from "./client.js";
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

// Headers: X-Protime-Tenant, X-Protime-Client-Id, X-Protime-Client-Secret, X-Protime-Scope, X-Protime-Environment.
export const HOSTED: HostedSpec = {
  slug: "protime",
  kind: "account",
  hostable: true,
  credentialVars: ["PROTIME_TENANT", "PROTIME_CLIENT_ID", "PROTIME_CLIENT_SECRET", "PROTIME_SCOPE", "PROTIME_ENVIRONMENT"],
  requiredAnyOf: [["PROTIME_TENANT", "PROTIME_CLIENT_ID", "PROTIME_CLIENT_SECRET"]],
};

/** A fresh, read-only Protime server built from env only. Never reads process.env; no state is shared between calls. */
export function createHostedServer(env: Env, _opts: HostedOptions): McpServer {
  const client = new ProtimeClient({
    tenant: normalizeTenant(env.PROTIME_TENANT),
    clientId: env.PROTIME_CLIENT_ID?.trim() ?? "",
    clientSecret: env.PROTIME_CLIENT_SECRET?.trim() ?? "",
    scope: normalizeScope(env.PROTIME_SCOPE),
    environment: normalizeEnvironment(env.PROTIME_ENVIRONMENT),
    allowWrite: false,
    timeoutMs: 30_000,
  });
  return createServer(client);
}
