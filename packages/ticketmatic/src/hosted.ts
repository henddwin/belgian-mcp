// Hosting adapter for mcp.vandam.ai (one stateless function serves every server in this repo).
// It matches hosted/src/contract.ts structurally; nothing is imported from there.
//
// Rules (the hosted audit in hosted/audit.mjs and test/hosted.test.ts check them):
// - createHostedServer builds a fresh client on every call from `env` only. No module-level client, no cache.
// - Never read process.env here, and never touch the disk.
// - Write tools are never registered: allowWrite is hard-coded false, whatever TICKETMATIC_ALLOW_WRITE says.
// - There is no URL variable: the host is fixed to https://apps.ticketmatic.com. The account short name goes into the
//   URL path, so normalizeAccount refuses anything but letters, digits, - and _.
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { TicketmaticClient, normalizeAccount, normalizeLanguage } from "./client.js";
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

// credentialVars travel as headers (TICKETMATIC_ACCESS_KEY becomes X-Ticketmatic-Access-Key).
export const HOSTED: HostedSpec = {
  slug: "ticketmatic",
  kind: "account",
  hostable: true,
  credentialVars: ["TICKETMATIC_ACCOUNT", "TICKETMATIC_ACCESS_KEY", "TICKETMATIC_SECRET_KEY", "TICKETMATIC_LANGUAGE"],
  requiredAnyOf: [["TICKETMATIC_ACCOUNT", "TICKETMATIC_ACCESS_KEY", "TICKETMATIC_SECRET_KEY"]],
};

/** A fresh, read-only Ticketmatic server built from env only. Never reads process.env; no state is shared between calls. */
export function createHostedServer(env: Env, _opts: HostedOptions): McpServer {
  const client = new TicketmaticClient({
    account: normalizeAccount(env.TICKETMATIC_ACCOUNT),
    accessKey: env.TICKETMATIC_ACCESS_KEY?.trim() ?? "",
    secretKey: env.TICKETMATIC_SECRET_KEY?.trim() ?? "",
    language: normalizeLanguage(env.TICKETMATIC_LANGUAGE),
    allowWrite: false,
    timeoutMs: 30_000,
  });
  return createServer(client);
}
