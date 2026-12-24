// Adapter for mcp.vandam.ai (one stateless Vercel function for every server in this repo).
// KBO cannot run there: it reads a local, multi-gigabyte copy of the KBO Open Data CSV files and builds
// in-memory indexes over them, which needs a disk and a long-running process. The shape below matches
// hosted/src/contract.ts structurally so the host can list it and explain why it is not served.
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";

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

const NOT_HOSTABLE_REASON =
  "KBO reads a local multi-gigabyte extract of the KBO Open Data files (KBO_DATA_DIR) and indexes it in memory, so it needs a disk and a long-running process; run it yourself with the extracted files.";

export const HOSTED: HostedSpec = {
  slug: "kbo",
  kind: "public",
  hostable: false,
  notHostableReason: NOT_HOSTABLE_REASON,
  credentialVars: [],
};

export function createHostedServer(_env: Env, _opts: HostedOptions): McpServer {
  throw new Error(`kbo is not available on mcp.vandam.ai: ${NOT_HOSTABLE_REASON}`);
}
