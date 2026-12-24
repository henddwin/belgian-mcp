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
    expect(HOSTED.slug).toBe("channable");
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
    const mcp = await connect({ CHANNABLE_API_TOKEN: "k", CHANNABLE_COMPANY_ID: "1", CHANNABLE_ALLOW_WRITE: "1" });
    const names = (await mcp.listTools()).tools.map((t) => t.name);
    expect(names.length).toBeGreaterThan(0);
    for (const w of WRITE_TOOL_NAMES) expect(names).not.toContain(w);
  });

  it("never reads process.env: a token there is not used", async () => {
    vi.stubEnv("CHANNABLE_API_TOKEN", "process-env-token");
    vi.stubEnv("CHANNABLE_COMPANY_ID", "99");
    const seen: string[] = [];
    vi.stubGlobal("fetch", async (_input: string, init: RequestInit = {}) => {
      seen.push(((init.headers ?? {}) as Record<string, string>).Authorization ?? "");
      return new Response("{}", { status: 200 });
    });
    const mcp = await connect({});
    const res: any = await mcp.callTool({ name: "channable_check_connection", arguments: { project_id: 5 } });
    expect(res.isError).toBe(true);
    expect(res.content[0].text).toMatch(/CHANNABLE_API_TOKEN is not set/);
    expect(seen).toEqual([]);
  });

  it("two servers send their own credentials upstream (fresh client per call)", async () => {
    const seen: Array<{ url: string; auth: string }> = [];
    vi.stubGlobal("fetch", async (input: string, init: RequestInit = {}) => {
      seen.push({ url: String(input), auth: ((init.headers ?? {}) as Record<string, string>).Authorization ?? "" });
      return new Response(JSON.stringify({ total: 0, error_count: 0, orders: [] }), { status: 200, headers: { "Content-Type": "application/json" } });
    });
    const a = await connect({ CHANNABLE_API_TOKEN: "token-a", CHANNABLE_COMPANY_ID: "11", CHANNABLE_PROJECT_ID: "21" });
    const b = await connect({ CHANNABLE_API_TOKEN: "token-b", CHANNABLE_COMPANY_ID: "12", CHANNABLE_PROJECT_ID: "22" });
    await a.callTool({ name: "channable_check_connection", arguments: {} });
    await b.callTool({ name: "channable_check_connection", arguments: {} });
    await a.callTool({ name: "channable_check_connection", arguments: {} });
    expect(seen).toEqual([
      { url: "https://api.channable.com/v2/companies/11/projects/21/orders?limit=1", auth: "Bearer token-a" },
      { url: "https://api.channable.com/v2/companies/12/projects/22/orders?limit=1", auth: "Bearer token-b" },
      { url: "https://api.channable.com/v2/companies/11/projects/21/orders?limit=1", auth: "Bearer token-a" },
    ]);
  });

  it("refuses a company id that is not a number, so it cannot change the path", async () => {
    const seen: string[] = [];
    vi.stubGlobal("fetch", async (input: string) => {
      seen.push(String(input));
      return new Response("{}", { status: 200 });
    });
    const mcp = await connect({ CHANNABLE_API_TOKEN: "k", CHANNABLE_COMPANY_ID: "1/../../x", CHANNABLE_PROJECT_ID: "2" });
    const res: any = await mcp.callTool({ name: "channable_list_orders", arguments: {} });
    expect(res.isError).toBe(true);
    expect(res.content[0].text).toMatch(/CHANNABLE_COMPANY_ID/);
    expect(seen).toEqual([]);
  });
});
