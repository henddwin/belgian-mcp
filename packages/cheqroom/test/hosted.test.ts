// Checks src/hosted.ts against the hosting contract (hosted/src/contract.ts).
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { HOSTED, createHostedServer } from "../src/hosted.js";
import { WRITE_TOOL_NAMES } from "../src/tools.js";

const ROOT = join(import.meta.dirname, "..");
const ME = JSON.stringify({ _id: "QBw45jhfXdTfrj5cQLEw27", group: { itemFlags: [] } });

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
    expect(HOSTED.slug).toBe("cheqroom");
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
    const mcp = await connect({ CHEQROOM_API_KEY: "k", CHEQROOM_USER_ID: "u1", CHEQROOM_ALLOW_WRITE: "1" });
    const names = (await mcp.listTools()).tools.map((t) => t.name);
    expect(names.length).toBeGreaterThan(0);
    for (const w of WRITE_TOOL_NAMES) expect(names).not.toContain(w);
  });

  it("never reads process.env: a key there is not used", async () => {
    vi.stubEnv("CHEQROOM_API_KEY", "process-env-key");
    vi.stubEnv("CHEQROOM_USER_ID", "processuser");
    const seen: string[] = [];
    vi.stubGlobal("fetch", async (_input: string, init: RequestInit = {}) => {
      seen.push(((init.headers ?? {}) as Record<string, string>).Authorization ?? "");
      return new Response("{}", { status: 200 });
    });
    const mcp = await connect({});
    const res: any = await mcp.callTool({ name: "cheqroom_list_item_flags", arguments: {} });
    expect(res.isError).toBe(true);
    expect(res.content[0].text).toMatch(/CHEQROOM_API_KEY is not set/);
    expect(seen).toEqual([]);
  });

  it("two servers send their own credentials upstream (fresh client per call)", async () => {
    const seen: Array<{ url: string; auth: string }> = [];
    vi.stubGlobal("fetch", async (input: string, init: RequestInit = {}) => {
      seen.push({ url: String(input), auth: ((init.headers ?? {}) as Record<string, string>).Authorization ?? "" });
      return new Response(ME, { status: 200, headers: { "Content-Type": "application/json" } });
    });
    const a = await connect({ CHEQROOM_API_KEY: "key-a", CHEQROOM_USER_ID: "userA" });
    const b = await connect({ CHEQROOM_API_KEY: "key-b", CHEQROOM_USER_ID: "userB" });
    await a.callTool({ name: "cheqroom_list_item_flags", arguments: {} });
    await b.callTool({ name: "cheqroom_list_item_flags", arguments: {} });
    await a.callTool({ name: "cheqroom_list_item_flags", arguments: {} });
    const q = "?_fields=group.itemFlags";
    expect(seen).toEqual([
      { url: `https://api.cheqroom.com/api/latest/userA/null/jwt/users/call/me${q}`, auth: "Bearer key-a" },
      { url: `https://api.cheqroom.com/api/latest/userB/null/jwt/users/call/me${q}`, auth: "Bearer key-b" },
      { url: `https://api.cheqroom.com/api/latest/userA/null/jwt/users/call/me${q}`, auth: "Bearer key-a" },
    ]);
  });

  it("refuses a caller-sent user id that would change the path or host", async () => {
    const seen: string[] = [];
    vi.stubGlobal("fetch", async (input: string) => {
      seen.push(String(input));
      return new Response(ME, { status: 200 });
    });
    for (const userId of ["../evil", "a/b", "x?y=1", "@evil.test", "a b"]) {
      const mcp = await connect({ CHEQROOM_API_KEY: "k", CHEQROOM_USER_ID: userId });
      const res: any = await mcp.callTool({ name: "cheqroom_list_item_flags", arguments: {} });
      expect(res.isError, userId).toBe(true);
      expect(res.content[0].text).toMatch(/CHEQROOM_USER_ID must be a Cheqroom id/);
    }
    expect(seen).toEqual([]);
  });
});
