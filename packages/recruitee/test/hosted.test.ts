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
    expect(HOSTED.slug).toBe("recruitee");
    expect(HOSTED.kind).toBe("account");
    expect(HOSTED.hostable).toBe(true);
    expect(HOSTED.oauth).toBeUndefined();
    const vars = [...HOSTED.credentialVars, ...(HOSTED.hostVars ?? []), ...(HOSTED.requiredAnyOf ?? []).flat()];
    const example = readFileSync(join(ROOT, ".env.example"), "utf8");
    for (const v of vars) expect(example).toMatch(new RegExp(`^#?\\s*${v}=`, "m"));
    for (const group of HOSTED.requiredAnyOf ?? []) for (const v of group) expect(HOSTED.credentialVars).toContain(v);
    for (const v of HOSTED.credentialVars) expect(v).not.toMatch(/ALLOW_WRITE|MCP_ACCESS_KEY|^PORT$|_URL$|_HOST$|_BASE$/);
  });

  it("lists no write tool, even when env turns writes on", async () => {
    const mcp = await connect({ RECRUITEE_API_TOKEN: "k", RECRUITEE_COMPANY_ID: "1111", RECRUITEE_ALLOW_WRITE: "1" });
    const names = (await mcp.listTools()).tools.map((t) => t.name);
    expect(names.length).toBeGreaterThan(0);
    for (const w of WRITE_TOOL_NAMES) expect(names).not.toContain(w);
  });

  it("never reads process.env: a token there is not used", async () => {
    vi.stubEnv("RECRUITEE_API_TOKEN", "process-env-token");
    vi.stubEnv("RECRUITEE_COMPANY_ID", "1111");
    const seen: string[] = [];
    vi.stubGlobal("fetch", async (_input: string, init: RequestInit = {}) => {
      seen.push(((init.headers ?? {}) as Record<string, string>).Authorization ?? "");
      return new Response("{}", { status: 200 });
    });
    const mcp = await connect({});
    const res: any = await mcp.callTool({ name: "recruitee_check_connection", arguments: {} });
    expect(res.isError).toBe(true);
    expect(res.content[0].text).toMatch(/RECRUITEE_API_TOKEN is not set/);
    expect(seen).toEqual([]);
  });

  it("two servers send their own credentials upstream (fresh client per call)", async () => {
    const seen: Array<{ url: string; auth: string }> = [];
    vi.stubGlobal("fetch", async (input: string, init: RequestInit = {}) => {
      seen.push({ url: String(input), auth: ((init.headers ?? {}) as Record<string, string>).Authorization ?? "" });
      return new Response(JSON.stringify({ departments: [] }), { status: 200, headers: { "Content-Type": "application/json" } });
    });
    const a = await connect({ RECRUITEE_API_TOKEN: "token-a", RECRUITEE_COMPANY_ID: "1111" });
    const b = await connect({ RECRUITEE_API_TOKEN: "token-b", RECRUITEE_COMPANY_ID: "voorbeeld-bv" });
    await a.callTool({ name: "recruitee_check_connection", arguments: {} });
    await b.callTool({ name: "recruitee_check_connection", arguments: {} });
    await a.callTool({ name: "recruitee_check_connection", arguments: {} });
    expect(seen).toEqual([
      { url: "https://api.recruitee.com/c/1111/departments", auth: "Bearer token-a" },
      { url: "https://api.recruitee.com/c/voorbeeld-bv/departments", auth: "Bearer token-b" },
      { url: "https://api.recruitee.com/c/1111/departments", auth: "Bearer token-a" },
    ]);
  });

  it("refuses a company id that could change the path or the host", () => {
    for (const id of ["../admin", "1111/offers", "evil.test", "a b", "1111?x=1", "%2e%2e"]) {
      expect(() => createHostedServer({ RECRUITEE_API_TOKEN: "k", RECRUITEE_COMPANY_ID: id }, { allowWrite: false }), id).toThrow(
        /RECRUITEE_COMPANY_ID must be the numeric company id or the company subdomain/,
      );
    }
  });
});
