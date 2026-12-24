// Hosting adapter for mcp.vandam.ai (one stateless function serving every server in this repo).
// Banqup uses OAuth 2.0 client credentials (no user login), so a caller sends their own app's client id and secret
// and every call builds a fresh BanqupClient that keeps its short-lived access token in memory only.
// Hosted routes are always read-only, whatever BANQUP_ALLOW_WRITE says.
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { BanqupClient } from "./client.js";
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
  slug: "banqup",
  kind: "account",
  hostable: true,
  credentialVars: ["BANQUP_CLIENT_ID", "BANQUP_CLIENT_SECRET", "BANQUP_API_HOST", "BANQUP_SPACE_ID"],
  requiredAnyOf: [["BANQUP_CLIENT_ID", "BANQUP_CLIENT_SECRET"]],
};

/** A fresh, read-only Banqup server built from env only. Never reads process.env; no state is shared between calls. */
export function createHostedServer(env: Env, _opts: HostedOptions): McpServer {
  // client credentials: no tokenStore needed; the access token is cached inside this client instance only
  const client = new BanqupClient({
    clientId: env.BANQUP_CLIENT_ID || "",
    clientSecret: env.BANQUP_CLIENT_SECRET || "",
    host: env.BANQUP_API_HOST || undefined,
    spaceId: env.BANQUP_SPACE_ID || undefined,
  });
  return createServer(client, { allowWrite: false });
}
