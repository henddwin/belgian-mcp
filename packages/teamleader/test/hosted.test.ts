import fs from "node:fs";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { afterEach, describe, expect, it, vi } from "vitest";
import { HOSTED, createHostedServer } from "../src/hosted.js";
import { allToolSpecs } from "../src/tools.js";
import { makeClient } from "./fake.js";

type Env = Record<string, string | undefined>;

async function connect(env: Env, tokenStore?: Parameters<typeof createHostedServer>[1]["tokenStore"]) {
  const server = createHostedServer(env, { allowWrite: false, tokenStore });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(a);
  const mcp = new Client({ name: "test", version: "0" });
  await mcp.connect(b);
  return mcp;
}

interface Seen {
  url: string;
  auth?: string;
  body: string;
}

function stubFetch(handler: (url: string, body: string) => unknown) {
  const seen: Seen[] = [];
  vi.stubGlobal("fetch", async (input: string | URL, init?: RequestInit) => {
    const url = String(input);
    const body = String(init?.body ?? "");
    seen.push({ url, body, auth: (init?.headers as Record<string, string> | undefined)?.Authorization });
    return new Response(JSON.stringify(handler(url, body)), { status: 200, headers: { "Content-Type": "application/json" } });
  });
  return seen;
}

const me = { data: { id: "u1", first_name: "Ann", last_name: "Peeters", email: "ann@example.be" } };

afterEach(() => vi.unstubAllGlobals());

describe("HOSTED", () => {
  it("has a valid shape and every variable is documented", () => {
    expect(HOSTED.slug).toBe("teamleader");
    expect(HOSTED.kind).toBe("account");
    expect(HOSTED.hostable).toBe(true);
    expect(typeof HOSTED.oauth?.authorizeUrl).toBe("function");
    expect(typeof HOSTED.oauth?.exchangeCode).toBe("function");
    const example = fs.readFileSync(new URL("../.env.example", import.meta.url), "utf8");
    const vars = [...HOSTED.credentialVars, ...(HOSTED.hostVars ?? []), ...(HOSTED.requiredAnyOf ?? []).flat()];
    for (const v of vars) expect(example, v).toMatch(new RegExp(`^${v}=`, "m"));
    for (const v of HOSTED.credentialVars) {
      expect(v).not.toMatch(/ALLOW_WRITE|MCP_ACCESS_KEY|^PORT$|PUBLIC_URL|TOKEN_DIR/);
    }
  });

  it("builds the authorize URL from the host's integration", () => {
    const url = new URL(HOSTED.oauth!.authorizeUrl({ TEAMLEADER_CLIENT_ID: "vandam-app" }, "st8", "https://mcp.vandam.ai/oauth/callback"));
    expect(url.origin + url.pathname).toBe("https://focus.teamleader.eu/oauth2/authorize");
    expect(url.searchParams.get("client_id")).toBe("vandam-app");
    expect(url.searchParams.get("state")).toBe("st8");
    expect(url.searchParams.get("redirect_uri")).toBe("https://mcp.vandam.ai/oauth/callback");
  });

  it("exchanges a code and returns the package's token set", async () => {
    const seen = stubFetch(() => ({ access_token: "a1", refresh_token: "r1", expires_in: 3600 }));
    const tokens: any = await HOSTED.oauth!.exchangeCode(
      { TEAMLEADER_CLIENT_ID: "id", TEAMLEADER_CLIENT_SECRET: "secret" },
      "the-code",
      "https://mcp.vandam.ai/oauth/callback",
    );
    expect(tokens).toMatchObject({ access_token: "a1", refresh_token: "r1" });
    expect(typeof tokens.expires_at).toBe("number");
    const form = new URLSearchParams(seen[0].body);
    expect(form.get("code")).toBe("the-code");
    expect(form.get("redirect_uri")).toBe("https://mcp.vandam.ai/oauth/callback");
  });
});

