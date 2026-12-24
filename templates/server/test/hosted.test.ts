// Checks src/hosted.ts against the hosting contract (hosted/src/contract.ts). TEMPLATE: change names and variables.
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
    expect(HOSTED.slug).toBe("example");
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
    const mcp = await connect({ EXAMPLE_API_KEY: "k", EXAMPLE_ALLOW_WRITE: "1" });
    const names = (await mcp.listTools()).tools.map((t) => t.name);
    expect(names.length).toBeGreaterThan(0);
    for (const w of WRITE_TOOL_NAMES) expect(names).not.toContain(w);
  });

  it("never reads process.env: a key there is not used", async () => {
    vi.stubEnv("EXAMPLE_API_KEY", "process-env-key");
    const seen: string[] = [];
    vi.stubGlobal("fetch", async (_input: string, init: RequestInit = {}) => {
      seen.push(((init.headers ?? {}) as Record<string, string>).Authorization ?? "");
      return new Response("{}", { status: 200 });
    });
    const mcp = await connect({});
    const res: any = await mcp.callTool({ name: "example_get_status", arguments: {} });
    expect(res.isError).toBe(true);
    expect(res.content[0].text).toMatch(/EXAMPLE_API_KEY is not set/);
    expect(seen).toEqual([]);
  });

  it("two servers send their own credentials upstream (fresh client per call)", async () => {
    const seen: Array<{ url: string; auth: string }> = [];
    vi.stubGlobal("fetch", async (input: string, init: RequestInit = {}) => {
      seen.push({ url: String(input), auth: ((init.headers ?? {}) as Record<string, string>).Authorization ?? "" });
      return new Response(JSON.stringify({ account: { name: "x" } }), { status: 200, headers: { "Content-Type": "application/json" } });
    });
    const a = await connect({ EXAMPLE_API_KEY: "key-a", EXAMPLE_API_URL: "https://sandbox.api.example.com" });
    const b = await connect({ EXAMPLE_API_KEY: "key-b" });
    await a.callTool({ name: "example_get_status", arguments: {} });
    await b.callTool({ name: "example_get_status", arguments: {} });
    await a.callTool({ name: "example_get_status", arguments: {} });
    expect(seen).toEqual([
      { url: "https://sandbox.api.example.com/v1/status", auth: "Bearer key-a" },
      { url: "https://api.example.com/v1/status", auth: "Bearer key-b" },
      { url: "https://sandbox.api.example.com/v1/status", auth: "Bearer key-a" },
    ]);
  });

  it("refuses a caller-chosen URL off the vendor's domain", () => {
    for (const url of ["https://evil.test", "https://example.com.evil.test", "http://api.example.com", "https://api.example.com:8443"]) {
      expect(() => createHostedServer({ EXAMPLE_API_KEY: "k", EXAMPLE_API_URL: url }, { allowWrite: false }), url).toThrow(/https address on example\.com/);
    }
  });
});
