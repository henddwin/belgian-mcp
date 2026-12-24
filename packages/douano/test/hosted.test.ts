import { afterEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { createHostedServer, HOSTED } from "../src/hosted.js";
import { registerTools } from "../src/tools.js";
import { McpServer as Server } from "@modelcontextprotocol/sdk/server/mcp.js";
import { makeClient, mockFetch } from "./helpers.js";

const ROOT = join(import.meta.dirname, "..");
const ENV_EXAMPLE = readFileSync(join(ROOT, ".env.example"), "utf8");

async function connect(server: McpServer) {
  const [a, b] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "test", version: "1.0.0" });
  await Promise.all([server.connect(a), client.connect(b)]);
  return client;
}

interface Seen {
  url: string;
  auth: string | undefined;
  body: any;
}

function stubFetch(handler: (url: URL, init: RequestInit) => unknown) {
  const seen: Seen[] = [];
  vi.stubGlobal("fetch", async (input: string | URL, init: RequestInit = {}) => {
    const url = new URL(String(input));
    const headers = (init.headers ?? {}) as Record<string, string>;
    seen.push({ url: String(url), auth: headers.Authorization, body: init.body ? JSON.parse(String(init.body)) : undefined });
    return new Response(JSON.stringify(handler(url, init)), { status: 200, headers: { "Content-Type": "application/json" } });
  });
  return seen;
}

function fakeStore(initial: unknown | null) {
  const state = { value: initial, writes: [] as unknown[], locks: 0 };
  return {
    state,
    store: {
      async read() {
        return state.value;
      },
      async write(v: unknown) {
        state.value = v;
        state.writes.push(v);
      },
      async withLock<T>(fn: () => Promise<T>) {
        state.locks++;
        return fn();
      },
    },
  };
}

afterEach(() => vi.unstubAllGlobals());

