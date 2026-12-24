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
    expect(HOSTED.slug).toBe("trustpilot");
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
    const mcp = await connect({ TRUSTPILOT_API_KEY: "k", TRUSTPILOT_API_SECRET: "s", TRUSTPILOT_ALLOW_WRITE: "1" });
    const names = (await mcp.listTools()).tools.map((t) => t.name);
    expect(names.length).toBeGreaterThan(0);
    for (const w of WRITE_TOOL_NAMES) expect(names).not.toContain(w);
  });

  it("never reads process.env: a key there is not used", async () => {
    vi.stubEnv("TRUSTPILOT_API_KEY", "process-env-key");
    const seen: string[] = [];
    vi.stubGlobal("fetch", async (_input: string, init: RequestInit = {}) => {
      seen.push(((init.headers ?? {}) as Record<string, string>).apikey ?? "");
      return new Response("{}", { status: 200 });
    });
    const mcp = await connect({});
    const res: any = await mcp.callTool({ name: "trustpilot_get_status", arguments: {} });
    expect(res.isError).toBe(true);
    expect(res.content[0].text).toMatch(/TRUSTPILOT_API_KEY is not set/);
    expect(seen).toEqual([]);
  });

  it("two servers send their own credentials upstream (fresh client per call)", async () => {
    const seen: Array<{ url: string; key: string }> = [];
    vi.stubGlobal("fetch", async (input: string, init: RequestInit = {}) => {
      seen.push({ url: String(input), key: ((init.headers ?? {}) as Record<string, string>).apikey ?? "" });
      return new Response(JSON.stringify({ id: "x", displayName: "X" }), { status: 200, headers: { "Content-Type": "application/json" } });
    });
    const a = await connect({ TRUSTPILOT_API_KEY: "key-a", TRUSTPILOT_BUSINESS_UNIT_ID: "bu-a" });
    const b = await connect({ TRUSTPILOT_API_KEY: "key-b" });
    await a.callTool({ name: "trustpilot_get_status", arguments: {} });
    await b.callTool({ name: "trustpilot_get_status", arguments: {} });
    await a.callTool({ name: "trustpilot_get_status", arguments: {} });
    expect(seen).toEqual([
      { url: "https://api.trustpilot.com/v1/business-units/bu-a", key: "key-a" },
      { url: "https://api.trustpilot.com/v1/business-units/find?name=trustpilot.com", key: "key-b" },
      { url: "https://api.trustpilot.com/v1/business-units/bu-a", key: "key-a" },
    ]);
  });
});
