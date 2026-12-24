// What every package exports from src/hosted.ts so mcp.vandam.ai can serve it.
// Packages do not import this file; they match the shape structurally.
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";

export type Env = Record<string, string | undefined>;

/** Durable, locked storage for one account's OAuth tokens (Upstash in production). Values are the package's own JSON. */
export interface HostedTokenStore {
  read(): Promise<unknown | null>;
  write(value: unknown): Promise<void>;
  withLock<T>(fn: () => Promise<T>): Promise<T>;
}

export interface HostedSpec {
  slug: string;
  /** "public": public data, served without a caller credential. "account": needs the caller's own credentials. */
  kind: "public" | "account";
  /** false when the server cannot run on a stateless host (for example it needs local data files). */
  hostable: boolean;
  /** Why it is not hostable, shown to callers. */
  notHostableReason?: string;
  /** Variables a caller may send as headers (bring your own key) or a VANDAM client config may hold. */
  credentialVars: string[];
  /** Variables the host fills from its own environment (VANDAM's free keys, VANDAM's registered OAuth app). */
  hostVars?: string[];
  /** At least one group must be complete before a server is built; else the call fails with a clear error. */
  requiredAnyOf?: string[][];
  /** OAuth authorization-code providers: lets the host run the browser connect flow for a VANDAM client. */
  oauth?: {
    authorizeUrl(env: Env, state: string, redirectUri: string): string;
    /** Exchanges the code and returns the token value to save with HostedTokenStore.write. */
    exchangeCode(env: Env, code: string, redirectUri: string): Promise<unknown>;
  };
}

export interface HostedOptions {
  /** Hosted routes never turn writes on; kept explicit so a package cannot default to true. */
  allowWrite: false;
  /** Present for VANDAM client links on OAuth providers: read and save rotating tokens here, under its lock. */
  tokenStore?: HostedTokenStore;
}

export interface HostedModule {
  HOSTED: HostedSpec;
  /** Builds a fresh server from env only. Must not read process.env or the disk, and must not share state across calls. */
  createHostedServer(env: Env, opts: HostedOptions): McpServer;
}