describe("hosted adapter", () => {
  it("HOSTED has a valid shape and every variable is documented", () => {
    expect(HOSTED.slug).toBe("douano");
    expect(HOSTED.kind).toBe("account");
    expect(HOSTED.hostable).toBe(true);
    expect(HOSTED.credentialVars.length).toBeGreaterThan(0);
    const all = [...HOSTED.credentialVars, ...(HOSTED.hostVars ?? []), ...(HOSTED.requiredAnyOf ?? []).flat()];
    for (const v of all) expect(ENV_EXAMPLE).toMatch(new RegExp(`^${v}=`, "m"));
    for (const v of (HOSTED.requiredAnyOf ?? []).flat()) expect(HOSTED.credentialVars).toContain(v);
    for (const banned of ["MCP_ACCESS_KEY", "PORT", "PUBLIC_URL", "TOKEN_DIR", "DOUANO_ALLOW_WRITE"]) {
      expect(HOSTED.credentialVars).not.toContain(banned);
    }
    expect(typeof HOSTED.oauth?.authorizeUrl).toBe("function");
    expect(typeof HOSTED.oauth?.exchangeCode).toBe("function");
  });

  it("lists no write tool even when env sets DOUANO_ALLOW_WRITE=1", async () => {
    const server = createHostedServer(
      { DOUANO_BASE_URL: "https://a.douano.com", DOUANO_ACCESS_TOKEN: "tok", DOUANO_ALLOW_WRITE: "1" },
      { allowWrite: false }
    );
    const client = await connect(server);
    const { tools } = await client.listTools();
    expect(tools.length).toBeGreaterThan(0);
    const all = registerTools(new Server({ name: "x", version: "t" }), makeClient(mockFetch({}).impl, { allowWrite: true }));
    const readOnly = registerTools(new Server({ name: "x", version: "t" }), makeClient(mockFetch({}).impl));
    const writes = all.filter((n) => !readOnly.includes(n));
    expect(writes.length).toBeGreaterThan(0);
    for (const t of tools) {
      expect(writes).not.toContain(t.name);
      expect(t.description?.startsWith("Writes:")).toBe(false);
    }
  });

  it("two servers with different credentials send their own token to their own company", async () => {
    const seen = stubFetch(() => ({ result: { data: [] } }));
    const a = await connect(createHostedServer({ DOUANO_BASE_URL: "https://a.douano.com", DOUANO_ACCESS_TOKEN: "tok-a" }, { allowWrite: false }));
    const b = await connect(createHostedServer({ DOUANO_BASE_URL: "https://b.douano.com", DOUANO_ACCESS_TOKEN: "tok-b" }, { allowWrite: false }));
    await a.callTool({ name: "douano_search_companies", arguments: {} });
    await b.callTool({ name: "douano_search_companies", arguments: {} });
    await a.callTool({ name: "douano_search_companies", arguments: {} });
    expect(seen.map((s) => [new URL(s.url).host, s.auth])).toEqual([
      ["a.douano.com", "Bearer tok-a"],
      ["b.douano.com", "Bearer tok-b"],
      ["a.douano.com", "Bearer tok-a"],
    ]);
  });

  it("fails clearly without an access token or token store", () => {
    expect(() => createHostedServer({ DOUANO_BASE_URL: "https://a.douano.com" }, { allowWrite: false })).toThrow(/access token/i);
  });

  it("with a token store, a rotated refresh token is written to the store under the lock", async () => {
    const seen = stubFetch((url) =>
      url.pathname === "/oauth/token"
        ? { access_token: "access-2", refresh_token: "refresh-2", expires_in: 3600 }
        : { result: { data: [] } }
    );
    const { store, state } = fakeStore({ access_token: "old", refresh_token: "refresh-1", expires_at: Date.now() - 1000 });
    const env = { DOUANO_BASE_URL: "https://a.douano.com", DOUANO_CLIENT_ID: "cid", DOUANO_CLIENT_SECRET: "sec" };
    const client = await connect(createHostedServer(env, { allowWrite: false, tokenStore: store }));
    const res: any = await client.callTool({ name: "douano_search_companies", arguments: {} });
    expect(res.isError).toBeFalsy();
    expect(seen[0].body).toMatchObject({ grant_type: "refresh_token", refresh_token: "refresh-1", client_id: "cid", client_secret: "sec" });
    expect(seen[1].auth).toBe("Bearer access-2");
    expect(state.locks).toBe(1);
    expect(state.writes).toHaveLength(1);
    expect(state.value).toMatchObject({ access_token: "access-2", refresh_token: "refresh-2" });
  });

  it("seeds an empty store from DOUANO_REFRESH_TOKEN", async () => {
    const seen = stubFetch((url) =>
      url.pathname === "/oauth/token" ? { access_token: "access-9", refresh_token: "refresh-9", expires_in: 3600 } : { result: {} }
    );
    const { store, state } = fakeStore(null);
    const env = { DOUANO_BASE_URL: "https://a.douano.com", DOUANO_CLIENT_ID: "cid", DOUANO_CLIENT_SECRET: "sec", DOUANO_REFRESH_TOKEN: "seed" };
    const client = await connect(createHostedServer(env, { allowWrite: false, tokenStore: store }));
    await client.callTool({ name: "douano_search_companies", arguments: {} });
    expect(seen[0].body).toMatchObject({ grant_type: "refresh_token", refresh_token: "seed" });
    expect(state.value).toMatchObject({ access_token: "access-9", refresh_token: "refresh-9" });
  });

  it("oauth.authorizeUrl and exchangeCode use the company's own Douano address", async () => {
    const env = { DOUANO_BASE_URL: "https://a.douano.com", DOUANO_CLIENT_ID: "cid", DOUANO_CLIENT_SECRET: "sec" };
    const u = new URL(HOSTED.oauth!.authorizeUrl(env, "st", "https://mcp.vandam.ai/oauth/callback"));
    expect(u.origin + u.pathname).toBe("https://a.douano.com/authorize");
    expect(u.searchParams.get("client_id")).toBe("cid");
    expect(u.searchParams.get("state")).toBe("st");
    expect(u.searchParams.get("redirect_uri")).toBe("https://mcp.vandam.ai/oauth/callback");
    const seen = stubFetch(() => ({ access_token: "a1", refresh_token: "r1", expires_in: 3600 }));
    const tokens: any = await HOSTED.oauth!.exchangeCode(env, "the-code", "https://mcp.vandam.ai/oauth/callback");
    expect(seen[0].url).toBe("https://a.douano.com/oauth/token");
    expect(seen[0].body).toMatchObject({ grant_type: "authorization_code", code: "the-code" });
    expect(tokens).toMatchObject({ access_token: "a1", refresh_token: "r1" });
    expect(typeof tokens.expires_at).toBe("number");
  });
});
