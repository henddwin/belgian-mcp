// Checks src/hosted.ts against the hosting contract (hosted/src/contract.ts).
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { HOSTED, createHostedServer } from "../src/hosted.js";
import { WRITE_TOOL_NAMES } from "../src/tools.js";

const ROOT = join(import.meta.dirname, "..");

async function connect(env: Record<string, string | undefined>) {
  const server = createHostedServer(env, { allowWrite: false });
  const [a, b] = InMemoryTransport.createLinkedPair();
  const mcp = new Client({ name: "hosted-test", version: "1.0.0" });
  await Promise.all([server.connect(a), mcp.connect(b)]);
  return mcp;
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("hosted adapter", () => {
  it("HOSTED has a valid shape and every variable is documented in .env.example", () => {
    expect(HOSTED.slug).toBe("kiyoh");
    expect(HOSTED.kind).toBe("account");
    expect(HOSTED.hostable).toBe(true);
    expect(HOSTED.oauth).toBeUndefined();
    const vars = [...HOSTED.credentialVars, ...(HOSTED.hostVars ?? []), ...(HOSTED.requiredAnyOf ?? []).flat()];
    const example = readFileSync(join(ROOT, ".env.example"), "utf8");
    for (const v of vars) expect(example).toMatch(new RegExp(`^#?\\s*${v}=`, "m"));
    for (const group of HOSTED.requiredAnyOf ?? []) for (const v of group) expect(HOSTED.credentialVars).toContain(v);
    for (const v of HOSTED.credentialVars) expect(v).not.toMatch(/ALLOW_WRITE|MCP_ACCESS_KEY|^PORT$/);
    for (const v of HOSTED.credentialVars) expect(v).not.toMatch(/_(URL|HOST|BASE)$/);
  });

  it("lists no write tool, even when env turns writes on", async () => {
    const mcp = await connect({ KIYOH_API_TOKEN: "k", KIYOH_ALLOW_WRITE: "1" });
    const names = (await mcp.listTools()).tools.map((t) => t.name);
    expect(names.length).toBeGreaterThan(0);
    for (const w of WRITE_TOOL_NAMES) expect(names).not.toContain(w);
  });

  it("never reads process.env: a token there is not used", async () => {
    vi.stubEnv("KIYOH_API_TOKEN", "process-env-token");
    const seen: string[] = [];
    vi.stubGlobal("fetch", async (_input: string, init: RequestInit = {}) => {
      seen.push(((init.headers ?? {}) as Record<string, string>)["X-Publication-Api-Token"] ?? "");
      return new Response("{}", { status: 200 });
    });
    const mcp = await connect({ KIYOH_LOCATION_ID: "loc" });
    const res: any = await mcp.callTool({ name: "kiyoh_get_location_statistics", arguments: {} });
    expect(res.isError).toBe(true);
    expect(res.content[0].text).toMatch(/KIYOH_API_TOKEN is not set/);
    expect(seen).toEqual([]);
  });

  it("two servers send their own credentials upstream (fresh client per call)", async () => {
    const seen: Array<{ url: string; token: string }> = [];
    vi.stubGlobal("fetch", async (input: string, init: RequestInit = {}) => {
      seen.push({ url: String(input), token: ((init.headers ?? {}) as Record<string, string>)["X-Publication-Api-Token"] ?? "" });
      return new Response(JSON.stringify({ locationId: "x" }), { status: 200, headers: { "Content-Type": "application/json" } });
    });
    const a = await connect({ KIYOH_API_TOKEN: "token-a", KIYOH_LOCATION_ID: "loc-a", KIYOH_PLATFORM: "klantenvertellen" });
    const b = await connect({ KIYOH_API_TOKEN: "token-b", KIYOH_LOCATION_ID: "loc-b" });
    await a.callTool({ name: "kiyoh_get_location_statistics", arguments: {} });
    await b.callTool({ name: "kiyoh_get_location_statistics", arguments: {} });
    await a.callTool({ name: "kiyoh_get_location_statistics", arguments: {} });
    const path = "/v1/publication/review/external/location/statistics";
    expect(seen).toEqual([
      { url: `https://www.klantenvertellen.nl${path}?locationId=loc-a`, token: "token-a" },
      { url: `https://www.kiyoh.com${path}?locationId=loc-b`, token: "token-b" },
      { url: `https://www.klantenvertellen.nl${path}?locationId=loc-a`, token: "token-a" },
    ]);
  });

  it("refuses a platform other than the two documented hosts", () => {
    for (const p of ["https://evil.test", "evil", "kiyoh.com.evil.test"]) {
      expect(() => createHostedServer({ KIYOH_API_TOKEN: "k", KIYOH_PLATFORM: p }, { allowWrite: false }), p).toThrow(/KIYOH_PLATFORM must be/);
    }
  });
});
