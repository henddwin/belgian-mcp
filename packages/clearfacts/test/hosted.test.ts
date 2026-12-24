import fs from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { HOSTED, createHostedServer } from "../src/hosted.js";
import { fakeApi } from "./fake.js";

const ENV_EXAMPLE = fs.readFileSync(new URL("../.env.example", import.meta.url), "utf8");
const USER = () => ({ sub: "1", username: "acme", email: "info@acme.example" });

async function connect(server: McpServer) {
  const [a, b] = InMemoryTransport.createLinkedPair();
  const c = new Client({ name: "test", version: "0.0.0" });
  await server.connect(a);
  await c.connect(b);
  return c;
}

function fakeStore(initial: unknown) {
  const writes: unknown[] = [];
  let value = initial;
  let locks = 0;
  return {
    writes,
    get locks() {
      return locks;
    },
    store: {
      read: async () => value,
      write: async (v: unknown) => {
        value = v;
        writes.push(v);
      },
      withLock: async <T>(fn: () => Promise<T>) => {
        locks++;
        return fn();
      },
    },
  };
}

afterEach(() => vi.unstubAllGlobals());

describe("hosted adapter", () => {
  it("exports a valid HOSTED spec whose variables are documented", () => {
    expect(HOSTED.slug).toBe("clearfacts");
    expect(HOSTED.kind).toBe("account");
    expect(HOSTED.hostable).toBe(true);
    const vars = [...HOSTED.credentialVars, ...(HOSTED.hostVars ?? []), ...(HOSTED.requiredAnyOf ?? []).flat()];
    for (const v of vars) expect(ENV_EXAMPLE).toMatch(new RegExp(`^${v}=`, "m"));
    for (const v of HOSTED.credentialVars) {
      expect(v).not.toMatch(/ALLOW_WRITE|^MCP_ACCESS_KEY$|^PORT$|^PUBLIC_URL$|^TOKEN_DIR$/);
    }
    for (const g of HOSTED.requiredAnyOf ?? []) for (const v of g) expect(HOSTED.credentialVars).toContain(v);
    expect(typeof HOSTED.oauth?.authorizeUrl).toBe("function");
    expect(typeof HOSTED.oauth?.exchangeCode).toBe("function");
  });

  it("registers no write tool even when CLEARFACTS_ALLOW_WRITE=1", async () => {
    const c = await connect(
      createHostedServer({ CLEARFACTS_ACCESS_TOKEN: "t".repeat(80), CLEARFACTS_ALLOW_WRITE: "1" }, { allowWrite: false }),
    );
    const { tools } = await c.listTools();
    expect(tools.length).toBeGreaterThan(5);
    expect(tools.some((t) => t.description?.startsWith("Writes:"))).toBe(false);
    expect(tools.every((t) => t.annotations?.readOnlyHint === true)).toBe(true);
    expect(tools.map((t) => t.name)).not.toContain("clearfacts_upload_document");
  });

  it("fails clearly without a token or store", () => {
    expect(() => createHostedServer({}, { allowWrite: false })).toThrow(/X-Clearfacts-Access-Token/);
  });

  it("keeps two callers apart: each request carries its own token", async () => {
    const api = fakeApi({ userinfo: USER });
    vi.stubGlobal("fetch", api.fetch);
    const a = await connect(createHostedServer({ CLEARFACTS_ACCESS_TOKEN: "token-a" }, { allowWrite: false }));
    const b = await connect(createHostedServer({ CLEARFACTS_ACCESS_TOKEN: "token-b" }, { allowWrite: false }));
    await a.callTool({ name: "clearfacts_get_current_user", arguments: {} });
    await b.callTool({ name: "clearfacts_get_current_user", arguments: {} });
    await a.callTool({ name: "clearfacts_get_current_user", arguments: {} });
    expect(api.calls.map((c) => c.auth)).toEqual(["Bearer token-a", "Bearer token-b", "Bearer token-a"]);
  });

  it("saves the rotated refresh token to the host's store under its lock", async () => {
    const api = fakeApi({
      "oauth:refresh": () => ({ access_token: "access-2", refresh_token: "refresh-2", expires_in: 3600 }),
      userinfo: USER,
    });
    vi.stubGlobal("fetch", api.fetch);
    const s = fakeStore({ access_token: "old", refresh_token: "refresh-1", expires_at: 0 });
    const env = { CLEARFACTS_CLIENT_ID: "cid", CLEARFACTS_CLIENT_SECRET: "secret" };
    const c = await connect(createHostedServer(env, { allowWrite: false, tokenStore: s.store }));
    const out = await c.callTool({ name: "clearfacts_get_current_user", arguments: {} });
    expect(out.isError).toBeFalsy();
    const refresh = api.calls.find((x) => x.key === "oauth:refresh")!;
    expect(refresh.form).toMatchObject({ refresh_token: "refresh-1", client_id: "cid", client_secret: "secret" });
    expect(s.writes).toHaveLength(1);
    expect(s.writes[0]).toMatchObject({ access_token: "access-2", refresh_token: "refresh-2" });
    expect(s.locks).toBeGreaterThan(0);
    expect(api.calls.find((x) => x.key === "userinfo")!.auth).toBe("Bearer access-2");
  });

  it("seeds from CLEARFACTS_REFRESH_TOKEN only when the store is empty", async () => {
    const api = fakeApi({
      "oauth:refresh": (form: any) => ({ access_token: `a-${form.refresh_token}`, refresh_token: "rotated", expires_in: 3600 }),
      userinfo: USER,
    });
    vi.stubGlobal("fetch", api.fetch);
    const s = fakeStore(null);
    const env = { CLEARFACTS_CLIENT_ID: "cid", CLEARFACTS_CLIENT_SECRET: "secret", CLEARFACTS_REFRESH_TOKEN: "seed" };
    const c = await connect(createHostedServer(env, { allowWrite: false, tokenStore: s.store }));
    await c.callTool({ name: "clearfacts_get_current_user", arguments: {} });
    expect(api.calls[0].form?.refresh_token).toBe("seed");
    expect(s.writes[0]).toMatchObject({ refresh_token: "rotated" });

    // the store now holds a token, so the seed is ignored on the next build
    const c2 = await connect(createHostedServer(env, { allowWrite: false, tokenStore: s.store }));
    await c2.callTool({ name: "clearfacts_get_current_user", arguments: {} });
    expect(api.calls.filter((x) => x.key === "oauth:refresh")).toHaveLength(1);
  });

  it("runs the connect flow with the host's OAuth app", async () => {
    const env = { CLEARFACTS_CLIENT_ID: "cid", CLEARFACTS_CLIENT_SECRET: "secret", CLEARFACTS_LOGIN_URL: "https://acme.clearfacts.be" };
    const url = new URL(HOSTED.oauth!.authorizeUrl(env, "st4te", "https://mcp.vandam.ai/cb"));
    expect(url.origin).toBe("https://acme.clearfacts.be");
    expect(url.searchParams.get("client_id")).toBe("cid");
    expect(url.searchParams.get("state")).toBe("st4te");
    expect(url.searchParams.get("redirect_uri")).toBe("https://mcp.vandam.ai/cb");
    expect(url.searchParams.get("scope")).toContain("offline_access");
    expect(url.searchParams.get("scope")).not.toContain("upload_document");

    const api = fakeApi({ "oauth:token": () => ({ access_token: "a1", refresh_token: "r1", expires_in: 3600 }) });
    vi.stubGlobal("fetch", api.fetch);
    const tokens = await HOSTED.oauth!.exchangeCode(env, "the-code", "https://mcp.vandam.ai/cb");
    expect(tokens).toMatchObject({ access_token: "a1", refresh_token: "r1" });
    expect(api.calls[0].url).toBe("https://acme.clearfacts.be/oauth2-server/token");
    expect(api.calls[0].form).toMatchObject({ code: "the-code", redirect_uri: "https://mcp.vandam.ai/cb", grant_type: "authorization_code" });
  });
});
