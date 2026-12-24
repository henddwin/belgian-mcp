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
    expect(HOSTED.slug).toBe("yesplan");
    expect(HOSTED.kind).toBe("account");
    expect(HOSTED.hostable).toBe(true);
    expect(HOSTED.oauth).toBeUndefined();
    const vars = [...HOSTED.credentialVars, ...(HOSTED.hostVars ?? []), ...(HOSTED.requiredAnyOf ?? []).flat()];
    const example = readFileSync(join(ROOT, ".env.example"), "utf8");
    for (const v of vars) expect(example).toMatch(new RegExp(`^#?\\s*${v}=`, "m"));
    for (const group of HOSTED.requiredAnyOf ?? []) for (const v of group) expect(HOSTED.credentialVars).toContain(v);
    for (const v of HOSTED.credentialVars) expect(v).not.toMatch(/ALLOW_WRITE|MCP_ACCESS_KEY|^PORT$/);
  });

  it("lists no write tool, even when env turns writes on", async () => {
    const mcp = await connect({ YESPLAN_URL: "https://theater.yesplan.be", YESPLAN_API_KEY: "k", YESPLAN_ALLOW_WRITE: "1" });
    const names = (await mcp.listTools()).tools.map((t) => t.name);
    expect(names.length).toBeGreaterThan(0);
    for (const w of WRITE_TOOL_NAMES) expect(names).not.toContain(w);
  });

  it("never reads process.env: a key and URL there are not used", async () => {
    vi.stubEnv("YESPLAN_API_KEY", "process-env-key");
    vi.stubEnv("YESPLAN_URL", "https://theater.yesplan.be");
    const seen: string[] = [];
    vi.stubGlobal("fetch", async (input: string) => {
      seen.push(String(input));
      return new Response("{}", { status: 200 });
    });
    const mcp = await connect({});
    const res: any = await mcp.callTool({ name: "yesplan_check_connection", arguments: {} });
    expect(res.isError).toBe(true);
    expect(res.content[0].text).toMatch(/YESPLAN_URL and YESPLAN_API_KEY are not set/);
    expect(seen).toEqual([]);
  });

  it("two servers send their own credentials upstream (fresh client per call)", async () => {
    const seen: string[] = [];
    vi.stubGlobal("fetch", async (input: string) => {
      seen.push(String(input));
      return new Response(JSON.stringify({ pagination: {}, data: [] }), { status: 200, headers: { "Content-Type": "application/json" } });
    });
    const a = await connect({ YESPLAN_URL: "https://theater.yesplan.be", YESPLAN_API_KEY: "key-a" });
    const b = await connect({ YESPLAN_URL: "https://concert.yesplan.be/", YESPLAN_API_KEY: "key-b" });
    await a.callTool({ name: "yesplan_check_connection", arguments: {} });
    await b.callTool({ name: "yesplan_check_connection", arguments: {} });
    await a.callTool({ name: "yesplan_check_connection", arguments: {} });
    expect(seen).toEqual([
      "https://theater.yesplan.be/api/locations?api_key=key-a",
      "https://concert.yesplan.be/api/locations?api_key=key-b",
      "https://theater.yesplan.be/api/locations?api_key=key-a",
    ]);
  });

  it("refuses a caller-chosen URL off the vendor's domain", () => {
    for (const url of [
      "https://evil.test",
      "https://theater.yesplan.be.evil.test",
      "http://theater.yesplan.be",
      "https://theater.yesplan.be:8443",
      "https://yesplan.be",
      "https://manual.yesplan.be",
      "https://theater.yesplan.be/api",
      "https://a.b.yesplan.be",
    ]) {
      expect(() => createHostedServer({ YESPLAN_API_KEY: "k", YESPLAN_URL: url }, { allowWrite: false }), url).toThrow(/https address on yesplan\.be/);
    }
  });
});
