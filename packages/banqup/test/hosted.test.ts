import fs from "node:fs";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { afterEach, describe, expect, it, vi } from "vitest";
import { HOSTED, createHostedServer, type Env } from "../src/hosted.js";
import { TOOL_SPECS, allToolSpecs } from "../src/tools.js";
import { BanqupClient } from "../src/client.js";
import { TOKEN_PATH, jwt } from "./fake.js";

async function connect(env: Env) {
  const server = createHostedServer(env, { allowWrite: false });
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

/** Stub global fetch: the token endpoint returns a token named after the client id it was asked with. */
function stubFetch() {
  const seen: Seen[] = [];
  vi.stubGlobal("fetch", async (input: string | URL, init?: RequestInit) => {
    const u = new URL(String(input));
    const body = init?.body === undefined ? "" : String(init.body);
    const headers = (init?.headers ?? {}) as Record<string, string>;
    seen.push({ url: u.toString(), body, auth: headers.Authorization });
    if (u.pathname === TOKEN_PATH) {
      const id = new URLSearchParams(body).get("client_id");
      return new Response(JSON.stringify({ access_token: jwt(Date.now() / 1000 + 300, `tok-${id}`), token_type: "Bearer" }), {
        status: 200,
      });
    }
    return new Response(JSON.stringify({ spaces: [{ id: "s-1", name: "Space" }], totalElements: 1 }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  });
  return seen;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("HOSTED", () => {
  it("has a valid shape and documented variables", () => {
    expect(HOSTED.slug).toBe("banqup");
    expect(HOSTED.kind).toBe("account");
    expect(HOSTED.hostable).toBe(true);
    expect(HOSTED.oauth).toBeUndefined();
    const example = fs.readFileSync(new URL("../.env.example", import.meta.url), "utf8");
    const vars = [...HOSTED.credentialVars, ...(HOSTED.hostVars ?? []), ...(HOSTED.requiredAnyOf ?? []).flat()];
    for (const v of vars) expect(example).toMatch(new RegExp(`^${v}=`, "m"));
    for (const group of HOSTED.requiredAnyOf ?? []) for (const v of group) expect(HOSTED.credentialVars).toContain(v);
    for (const bad of ["MCP_ACCESS_KEY", "PORT", "PUBLIC_URL", "TOKEN_DIR", "BANQUP_ALLOW_WRITE"]) {
      expect(HOSTED.credentialVars).not.toContain(bad);
    }
  });
});

describe("createHostedServer", () => {
  it("registers no write tool even when env turns writes on", async () => {
    stubFetch();
    const mcp = await connect({ BANQUP_CLIENT_ID: "a", BANQUP_CLIENT_SECRET: "b", BANQUP_ALLOW_WRITE: "1" });
    const { tools } = await mcp.listTools();
    allToolSpecs(new BanqupClient({ clientId: "x", clientSecret: "y" }));
    const writeNames = TOOL_SPECS.filter((t) => t.write).map((t) => t.name);
    expect(writeNames.length).toBeGreaterThan(0);
    expect(tools.length).toBeGreaterThan(0);
    for (const t of tools) {
      expect(writeNames).not.toContain(t.name);
      expect(t.annotations?.readOnlyHint).toBe(true);
    }
  });

  it("keeps each caller's credentials and token apart", async () => {
    const seen = stubFetch();
    const one = await connect({ BANQUP_CLIENT_ID: "alice", BANQUP_CLIENT_SECRET: "sa" });
    const two = await connect({ BANQUP_CLIENT_ID: "bob", BANQUP_CLIENT_SECRET: "sb", BANQUP_API_HOST: "api.uat.btx.eu.banqup.com" });
    const r1: any = await one.callTool({ name: "banqup_list_spaces", arguments: {} });
    const r2: any = await two.callTool({ name: "banqup_list_spaces", arguments: {} });
    expect(r1.isError).toBeFalsy();
    expect(r2.isError).toBeFalsy();

    const tokenCalls = seen.filter((s) => new URL(s.url).pathname === TOKEN_PATH);
    expect(tokenCalls.map((s) => new URLSearchParams(s.body).get("client_id")).sort()).toEqual(["alice", "bob"]);
    const aliceToken = tokenCalls.find((s) => s.body.includes("client_id=alice"))!;
    const bobToken = tokenCalls.find((s) => s.body.includes("client_id=bob"))!;
    expect(new URLSearchParams(aliceToken.body).get("client_secret")).toBe("sa");
    expect(new URL(aliceToken.url).host).toBe("api.btx.eu.banqup.com");
    expect(new URLSearchParams(bobToken.body).get("client_secret")).toBe("sb");
    expect(new URL(bobToken.url).host).toBe("api.uat.btx.eu.banqup.com");

    const apiCalls = seen.filter((s) => new URL(s.url).pathname !== TOKEN_PATH);
    const prodCalls = apiCalls.filter((s) => new URL(s.url).host === "api.btx.eu.banqup.com");
    const uatCalls = apiCalls.filter((s) => new URL(s.url).host === "api.uat.btx.eu.banqup.com");
    expect(prodCalls.length).toBeGreaterThan(0);
    expect(uatCalls.length).toBeGreaterThan(0);
    const tag = (auth?: string) => JSON.parse(Buffer.from(auth!.slice(7).split(".")[1], "base64url").toString()).tag;
    for (const c of prodCalls) expect(tag(c.auth)).toBe("tok-alice");
    for (const c of uatCalls) expect(tag(c.auth)).toBe("tok-bob");
  });

  it("never reads process.env", async () => {
    stubFetch();
    vi.stubEnv("BANQUP_CLIENT_ID", "from-process-env");
    vi.stubEnv("BANQUP_CLIENT_SECRET", "from-process-env");
    const mcp = await connect({});
    const r: any = await mcp.callTool({ name: "banqup_list_spaces", arguments: {} });
    expect(r.isError).toBe(true);
    expect(r.content[0].text).toMatch(/BANQUP_CLIENT_ID and BANQUP_CLIENT_SECRET must be set/);
    vi.unstubAllEnvs();
  });
});

