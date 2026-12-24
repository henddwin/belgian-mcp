import { afterEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { HOSTED, createHostedServer } from "../src/hosted.js";
import { TOOL_NAMES } from "../src/tools.js";
import { fixture } from "./helpers.js";

const ROOT = join(import.meta.dirname, "..");

async function connectHosted(env: Record<string, string | undefined>) {
  const server = createHostedServer(env, { allowWrite: false });
  const [a, b] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "test", version: "1.0.0" });
  await Promise.all([server.connect(a), client.connect(b)]);
  return client;
}

function stubFetch() {
  const calls: { url: string; headers: Record<string, string>; body: string }[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init: RequestInit) => {
      calls.push({ url: String(url), headers: init.headers as Record<string, string>, body: String(init.body) });
      return new Response(fixture("search-competition"), { status: 200, headers: { "Content-Type": "application/json" } });
    }),
  );
  return calls;
}

afterEach(() => vi.unstubAllGlobals());

describe("hosted adapter", () => {
  it("HOSTED has a valid shape and every variable is documented in .env.example", () => {
    expect(HOSTED.slug).toBe("e-procurement");
    expect(HOSTED.kind).toBe("public");
    expect(HOSTED.hostable).toBe(true);
    expect(HOSTED.notHostableReason).toBeUndefined();
    expect(Array.isArray(HOSTED.credentialVars)).toBe(true);
    expect(HOSTED.oauth).toBeUndefined();
    const env = readFileSync(join(ROOT, ".env.example"), "utf8");
    const vars = [...HOSTED.credentialVars, ...(HOSTED.hostVars ?? []), ...(HOSTED.requiredAnyOf ?? []).flat()];
    for (const v of vars) expect(env).toContain(v);
    for (const v of vars) expect(v).not.toMatch(/^(MCP_ACCESS_KEY|PORT|PUBLIC_URL|TOKEN_DIR)$|_ALLOW_WRITE$/);
  });

  it("lists only read-only tools, even when env asks for writes", async () => {
    const client = await connectHosted({ E_PROCUREMENT_ALLOW_WRITE: "true" });
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual([...TOOL_NAMES].sort());
    for (const t of tools) {
      expect(t.annotations?.readOnlyHint).toBe(true);
      expect(t.annotations?.destructiveHint).toBe(false);
      expect(t.description?.startsWith("Writes:")).toBe(false);
    }
  });

  it("two hosted servers use their own config and never share the search cache", async () => {
    const calls = stubFetch();
    const one = await connectHosted({ E_PROCUREMENT_TED_BASE_URL: "https://one.example", E_PROCUREMENT_CACHE_SECONDS: "600" });
    const two = await connectHosted({ E_PROCUREMENT_TED_BASE_URL: "https://two.example", E_PROCUREMENT_CACHE_SECONDS: "600" });
    const args = { name: "e_procurement_list_open_tenders", arguments: {} };
    await one.callTool(args);
    await two.callTool(args);
    await one.callTool(args); // cached inside server one only
    expect(calls.map((c) => c.url)).toEqual([
      "https://one.example/v3/notices/search",
      "https://two.example/v3/notices/search",
    ]);
    for (const c of calls) expect(c.headers).not.toHaveProperty("Authorization");
  });

  it("does not read process.env", async () => {
    const calls = stubFetch();
    process.env.E_PROCUREMENT_TED_BASE_URL = "https://from-process-env.example";
    try {
      const client = await connectHosted({});
      await client.callTool({ name: "e_procurement_list_open_tenders", arguments: {} });
    } finally {
      delete process.env.E_PROCUREMENT_TED_BASE_URL;
    }
    expect(calls[0].url).toBe("https://api.ted.europa.eu/v3/notices/search");
  });
});
