// Hosting adapter for mcp.vandam.ai (one stateless function serves every server in this repo).
// It matches hosted/src/contract.ts structurally; nothing is imported from there.
//
// Lengow logs in with two API keys (access token and secret) that are exchanged for a one-hour session token, the same
// shape as packages/twikey. Every call builds a fresh LengowClient from `env` only; it keeps its session token in
// memory for the life of that one server and never shares it. No tokenStore is needed and nothing touches the disk.
// Write tools are never registered: allowWrite is hard-coded false, whatever LENGOW_ALLOW_WRITE says.
// There is no URL variable: the client always talks to https://api.lengow.io, so nothing needs UPSTREAM_DOMAINS.
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { DEFAULT_API_URL, LengowClient } from "./client.js";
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

// Credential variables travel as headers: LENGOW_ACCESS_TOKEN as X-Lengow-Access-Token, LENGOW_SECRET as X-Lengow-Secret.
export const HOSTED: HostedSpec = {
  slug: "lengow",
  kind: "account",
  hostable: false,
  notHostableReason:
    "Lengow logs in once per request on a stateless host, and Lengow warns that frequent logins can get an IP address banned; mcp.vandam.ai shares one address between all callers, so run this server yourself.",
  credentialVars: ["LENGOW_ACCESS_TOKEN", "LENGOW_SECRET"],
  requiredAnyOf: [["LENGOW_ACCESS_TOKEN", "LENGOW_SECRET"]],
};

/** A fresh, read-only Lengow server built from env only. Never reads process.env; no state is shared between calls. */
export function createHostedServer(env: Env, _opts: HostedOptions): McpServer {
  const client = new LengowClient({
    accessToken: env.LENGOW_ACCESS_TOKEN?.trim() ?? "",
    secret: env.LENGOW_SECRET?.trim() ?? "",
    apiUrl: DEFAULT_API_URL,
    allowWrite: false,
    timeoutMs: 60_000,
  });
  return createServer(client);
}
