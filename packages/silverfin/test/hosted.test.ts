import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { HOSTED, createHostedServer } from "../src/hosted.js";
import { FIRM, fakeApi, reply } from "./fake.js";

const WRITE_TOOLS = ["silverfin_add_remark_comment", "silverfin_create_adjustment", "silverfin_create_remark", "silverfin_set_remark_done"];
const ME = { "GET /user/firm": () => ({ id: Number(FIRM), name: "Firm" }), "GET /user": () => ({ id: 1, name: "Ann" }) };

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
    expect(HOSTED.slug).toBe("silverfin");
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

  it("builds the authorize URL with read scopes and the firm pre-selected", () => {
    const url = new URL(
      HOSTED.oauth!.authorizeUrl({ SILVERFIN_CLIENT_ID: "app-1", SILVERFIN_FIRM_ID: FIRM }, "st", "https://mcp.vandam.ai/oauth/callback"),
    );
    expect(url.origin + url.pathname).toBe(`https://connect.getsilverfin.com/f/${FIRM}/oauth/authorize`);
    expect(url.searchParams.get("client_id")).toBe("app-1");
    expect(url.searchParams.get("state")).toBe("st");
    expect(url.searchParams.get("redirect_uri")).toBe("https://mcp.vandam.ai/oauth/callback");
    expect(url.searchParams.get("scope")).not.toMatch(/write/);
  });

  it("exchanges a code and returns the token set", async () => {
    const api = fakeApi({ "POST oauth:token": () => ({ access_token: "a", refresh_token: "r", expires_in: 7200 }) });
    vi.stubGlobal("fetch", api.fetch);
    const t: any = await HOSTED.oauth!.exchangeCode(
      { SILVERFIN_CLIENT_ID: "id", SILVERFIN_CLIENT_SECRET: "sec", SILVERFIN_FIRM_ID: FIRM },
      "code-1",
      "https://mcp.vandam.ai/oauth/callback",
    );
    expect(t).toMatchObject({ access_token: "a", refresh_token: "r", firm_id: FIRM });
    expect(api.calls[0].url).toContain(`https://connect.getsilverfin.com/f/${FIRM}/oauth/token`);
    expect(api.calls[0].query).toMatchObject({ grant_type: "authorization_code", code: "code-1", client_secret: "sec" });
  });

  it("needs the firm id to exchange a code", async () => {
    await expect(HOSTED.oauth!.exchangeCode({ SILVERFIN_CLIENT_ID: "id" }, "c", "https://x")).rejects.toThrow(/SILVERFIN_FIRM_ID/);
  });

  it("refuses hosts that are not Silverfin", () => {
    expect(() =>
      createHostedServer(
        { SILVERFIN_ACCESS_TOKEN: "t", SILVERFIN_FIRM_ID: FIRM, SILVERFIN_BASE_URL: "https://evil.example.com" },
        { allowWrite: false },
      ),
    ).toThrow(/Silverfin host/);
  });

  it("refuses to run without an access token and firm id, or a token store", () => {
    expect(() => createHostedServer({ SILVERFIN_REFRESH_TOKEN: "r", SILVERFIN_FIRM_ID: FIRM }, { allowWrite: false })).toThrow(/access token/);
    expect(() => createHostedServer({ SILVERFIN_ACCESS_TOKEN: "t" }, { allowWrite: false })).toThrow(/firm id/);
  });
});

describe("createHostedServer", () => {
  it("never lists write tools, even with SILVERFIN_ALLOW_WRITE=1", async () => {
    const mcp = await connect({ SILVERFIN_ACCESS_TOKEN: "t", SILVERFIN_FIRM_ID: FIRM, SILVERFIN_ALLOW_WRITE: "1" });
    const names = (await mcp.listTools()).tools.map((t) => t.name);
    expect(names.length).toBeGreaterThan(5);
    for (const w of WRITE_TOOLS) expect(names).not.toContain(w);
  });

  it("sends each caller's own access token upstream", async () => {
    const api = fakeApi(ME);
    vi.stubGlobal("fetch", api.fetch);
    const one = await connect({ SILVERFIN_ACCESS_TOKEN: "token-one", SILVERFIN_FIRM_ID: FIRM });
    const two = await connect({ SILVERFIN_ACCESS_TOKEN: "token-two", SILVERFIN_FIRM_ID: FIRM });
    await one.callTool({ name: "silverfin_get_current_user", arguments: {} });
    await two.callTool({ name: "silverfin_get_current_user", arguments: {} });
    const auths = api.calls.map((c) => `${c.path} ${c.auth}`);
    expect(auths).toEqual([
      "/user/firm Bearer token-one",
      "/user Bearer token-one",
      "/user/firm Bearer token-two",
      "/user Bearer token-two",
    ]);
  });

  it("does not try to refresh a caller's access token", async () => {
    const api = fakeApi({ "GET /user/firm": () => reply(401, { error: "expired" }) });
    vi.stubGlobal("fetch", api.fetch);
    const mcp = await connect({ SILVERFIN_ACCESS_TOKEN: "stale", SILVERFIN_FIRM_ID: FIRM });
    const res: any = await mcp.callTool({ name: "silverfin_get_current_user", arguments: {} });
    expect(res.isError).toBe(true);
    expect(api.calls.some((c) => c.path === "oauth:token")).toBe(false);
  });

  it("writes a rotated refresh token to the host's token store under its lock", async () => {
    const api = fakeApi({
      "POST oauth:token": () => ({ access_token: "access-2", refresh_token: "refresh-2", expires_in: 7200 }),
      ...ME,
    });
    vi.stubGlobal("fetch", api.fetch);
    let value: unknown = { access_token: "access-1", refresh_token: "refresh-1", expires_at: 0, firm_id: FIRM };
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
    const mcp = await connect({ SILVERFIN_CLIENT_ID: "id", SILVERFIN_CLIENT_SECRET: "sec" }, store);
    const res: any = await mcp.callTool({ name: "silverfin_get_current_user", arguments: {} });
    expect(res.isError).toBeFalsy();
    expect(writes).toHaveLength(1);
    expect(writes[0]).toMatchObject({ access_token: "access-2", refresh_token: "refresh-2", firm_id: FIRM });
    expect(api.calls.find((c) => c.path === "oauth:token")?.query).toMatchObject({ grant_type: "refresh_token", refresh_token: "refresh-1" });
    expect(api.calls.find((c) => c.path === "/user")?.auth).toBe("Bearer access-2");
  });

  it("seeds from SILVERFIN_REFRESH_TOKEN only when the store is empty", async () => {
    const api = fakeApi({
      "POST oauth:token": () => ({ access_token: "access-9", refresh_token: "refresh-9", expires_in: 7200 }),
      ...ME,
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
      { SILVERFIN_CLIENT_ID: "id", SILVERFIN_CLIENT_SECRET: "sec", SILVERFIN_REFRESH_TOKEN: "seed", SILVERFIN_FIRM_ID: FIRM },
      store,
    );
    const res: any = await mcp.callTool({ name: "silverfin_get_current_user", arguments: {} });
    expect(res.isError).toBeFalsy();
    expect(api.calls.find((c) => c.path === "oauth:token")?.query).toMatchObject({ refresh_token: "seed" });
    expect(value).toMatchObject({ refresh_token: "refresh-9", firm_id: FIRM });
  });
});
