import { afterEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { HOSTED, createHostedServer } from "../src/hosted.js";
import { toolNames } from "../src/tools.js";
import { SAMPLES } from "./helpers.js";

const ROOT = join(import.meta.dirname, "..");
const WRITE_TOOLS = toolNames(true).filter((n) => !toolNames(false).includes(n));

async function connect(env: Record<string, string | undefined>) {
  const server = createHostedServer(env, { allowWrite: false });
  const [a, b] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "test", version: "1.0.0" });
  await Promise.all([server.connect(a), client.connect(b)]);
  return client;
}

function stubFetch() {
  const sent: { url: string; headers: Record<string, string> }[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init: RequestInit) => {
      sent.push({ url: String(url), headers: init.headers as Record<string, string> });
      return new Response(JSON.stringify(SAMPLES["GET /workspaces"] ?? []), { status: 200 });
    }),
  );
  return sent;
}

afterEach(() => vi.unstubAllGlobals());

describe("hosted adapter", () => {
  it("HOSTED has a valid shape and every variable is documented in .env.example", () => {
    expect(HOSTED.slug).toBe("strobbo");
    expect(HOSTED.kind).toBe("account");
    expect(HOSTED.hostable).toBe(true);
    expect(HOSTED.oauth).toBeUndefined();
    const env = readFileSync(join(ROOT, ".env.example"), "utf8");
    const vars = new Set([...HOSTED.credentialVars, ...(HOSTED.hostVars ?? []), ...(HOSTED.requiredAnyOf ?? []).flat()]);
    for (const v of vars) expect(env, v).toMatch(new RegExp(`^#?\\s*${v}=`, "m"));
    for (const group of HOSTED.requiredAnyOf ?? []) for (const v of group) expect(HOSTED.credentialVars).toContain(v);
    for (const v of HOSTED.credentialVars) expect(v).not.toMatch(/ALLOW_WRITE|MCP_ACCESS_KEY|^PORT$|PUBLIC_URL|TOKEN_DIR|CACHE|BASE_URL/);
  });

  it("registers no write tool even when env sets STROBBO_ALLOW_WRITE=1", async () => {
    expect(WRITE_TOOLS.length).toBeGreaterThan(0);
    const client = await connect({ STROBBO_API_KEY: "key-a", STROBBO_ALLOW_WRITE: "1" });
    const { tools } = await client.listTools();
    expect(tools.length).toBeGreaterThan(0);
    for (const t of tools) expect(WRITE_TOOLS).not.toContain(t.name);
  });

  it("two servers send their own credentials upstream and ignore a base URL override", async () => {
    const sent = stubFetch();
    const a = await connect({ STROBBO_API_KEY: "key-a", STROBBO_BASE_URL: "https://evil.example/api" });
    const b = await connect({ STROBBO_TENANT_POOL_API_KEY: "pool-b", STROBBO_COMPANY_EXTERNAL_IDENTIFIER: "company-b" });
    const args = { name: "strobbo_check_connection", arguments: {} };
    const ra: any = await a.callTool(args);
    const rb: any = await b.callTool(args);
    expect(ra.isError).toBeFalsy();
    expect(rb.isError).toBeFalsy();
    expect(sent).toHaveLength(2);
    expect(sent[0].headers.ApiKey).toBe("key-a");
    expect(sent[1].headers.ApiKey).toBeUndefined();
    expect(sent[1].headers.TenantPoolApiKey).toBe("pool-b");
    expect(sent[1].headers.CompanyExternalIdentifier).toBe("company-b");
    for (const s of sent) expect(s.url.startsWith("https://services.strobbo.com/api/")).toBe(true);
  });

  it("cache is per server: a second caller with the same query still calls upstream with its own key", async () => {
    const sent = stubFetch();
    const args = { name: "strobbo_list_workspaces", arguments: {} };
    await (await connect({ STROBBO_API_KEY: "key-a" })).callTool(args);
    await (await connect({ STROBBO_API_KEY: "key-b" })).callTool(args);
    expect(sent.map((s) => s.headers.ApiKey)).toEqual(["key-a", "key-b"]);
  });
});
