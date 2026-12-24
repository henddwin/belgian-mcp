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

const creds = (tenant: string, id: string) => ({ PROTIME_TENANT: tenant, PROTIME_CLIENT_ID: id, PROTIME_CLIENT_SECRET: `secret-${id}` });

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("hosted adapter", () => {
  it("HOSTED has a valid shape and every variable is documented in .env.example", () => {
    expect(HOSTED.slug).toBe("protime");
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
    const mcp = await connect({ ...creds("acme", "a"), PROTIME_ALLOW_WRITE: "1" });
    const names = (await mcp.listTools()).tools.map((t) => t.name);
    expect(names.length).toBeGreaterThan(0);
    for (const w of WRITE_TOOL_NAMES) expect(names).not.toContain(w);
  });

  it("never reads process.env: credentials there are not used", async () => {
    vi.stubEnv("PROTIME_TENANT", "acme");
    vi.stubEnv("PROTIME_CLIENT_ID", "process-env-id");
    vi.stubEnv("PROTIME_CLIENT_SECRET", "process-env-secret");
    const seen: string[] = [];
    vi.stubGlobal("fetch", async (input: string) => {
      seen.push(String(input));
      return new Response("{}", { status: 200 });
    });
    const mcp = await connect({});
    const res: any = await mcp.callTool({ name: "protime_get_status", arguments: {} });
    expect(res.isError).toBe(true);
    expect(res.content[0].text).toMatch(/PROTIME_TENANT, PROTIME_CLIENT_ID, PROTIME_CLIENT_SECRET are not set/);
    expect(seen).toEqual([]);
  });

  it("two servers use their own tenant and credentials (fresh client and token per call)", async () => {
    const seen: string[] = [];
    vi.stubGlobal("fetch", async (input: string, init: RequestInit = {}) => {
      const url = String(input);
      if (url.includes("/connect/token")) {
        const id = new URLSearchParams(String(init.body)).get("client_id");
        seen.push(`token ${url} ${id}`);
        return new Response(JSON.stringify({ access_token: `tok-${id}`, expires_in: 1800, token_type: "Bearer", scope: "connector-protimeapi-all.read" }), { status: 200 });
      }
      seen.push(`api ${url} ${((init.headers ?? {}) as Record<string, string>).Authorization}`);
      return new Response(JSON.stringify({ value: [] }), { status: 200 });
    });
    const a = await connect(creds("acme", "a"));
    const b = await connect({ ...creds("globex", "b"), PROTIME_ENVIRONMENT: "sandbox" });
    await a.callTool({ name: "protime_list_departments", arguments: {} });
    await b.callTool({ name: "protime_list_departments", arguments: {} });
    expect(seen).toEqual([
      "token https://authentication.myprotime.eu/tenants/acme/connect/token a",
      "api https://acme.myprotime.eu/connector/protimeapi/api/v1/departments Bearer tok-a",
      "token https://authentication.myprotimesandbox.eu/tenants/globex/connect/token b",
      "api https://globex.myprotimesandbox.eu/connector/protimeapi/api/v1/departments Bearer tok-b",
    ]);
  });

  it("refuses a caller-chosen tenant or environment that would leave Protime's domains", () => {
    for (const tenant of ["evil.test", "acme.evil.test", "https://evil.test", "acme/../x", "acme:8443"]) {
      expect(() => createHostedServer(creds(tenant, "a"), { allowWrite: false }), tenant).toThrow(/tenant name only/);
    }
    expect(() => createHostedServer({ ...creds("acme", "a"), PROTIME_ENVIRONMENT: "evil.test" }, { allowWrite: false })).toThrow(/production" or "sandbox/);
  });
});
