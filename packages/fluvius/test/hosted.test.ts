import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { HOSTED, createHostedServer } from "../src/hosted.js";

const envExample = readFileSync(join(import.meta.dirname, "..", ".env.example"), "utf8");

async function connect(env: Record<string, string | undefined>) {
  const server = createHostedServer(env, { allowWrite: false });
  const [a, b] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "test", version: "1.0.0" });
  await Promise.all([server.connect(a), client.connect(b)]);
  return client;
}

function stubFetch() {
  const seen: { url: string; auth?: string }[] = [];
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    const headers = (init.headers ?? {}) as Record<string, string>;
    seen.push({ url: String(url), auth: headers.Authorization });
    return new Response(JSON.stringify({ total_count: 0, results: [] }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  });
  return seen;
}

afterEach(() => vi.unstubAllGlobals());

describe("hosted adapter", () => {
  it("HOSTED has a valid shape and every var is documented in .env.example", () => {
    expect(HOSTED.slug).toBe("fluvius");
    expect(HOSTED.kind).toBe("public");
    expect(HOSTED.hostable).toBe(true);
    expect(HOSTED.notHostableReason).toBeUndefined();
    expect(Array.isArray(HOSTED.credentialVars)).toBe(true);
    const vars = [...HOSTED.credentialVars, ...(HOSTED.hostVars ?? []), ...(HOSTED.requiredAnyOf ?? []).flat()];
    for (const v of vars) {
      expect(v).toMatch(/^[A-Z][A-Z0-9_]*$/);
      expect(envExample, v).toMatch(new RegExp(`^#?\\s*${v}=`, "m"));
      expect(v).not.toMatch(/MCP_ACCESS_KEY|^PORT$|PUBLIC_URL|TOKEN_DIR|ALLOW_WRITE|CACHE|TIMEOUT|BASE_URL/);
    }
    expect(HOSTED.oauth).toBeUndefined();
  });

  it("lists only read-only tools, even when env asks for writes", async () => {
    stubFetch();
    const client = await connect({ FLUVIUS_ALLOW_WRITE: "true" });
    const { tools } = await client.listTools();
    expect(tools.length).toBeGreaterThan(0);
    for (const t of tools) {
      expect(t.annotations?.readOnlyHint, t.name).toBe(true);
      expect(t.annotations?.destructiveHint, t.name).toBe(false);
      expect(t.name).not.toMatch(/create|update|delete|write|set_|post/);
    }
  });

  it("two servers with different keys each send their own key upstream, and share no cache", async () => {
    const seen = stubFetch();
    const a = await connect({ FLUVIUS_API_KEY: "key-a" });
    const b = await connect({ FLUVIUS_API_KEY: "key-b" });
    const none = await connect({});
    await a.callTool({ name: "fluvius_list_datasets", arguments: { search: "laadpunten" } });
    await b.callTool({ name: "fluvius_list_datasets", arguments: { search: "laadpunten" } });
    await none.callTool({ name: "fluvius_list_datasets", arguments: { search: "laadpunten" } });
    expect(seen.map((s) => s.auth)).toEqual(["Apikey key-a", "Apikey key-b", undefined]);
    for (const s of seen) expect(s.url.startsWith("https://opendata.fluvius.be/api/explore/v2.1/")).toBe(true);
  });

  it("ignores a base URL override from env", async () => {
    const seen = stubFetch();
    const c = await connect({ FLUVIUS_BASE_URL: "https://evil.example" });
    await c.callTool({ name: "fluvius_list_datasets", arguments: {} });
    expect(seen[0].url.startsWith("https://opendata.fluvius.be/")).toBe(true);
  });
});
