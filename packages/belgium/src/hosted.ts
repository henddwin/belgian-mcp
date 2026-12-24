// Hosting adapter for mcp.vandam.ai. Matches hosted/src/contract.ts structurally (not imported).
// belgium is the keyless public core: no credentials, no upstream API, no OAuth, no token store.
// The library directory comes from the bundled catalogue module, so nothing is read from disk.
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { INSTRUCTIONS, SERVER_INFO, registerTools } from "./tools.js";
import { CATALOGUE_SNAPSHOT } from "./data/catalogue-snapshot.js";
import type { Catalogue } from "./catalogue.js";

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
  slug: "belgium",
  kind: "public",
  hostable: true,
  credentialVars: [],
};

/**
 * Builds a fresh server per call. env and opts are ignored: every tool is local and read-only, and there is no
 * write tool to switch on. Each server gets its own copy of the catalogue so no state is shared between calls.
 */
export function createHostedServer(env: Env, opts: HostedOptions): McpServer {
  void env;
  void opts;
  const catalogue: Catalogue = structuredClone(CATALOGUE_SNAPSHOT);
  const server = new McpServer(SERVER_INFO, { instructions: INSTRUCTIONS });
  registerTools(server, () => catalogue);
  return server;
}
