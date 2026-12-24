import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { HOSTED, createHostedServer } from "../src/hosted.js";
import { TOOL_NAMES } from "../src/tools.js";
import { fixture } from "./helpers.js";

async function connectHosted(env: Record<string, string | undefined>) {
  const server = createHostedServer(env, { allowWrite: false });
  const [a, b] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "test", version: "1.0.0" });
  await Promise.all([server.connect(a), client.connect(b)]);
  return client;
}

function stubFetch() {
  const requests: string[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string | URL) => {
      requests.push(String(input));
      return new Response(fixture("gent-carparks.json"), { status: 200, headers: { "Content-Type": "application/json" } });
    }),
  );
  return requests;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("HOSTED spec", () => {
  it("is a valid public, hostable, keyless spec", () => {
    expect(HOSTED.slug).toBe("mobility-be");
    expect(HOSTED.kind).toBe("public");
    expect(HOSTED.hostable).toBe(true);
    expect(HOSTED.notHostableReason).toBeUndefined();
    expect(HOSTED.credentialVars).toEqual([]);
    expect(HOSTED.oauth).toBeUndefined();
  });

  it("every declared variable is in .env.example", () => {
    const example = readFileSync(join(import.meta.dirname, "..", ".env.example"), "utf8");
    const vars = [...HOSTED.credentialVars, ...(HOSTED.hostVars ?? []), ...(HOSTED.requiredAnyOf ?? []).flat()];
    for (const v of vars) expect(example, v).toMatch(new RegExp(`^#?\\s*${v}=`, "m"));
    for (const v of vars) expect(v).not.toMatch(/^(MCP_ACCESS_KEY|PORT|PUBLIC_URL|TOKEN_DIR)$|_ALLOW_WRITE$/);
  });
});

describe("createHostedServer", () => {
  it("lists only read tools, even when env asks for writes", async () => {
    const client = await connectHosted({ MOBILITY_BE_ALLOW_WRITE: "true" });
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual([...TOOL_NAMES].sort());
    for (const t of tools) expect(t.annotations?.readOnlyHint, t.name).toBe(true);
  });

  it("builds a fresh client per call: no cache is shared between servers", async () => {
    const requests = stubFetch();
    const a = await connectHosted({ MOBILITY_BE_CACHE_SECONDS: "600" });
    const b = await connectHosted({ MOBILITY_BE_CACHE_SECONDS: "600" });
    const ra: any = await a.callTool({ name: "mobility_be_list_ghent_car_parks", arguments: {} });
    expect(ra.isError).toBeFalsy();
    await a.callTool({ name: "mobility_be_list_ghent_car_parks", arguments: {} });
    expect(requests.length).toBe(1); // a's own cache answered the second call
    const rb: any = await b.callTool({ name: "mobility_be_list_ghent_car_parks", arguments: {} });
    expect(rb.isError).toBeFalsy();
    expect(requests.length).toBe(2); // b did not see a's cache
    for (const u of requests) expect(new URL(u).host).toBe("data.stad.gent");
  });

  it("does not read process.env", async () => {
    const requests = stubFetch();
    process.env.MOBILITY_BE_CACHE_SECONDS = "600";
    try {
      const c = await connectHosted({ MOBILITY_BE_CACHE_SECONDS: "0" });
      await c.callTool({ name: "mobility_be_list_ghent_car_parks", arguments: {} });
      await c.callTool({ name: "mobility_be_list_ghent_car_parks", arguments: {} });
      expect(requests.length).toBe(2);
    } finally {
      delete process.env.MOBILITY_BE_CACHE_SECONDS;
    }
  });
});
