// Checks src/hosted.ts against the hosting contract (hosted/src/contract.ts).
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { HOSTED, createHostedServer } from "../src/hosted.js";
import { WRITE_TOOL_NAMES } from "../src/tools.js";

const ROOT = join(import.meta.dirname, "..");
const FULL = { TICKETMATIC_ACCOUNT: "demo", TICKETMATIC_ACCESS_KEY: "ak", TICKETMATIC_SECRET_KEY: "sk" };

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
    expect(HOSTED.slug).toBe("ticketmatic");
    expect(HOSTED.kind).toBe("account");
    expect(HOSTED.hostable).toBe(true);
    expect(HOSTED.oauth).toBeUndefined();
    const vars = [...HOSTED.credentialVars, ...(HOSTED.hostVars ?? []), ...(HOSTED.requiredAnyOf ?? []).flat()];
    const example = readFileSync(join(ROOT, ".env.example"), "utf8");
    for (const v of vars) expect(example).toMatch(new RegExp(`^#?\\s*${v}=`, "m"));
    for (const group of HOSTED.requiredAnyOf ?? []) for (const v of group) expect(HOSTED.credentialVars).toContain(v);
    for (const v of HOSTED.credentialVars) expect(v).not.toMatch(/ALLOW_WRITE|MCP_ACCESS_KEY|^PORT$/);
    // No URL, host or base variable: the Ticketmatic host is fixed.
    for (const v of HOSTED.credentialVars) expect(v).not.toMatch(/_(URL|HOST|BASE)$/);
  });

  it("lists no write tool, even when env turns writes on", async () => {
    const mcp = await connect({ ...FULL, TICKETMATIC_ALLOW_WRITE: "1" });
    const names = (await mcp.listTools()).tools.map((t) => t.name);
    expect(names.length).toBeGreaterThan(0);
    for (const w of WRITE_TOOL_NAMES) expect(names).not.toContain(w);
  });

  it("never reads process.env: keys there are not used", async () => {
    vi.stubEnv("TICKETMATIC_ACCOUNT", "envaccount");
    vi.stubEnv("TICKETMATIC_ACCESS_KEY", "process-env-key");
    vi.stubEnv("TICKETMATIC_SECRET_KEY", "process-env-secret");
    const seen: string[] = [];
    vi.stubGlobal("fetch", async (input: string) => {
      seen.push(String(input));
      return new Response("{}", { status: 200 });
    });
    const mcp = await connect({});
    const res: any = await mcp.callTool({ name: "ticketmatic_get_account", arguments: {} });
    expect(res.isError).toBe(true);
    expect(res.content[0].text).toMatch(/TICKETMATIC_ACCOUNT, TICKETMATIC_ACCESS_KEY, TICKETMATIC_SECRET_KEY not set/);
    expect(seen).toEqual([]);
  });

  it("two servers send their own credentials upstream (fresh client per call)", async () => {
    const seen: Array<{ url: string; auth: string }> = [];
    vi.stubGlobal("fetch", async (input: string, init: RequestInit = {}) => {
      const auth = ((init.headers ?? {}) as Record<string, string>).Authorization ?? "";
      seen.push({ url: String(input), auth: auth.split(" ts=")[0] });
      return new Response(JSON.stringify({ id: 1, name: "x" }), { status: 200, headers: { "Content-Type": "application/json" } });
    });
    const a = await connect({ TICKETMATIC_ACCOUNT: "venuea", TICKETMATIC_ACCESS_KEY: "key-a", TICKETMATIC_SECRET_KEY: "sa" });
    const b = await connect({ TICKETMATIC_ACCOUNT: "venueb", TICKETMATIC_ACCESS_KEY: "key-b", TICKETMATIC_SECRET_KEY: "sb" });
    await a.callTool({ name: "ticketmatic_get_account", arguments: {} });
    await b.callTool({ name: "ticketmatic_get_account", arguments: {} });
    await a.callTool({ name: "ticketmatic_get_account", arguments: {} });
    expect(seen).toEqual([
      { url: "https://apps.ticketmatic.com/api/1/venuea/tools/account", auth: "TM-HMAC-SHA256 key=key-a" },
      { url: "https://apps.ticketmatic.com/api/1/venueb/tools/account", auth: "TM-HMAC-SHA256 key=key-b" },
      { url: "https://apps.ticketmatic.com/api/1/venuea/tools/account", auth: "TM-HMAC-SHA256 key=key-a" },
    ]);
  });

  it("refuses an account value that could change the URL", () => {
    for (const account of ["https://evil.test", "demo/../x", "demo?x=1", "demo.evil.test", "de mo"]) {
      expect(() => createHostedServer({ ...FULL, TICKETMATIC_ACCOUNT: account }, { allowWrite: false }), account).toThrow(
        /TICKETMATIC_ACCOUNT must be the account short name/,
      );
    }
  });
});
