import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { HOSTED, createHostedServer } from "../src/hosted.js";
import { ME, fakeApi } from "./fake.js";

const WRITE_TOOLS = ["exact_online_create_account", "exact_online_create_sales_invoice"];

async function connect(env: Record<string, string | undefined>, tokenStore?: Parameters<typeof createHostedServer>[1]["tokenStore"]) {
  const server = createHostedServer(env, { allowWrite: false, tokenStore });
  const [a, b] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "test", version: "0.0.0" });
  await server.connect(a);
  await client.connect(b);
  return client;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("HOSTED", () => {
  it("has a valid shape and every variable is documented", () => {
    expect(HOSTED.slug).toBe("exact-online");
    expect(HOSTED.kind).toBe("account");
    expect(HOSTED.hostable).toBe(true);
    expect(typeof HOSTED.oauth?.authorizeUrl).toBe("function");
    expect(typeof HOSTED.oauth?.exchangeCode).toBe("function");
    const example = fs.readFileSync(path.join(__dirname, "..", ".env.example"), "utf8");
    const all = [...HOSTED.credentialVars, ...(HOSTED.hostVars ?? []), ...(HOSTED.requiredAnyOf ?? []).flat()];
    for (const v of all) expect(example, v).toMatch(new RegExp(`^${v}=`, "m"));
    for (const v of HOSTED.credentialVars) {
      expect(v).not.toMatch(/ALLOW_WRITE|MCP_ACCESS_KEY|^PORT$|PUBLIC_URL|TOKEN_DIR/);
    }
  });

  it("builds the authorize URL on the chosen Exact host", () => {
    const url = new URL(HOSTED.oauth!.authorizeUrl({ EXACT_ONLINE_CLIENT_ID: "app-1" }, "st", "https://mcp.vandam.ai/cb"));
    expect(url.origin + url.pathname).toBe("https://start.exactonline.be/api/oauth2/auth");
    expect(url.searchParams.get("client_id")).toBe("app-1");
    expect(url.searchParams.get("state")).toBe("st");
    expect(url.searchParams.get("redirect_uri")).toBe("https://mcp.vandam.ai/cb");
  });

  it("exchanges a code and returns the token set", async () => {
    const api = fakeApi({ "oauth:token": () => ({ access_token: "a", refresh_token: "r", expires_in: 600 }) });
    vi.stubGlobal("fetch", api.fetch);
    const t: any = await HOSTED.oauth!.exchangeCode(
      { EXACT_ONLINE_CLIENT_ID: "id", EXACT_ONLINE_CLIENT_SECRET: "sec" },
      "code-1",
      "https://mcp.vandam.ai/cb",
    );
    expect(t.access_token).toBe("a");
    expect(t.refresh_token).toBe("r");
    expect(api.calls[0].body).toMatchObject({ grant_type: "authorization_code", code: "code-1", client_secret: "sec" });
  });

  it("refuses a base URL that is not an Exact host", () => {
    expect(() =>
      createHostedServer({ EXACT_ONLINE_ACCESS_TOKEN: "t", EXACT_ONLINE_BASE_URL: "https://evil.example.com" }, { allowWrite: false }),
    ).toThrow(/Exact Online host/);
  });

  it("refuses to run without an access token or token store", () => {
    expect(() => createHostedServer({ EXACT_ONLINE_REFRESH_TOKEN: "r" }, { allowWrite: false })).toThrow(/access token/);
  });
});

