// Adapter for mcp.vandam.ai: one stateless function hosts every server in this repo.
// Matches hosted/src/contract.ts structurally; nothing is imported from there.
// Ponto custom integrations use OAuth2 client credentials (no user login, no refresh token), so the
// access token is cached in memory inside the client built for this call only; no token store is needed.
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { PontoClient } from "./client.js";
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

export const HOSTED: HostedSpec = {
  slug: "ponto",
  kind: "account",
  hostable: true,
  credentialVars: ["PONTO_CLIENT_ID", "PONTO_CLIENT_SECRET"],
  requiredAnyOf: [["PONTO_CLIENT_ID", "PONTO_CLIENT_SECRET"]],
};

/**
 * A fresh client and server from env only. Writes are always off, whatever env says.
 * PONTO_API_BASE is not taken from callers, so client secrets are only ever sent to api.myponto.com.
 */
export function createHostedServer(env: Env, _opts: HostedOptions): McpServer {
  const client = new PontoClient({
    clientId: env.PONTO_CLIENT_ID || "",
    clientSecret: env.PONTO_CLIENT_SECRET || "",
  });
  return createServer(client, { allowWrite: false });
}