describe("createHostedServer", () => {
  it("never registers write tools, even when env asks for them", async () => {
    const mcp = await connect({ TEAMLEADER_ACCESS_TOKEN: "tok", TEAMLEADER_ALLOW_WRITE: "1" });
    const names = (await mcp.listTools()).tools.map((t) => t.name);
    const writes = allToolSpecs(makeClient({}).client)
      .filter((t) => t.write)
      .map((t) => t.name);
    expect(writes.length).toBeGreaterThan(0);
    expect(names.length).toBeGreaterThan(0);
    for (const w of writes) expect(names).not.toContain(w);
  });

  it("sends each caller's own access token upstream", async () => {
    const seen = stubFetch(() => me);
    const a = await connect({ TEAMLEADER_ACCESS_TOKEN: "token-a" });
    const b = await connect({ TEAMLEADER_ACCESS_TOKEN: "token-b" });
    await a.callTool({ name: "teamleader_get_current_user", arguments: {} });
    await b.callTool({ name: "teamleader_get_current_user", arguments: {} });
    await a.callTool({ name: "teamleader_get_current_user", arguments: {} });
    expect(seen.map((s) => s.auth)).toEqual(["Bearer token-a", "Bearer token-b", "Bearer token-a"]);
  });

  it("reports a rejected access token clearly instead of refreshing", async () => {
    vi.stubGlobal("fetch", async () => new Response("{}", { status: 401 }));
    const mcp = await connect({ TEAMLEADER_ACCESS_TOKEN: "old" });
    const res: any = await mcp.callTool({ name: "teamleader_get_current_user", arguments: {} });
    expect(res.isError).toBe(true);
    expect(res.content[0].text).toMatch(/X-Teamleader-Access-Token/);
  });

  it("refuses to build without any credential", () => {
    expect(() => createHostedServer({}, { allowWrite: false })).toThrow(/access token/);
  });

  it("saves the rotated refresh token to the host's store under its lock", async () => {
    let value: unknown = { access_token: "expired", refresh_token: "r-old", expires_at: 0 };
    let locked = 0;
    const writes: unknown[] = [];
    const store = {
      read: async () => value,
      write: async (v: unknown) => {
        expect(locked).toBe(1);
        writes.push(v);
        value = v;
      },
      withLock: async <T>(fn: () => Promise<T>) => {
        locked++;
        try {
          return await fn();
        } finally {
          locked--;
        }
      },
    };
    const seen = stubFetch((url) =>
      url.endsWith("/oauth2/access_token") ? { access_token: "a-new", refresh_token: "r-new", expires_in: 3600 } : me,
    );
    const mcp = await connect({ TEAMLEADER_CLIENT_ID: "id", TEAMLEADER_CLIENT_SECRET: "secret" }, store);
    const res: any = await mcp.callTool({ name: "teamleader_get_current_user", arguments: {} });
    expect(res.isError).toBeFalsy();
    expect(new URLSearchParams(seen[0].body).get("refresh_token")).toBe("r-old");
    expect(writes).toHaveLength(1);
    expect(value).toMatchObject({ access_token: "a-new", refresh_token: "r-new" });
    expect(seen[1].auth).toBe("Bearer a-new");
  });

  it("seeds from TEAMLEADER_REFRESH_TOKEN only when the store is empty", async () => {
    let value: unknown = null;
    const store = {
      read: async () => value,
      write: async (v: unknown) => void (value = v),
      withLock: <T>(fn: () => Promise<T>) => fn(),
    };
    const seen = stubFetch((url) =>
      url.endsWith("/oauth2/access_token") ? { access_token: "a2", refresh_token: "r2", expires_in: 3600 } : me,
    );
    const env = { TEAMLEADER_CLIENT_ID: "id", TEAMLEADER_CLIENT_SECRET: "secret", TEAMLEADER_REFRESH_TOKEN: "seed" };
    const mcp = await connect(env, store);
    await mcp.callTool({ name: "teamleader_get_current_user", arguments: {} });
    expect(new URLSearchParams(seen[0].body).get("refresh_token")).toBe("seed");
    expect(value).toMatchObject({ refresh_token: "r2" });
    // store now holds a valid token: the seed is not used again
    const again = await connect(env, store);
    await again.callTool({ name: "teamleader_get_current_user", arguments: {} });
    expect(seen.filter((s) => s.url.endsWith("/oauth2/access_token"))).toHaveLength(1);
  });
});