describe("createHostedServer", () => {
  it("never lists write tools, even with EXACT_ONLINE_ALLOW_WRITE=1", async () => {
    const mcp = await connect({ EXACT_ONLINE_ACCESS_TOKEN: "t", EXACT_ONLINE_ALLOW_WRITE: "1" });
    const names = (await mcp.listTools()).tools.map((t) => t.name);
    expect(names.length).toBeGreaterThan(5);
    for (const w of WRITE_TOOLS) expect(names).not.toContain(w);
  });

  it("sends each caller's own access token upstream", async () => {
    const api = fakeApi({ "current/Me": () => ME });
    vi.stubGlobal("fetch", api.fetch);
    const one = await connect({ EXACT_ONLINE_ACCESS_TOKEN: "token-one" });
    const two = await connect({ EXACT_ONLINE_ACCESS_TOKEN: "token-two" });
    await one.callTool({ name: "exact_online_get_current_user", arguments: {} });
    await two.callTool({ name: "exact_online_get_current_user", arguments: {} });
    await one.callTool({ name: "exact_online_get_current_user", arguments: {} });
    expect(api.calls.map((c) => c.auth)).toEqual(["Bearer token-one", "Bearer token-two", "Bearer token-one"]);
  });

  it("does not try to refresh a caller's access token", async () => {
    const api = fakeApi({ "current/Me": () => ({ __reply: true, status: 401, body: {}, headers: {} }) });
    vi.stubGlobal("fetch", api.fetch);
    const mcp = await connect({ EXACT_ONLINE_ACCESS_TOKEN: "stale" });
    const res: any = await mcp.callTool({ name: "exact_online_get_current_user", arguments: {} });
    expect(res.isError).toBe(true);
    expect(api.calls.some((c) => c.path.startsWith("oauth:"))).toBe(false);
  });

  it("writes a rotated refresh token to the host's token store under its lock", async () => {
    const api = fakeApi({
      "oauth:token": () => ({ access_token: "access-2", refresh_token: "refresh-2", expires_in: 600 }),
      "current/Me": () => ME,
    });
    vi.stubGlobal("fetch", api.fetch);
    let value: unknown = { access_token: "access-1", refresh_token: "refresh-1", expires_at: 0 };
    let locked = false;
    const writes: unknown[] = [];
    const store = {
      read: async () => value,
      write: async (v: unknown) => {
        expect(locked).toBe(true);
        writes.push(v);
        value = v;
      },
      withLock: async <T>(fn: () => Promise<T>) => {
        locked = true;
        try {
          return await fn();
        } finally {
          locked = false;
        }
      },
    };
    const mcp = await connect({ EXACT_ONLINE_CLIENT_ID: "id", EXACT_ONLINE_CLIENT_SECRET: "sec" }, store);
    const res: any = await mcp.callTool({ name: "exact_online_get_current_user", arguments: {} });
    expect(res.isError).toBeFalsy();
    expect(writes).toHaveLength(1);
    expect(writes[0]).toMatchObject({ access_token: "access-2", refresh_token: "refresh-2" });
    expect(api.calls.find((c) => c.path === "oauth:token")?.body).toMatchObject({ grant_type: "refresh_token", refresh_token: "refresh-1" });
    expect(api.calls.find((c) => c.path === "current/Me")?.auth).toBe("Bearer access-2");
  });

  it("seeds from EXACT_ONLINE_REFRESH_TOKEN only when the store is empty", async () => {
    const api = fakeApi({
      "oauth:token": () => ({ access_token: "access-9", refresh_token: "refresh-9", expires_in: 600 }),
      "current/Me": () => ME,
    });
    vi.stubGlobal("fetch", api.fetch);
    let value: unknown = null;
    const store = {
      read: async () => value,
      write: async (v: unknown) => {
        value = v;
      },
      withLock: <T>(fn: () => Promise<T>) => fn(),
    };
    const mcp = await connect(
      { EXACT_ONLINE_CLIENT_ID: "id", EXACT_ONLINE_CLIENT_SECRET: "sec", EXACT_ONLINE_REFRESH_TOKEN: "seed" },
      store,
    );
    await mcp.callTool({ name: "exact_online_get_current_user", arguments: {} });
    expect(api.calls.find((c) => c.path === "oauth:token")?.body).toMatchObject({ refresh_token: "seed" });
    expect(value).toMatchObject({ refresh_token: "refresh-9" });
  });
});
