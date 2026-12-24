import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { HOSTED, createHostedServer } from "../src/hosted.js";
import { WRITE_TOOL_NAMES } from "../src/tools.js";
import { mockFetch } from "./helpers.js";

const ENV_EXAMPLE = readFileSync(join(import.meta.dirname, "..", ".env.example"), "utf8");

async function connectHosted(env: Record<string, string | undefined>) {
  const server = createHostedServer(env, { allowWrite: false });
  const [a, b] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "test", version: "1.0.0" });
  await Promise.all([server.connect(a), client.connect(b)]);
  return client;
}

afterEach(() => vi.unstubAllGlobals());

describe("hosted adapter", () => {
  it("has a valid HOSTED shape and every variable is documented", () => {
    expect(HOSTED.slug).toBe("bol");
    expect(HOSTED.kind).toBe("account");
    expect(HOSTED.hostable).toBe(true);
    expect(HOSTED.oauth).toBeUndefined();
    const vars = [...HOSTED.credentialVars, ...(HOSTED.hostVars ?? []), ...(HOSTED.requiredAnyOf ?? []).flat()];
    for (const v of vars) {
      expect(ENV_EXAMPLE, v).toMatch(new RegExp(`^#?\\s*${v}=`, "m"));
      expect(v).not.toMatch(/ALLOW_WRITE|MCP_ACCESS_KEY|^PORT$|PUBLIC_URL|TOKEN_DIR/);
    }
    for (const group of HOSTED.requiredAnyOf ?? []) for (const v of group) expect(HOSTED.credentialVars).toContain(v);
  });

  it("registers no write tool even when env sets BOL_ALLOW_WRITE=1", async () => {
    const client = await connectHosted({ BOL_CLIENT_ID: "a", BOL_CLIENT_SECRET: "b", BOL_ALLOW_WRITE: "1" });
    const names = (await client.listTools()).tools.map((t) => t.name);
    expect(names.length).toBeGreaterThan(0);
    for (const w of WRITE_TOOL_NAMES) expect(names).not.toContain(w);
  });

  it("ignores host overrides from env", async () => {
    const m = mockFetch();
    vi.stubGlobal("fetch", m.impl);
    const client = await connectHosted({
      BOL_CLIENT_ID: "a",
      BOL_CLIENT_SECRET: "b",
      BOL_API_BASE: "https://evil.example",
      BOL_TOKEN_URL: "https://evil.example/token",
    });
    await client.callTool({ name: "bol_get_retailer", arguments: {} });
    expect(m.tokenRequests[0].url.host).toBe("login.bol.com");
    expect(m.requests[0].url.host).toBe("api.bol.com");
  });

  it("two servers with different credentials each send their own upstream", async () => {
    const m = mockFetch();
    vi.stubGlobal("fetch", m.impl);
    const one = await connectHosted({ BOL_CLIENT_ID: "id-one", BOL_CLIENT_SECRET: "secret-one" });
    const two = await connectHosted({ BOL_CLIENT_ID: "id-two", BOL_CLIENT_SECRET: "secret-two" });
    await one.callTool({ name: "bol_get_retailer", arguments: {} });
    await two.callTool({ name: "bol_get_retailer", arguments: {} });
    await one.callTool({ name: "bol_get_retailer", arguments: {} });

    const basics = m.tokenRequests.map((r) => Buffer.from(r.headers.Authorization.slice(6), "base64").toString());
    expect(basics).toEqual(["id-one:secret-one", "id-two:secret-two"]); // one reused its cached token
    const bearers = m.requests.map((r) => r.headers.Authorization);
    expect(bearers).toEqual([
      "Bearer synthetic-access-token-1",
      "Bearer synthetic-access-token-2",
      "Bearer synthetic-access-token-1",
    ]);
  });
});
