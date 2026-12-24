// Hosting adapter for mcp.vandam.ai (one stateless function serves every server in this repo).
// It matches hosted/src/contract.ts structurally; nothing is imported from there.
//
// Rules (the hosted audit in hosted/audit.mjs and test/hosted.test.ts check them):
// - createHostedServer builds a fresh client on every call from `env` only. No module-level client, no cache.
// - Never read process.env here, and never touch the disk.
// - The write tool is never registered: allowWrite is hard-coded false, whatever RECRUITEE_ALLOW_WRITE says.
// - There is no URL variable: the host is always https://api.recruitee.com. The caller's company id only goes into
//   the path after normalizeCompanyId has checked it (digits, letters and hyphens).
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { RecruiteeClient, normalizeCompanyId } from "./client.js";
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

// RECRUITEE_API_TOKEN travels as X-Recruitee-Api-Token, RECRUITEE_COMPANY_ID as X-Recruitee-Company-Id.
export const HOSTED: HostedSpec = {
  slug: "recruitee",
  kind: "account",
  hostable: true,
  credentialVars: ["RECRUITEE_API_TOKEN", "RECRUITEE_COMPANY_ID"],
  requiredAnyOf: [["RECRUITEE_API_TOKEN", "RECRUITEE_COMPANY_ID"]],
};

/** A fresh, read-only Recruitee server built from env only. Never reads process.env; no state is shared between calls. */
export function createHostedServer(env: Env, _opts: HostedOptions): McpServer {
  const client = new RecruiteeClient({
    apiToken: env.RECRUITEE_API_TOKEN?.trim() ?? "",
    companyId: normalizeCompanyId(env.RECRUITEE_COMPANY_ID),
    allowWrite: false,
    timeoutMs: 30_000,
  });
  return createServer(client);
}
