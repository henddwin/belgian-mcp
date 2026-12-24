import fs from "node:fs";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { afterEach, describe, expect, it, vi } from "vitest";
import { HOSTED, createHostedServer, type Env, type HostedTokenStore } from "../src/hosted.js";
import { ENDPOINTS, LightspeedClient, MemoryTokenStore } from "../src/client.js";
import { TOOL_SPECS, allToolSpecs } from "../src/tools.js";

async function connect(env: Env, tokenStore?: HostedTokenStore) {
  const server = createHostedServer(env, { allowWrite: false, tokenStore });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(a);
  const mcp = new Client({ name: "test", version: "0" });
  await mcp.connect(b);
  return mcp;
}

interface Seen {
  url: string;
  body: string;
  auth?: string;
}

const TOKEN_URL = `${ENDPOINTS.production.auth}/token`;

function stubFetch() {
  const seen: Seen[] = [];
  let n = 0;
  vi.stubGlobal("fetch", async (input: string | URL, init?: RequestInit) => {
    const url = String(input);
    const body = init?.body === undefined ? "" : String(init.body);
    const headers = (init?.headers ?? {}) as Record<string, string>;
    seen.push({ url, body, auth: headers.Authorization });
    if (url === TOKEN_URL) {
      n++;
      return new Response(
        JSON.stringify({ access_token: `fresh-access-${n}`, refresh_token: `rotated-refresh-${n}`, expires_in: 1500, scope: "financial-api items" }),
        { status: 200 },
      );
    }
    return new Response(JSON.stringify({ _embedded: { businessList: [{ businessId: 1, businessName: "Bistro", businessLocations: [] }] } }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  });
  return seen;
}

function fakeStore(initial: unknown = null) {
  const state = { value: initial, writes: [] as unknown[], locks: 0 };
  const store: HostedTokenStore = {
    read: async () => state.value,
    write: async (v) => {
      state.value = v;
      state.writes.push(v);
    },
    withLock: async (fn) => {
      state.locks++;
      return fn();
    },
  };
  return { store, state };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("HOSTED", () => {
  it("has a valid shape and documented variables", () => {
    expect(HOSTED.slug).toBe("lightspeed");
    expect(HOSTED.kind).toBe("account");
    expect(HOSTED.hostable).toBe(true);
    expect(typeof HOSTED.oauth?.authorizeUrl).toBe("function");
    expect(typeof HOSTED.oauth?.exchangeCode).toBe("function");
    const example = fs.readFileSync(new URL("../.env.example", import.meta.url), "utf8");
    const vars = [...HOSTED.credentialVars, ...(HOSTED.hostVars ?? []), ...(HOSTED.requiredAnyOf ?? []).flat()];
    for (const v of vars) expect(example).toMatch(new RegExp(`^${v}=`, "m"));
    for (const group of HOSTED.requiredAnyOf ?? []) for (const v of group) expect(HOSTED.credentialVars).toContain(v);
    for (const bad of ["MCP_ACCESS_KEY", "PORT", "PUBLIC_URL", "TOKEN_DIR", "LIGHTSPEED_ALLOW_WRITE"]) {
      expect(HOSTED.credentialVars).not.toContain(bad);
    }
  });

  it("builds the login link and exchanges the code with the merchant's own API client", async () => {
    const seen = stubFetch();
    const env = { LIGHTSPEED_CLIENT_ID: "cid", LIGHTSPEED_CLIENT_SECRET: "sec" };
    const link = new URL(HOSTED.oauth!.authorizeUrl(env, "st", "https://mcp.vandam.ai/oauth/callback"));
    expect(link.origin + link.pathname).toBe(`${ENDPOINTS.production.auth}/auth`);
    expect(link.searchParams.get("client_id")).toBe("cid");
    expect(link.searchParams.get("state")).toBe("st");
    expect(link.searchParams.get("redirect_uri")).toBe("https://mcp.vandam.ai/oauth/callback");
    const tokens: any = await HOSTED.oauth!.exchangeCode(env, "the-code", "https://mcp.vandam.ai/oauth/callback");
    expect(tokens).toMatchObject({ access_token: "fresh-access-1", refresh_token: "rotated-refresh-1" });
    expect(seen[0].auth).toBe(`Basic ${Buffer.from("cid:sec").toString("base64")}`);
    expect(new URLSearchParams(seen[0].body).get("code")).toBe("the-code");
  });
});

describe("createHostedServer", () => {
  it("registers no write tool even when env turns writes on", async () => {
    stubFetch();
    const mcp = await connect({ LIGHTSPEED_ACCESS_TOKEN: "tok", LIGHTSPEED_ALLOW_WRITE: "1" });
    const { tools } = await mcp.listTools();
    allToolSpecs(new LightspeedClient({ clientId: "x", clientSecret: "y", store: new MemoryTokenStore() }));
    const writeNames = TOOL_SPECS.filter((t) => t.write).map((t) => t.name);
    expect(writeNames.length).toBeGreaterThan(0);
    expect(tools.length).toBeGreaterThan(0);
    for (const t of tools) expect(writeNames).not.toContain(t.name);
  });

  it("refuses to build without an access token or a token store", () => {
    expect(() => createHostedServer({ LIGHTSPEED_REFRESH_TOKEN: "r" }, { allowWrite: false })).toThrow(/X-Lightspeed-Access-Token/);
  });

  it("keeps each caller's access token and environment apart", async () => {
    const seen = stubFetch();
    const one = await connect({ LIGHTSPEED_ACCESS_TOKEN: "alice-token" });
    const two = await connect({ LIGHTSPEED_ACCESS_TOKEN: "bob-token", LIGHTSPEED_ENV: "trial" });
    const r1: any = await one.callTool({ name: "lightspeed_list_businesses", arguments: {} });
    const r2: any = await two.callTool({ name: "lightspeed_list_businesses", arguments: {} });
    expect(r1.isError).toBeFalsy();
    expect(r2.isError).toBeFalsy();
    const prod = seen.filter((s) => s.url.startsWith(ENDPOINTS.production.api));
    const trial = seen.filter((s) => s.url.startsWith(ENDPOINTS.trial.api));
    expect(prod.length).toBe(1);
    expect(trial.length).toBe(1);
    expect(prod[0].auth).toBe("Bearer alice-token");
    expect(trial[0].auth).toBe("Bearer bob-token");
  });

  it("never reads process.env", async () => {
    stubFetch();
    vi.stubEnv("LIGHTSPEED_ACCESS_TOKEN", "from-process-env");
    expect(() => createHostedServer({}, { allowWrite: false })).toThrow(/needs an access token/);
    vi.unstubAllEnvs();
  });

  it("seeds from LIGHTSPEED_REFRESH_TOKEN and writes the rotated token to the store under its lock", async () => {
    const seen = stubFetch();
    const { store, state } = fakeStore();
    const mcp = await connect(
      { LIGHTSPEED_CLIENT_ID: "cid", LIGHTSPEED_CLIENT_SECRET: "sec", LIGHTSPEED_REFRESH_TOKEN: "seed-refresh" },
      store,
    );
    const r: any = await mcp.callTool({ name: "lightspeed_list_businesses", arguments: {} });
    expect(r.isError).toBeFalsy();
    const grant = seen.find((s) => s.url === TOKEN_URL)!;
    expect(new URLSearchParams(grant.body).get("refresh_token")).toBe("seed-refresh");
    expect(state.locks).toBeGreaterThan(0);
    expect(state.writes).toHaveLength(1);
    expect(state.value).toMatchObject({ access_token: "fresh-access-1", refresh_token: "rotated-refresh-1" });
    const api = seen.find((s) => s.url.startsWith(ENDPOINTS.production.api))!;
    expect(api.auth).toBe("Bearer fresh-access-1");
  });

  it("uses the stored token set over the seed and rotates it when expired", async () => {
    const seen = stubFetch();
    const { store, state } = fakeStore({ access_token: "old", refresh_token: "stored-refresh", expires_at: 0 });
    const mcp = await connect(
      { LIGHTSPEED_CLIENT_ID: "cid", LIGHTSPEED_CLIENT_SECRET: "sec", LIGHTSPEED_REFRESH_TOKEN: "seed-refresh" },
      store,
    );
    await mcp.callTool({ name: "lightspeed_list_businesses", arguments: {} });
    const grant = seen.find((s) => s.url === TOKEN_URL)!;
    expect(new URLSearchParams(grant.body).get("refresh_token")).toBe("stored-refresh");
    expect((state.value as any).refresh_token).toBe("rotated-refresh-1");
  });
});
