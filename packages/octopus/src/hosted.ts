// Adapter for mcp.vandam.ai: one stateless host serving every server in this repo.
// Octopus logs in with the caller's own software house ID, user and password (no OAuth, no
// refresh token), so there is no token store: each call builds a fresh client whose 10-minute
// tokens and read cache live only in that client instance.
// Hosted routes are always read-only, whatever OCTOPUS_ALLOW_WRITE says.
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { OctopusClient, configFromEnv } from "./client.js";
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
  slug: "octopus",
  kind: "account",
  hostable: true,
  credentialVars: [
    "OCTOPUS_SOFTWARE_HOUSE_UUID",
    "OCTOPUS_USER",
    "OCTOPUS_PASSWORD",
    "OCTOPUS_DOSSIER_ID",
    "OCTOPUS_LOCALE_ID",
  ],
  requiredAnyOf: [["OCTOPUS_SOFTWARE_HOUSE_UUID", "OCTOPUS_USER", "OCTOPUS_PASSWORD"]],
};

export function createHostedServer(env: Env, _opts: HostedOptions): McpServer {
  // Only the caller's own variables are read. OCTOPUS_BASE_URL stays the default so a caller
  // cannot send the password to another host; cache tuning stays at the package defaults.
  const config = configFromEnv({
    OCTOPUS_SOFTWARE_HOUSE_UUID: env.OCTOPUS_SOFTWARE_HOUSE_UUID,
    OCTOPUS_USER: env.OCTOPUS_USER,
    OCTOPUS_PASSWORD: env.OCTOPUS_PASSWORD,
    OCTOPUS_DOSSIER_ID: env.OCTOPUS_DOSSIER_ID,
    OCTOPUS_LOCALE_ID: env.OCTOPUS_LOCALE_ID,
  });
  // Fresh client per call: its tokens and cache belong to this caller only.
  const octopus = new OctopusClient({ ...config, allowWrite: false });
  return createServer(octopus);
}
