import { afterEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { HOSTED, createHostedServer } from "../src/hosted.js";
import { READ_TOOL_NAMES, WRITE_TOOL_NAMES } from "../src/tools.js";

const ROOT = join(import.meta.dirname, "..");

async function connectHosted(env: Record<string, string | undefined>) {
  const server = createHostedServer(env, { allowWrite: false });
  const [a, b] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "test", version: "1.0.0" });
  await Promise.all([server.connect(a), client.connect(b)]);
  return client;
}

afterEach(() => vi.unstubAllGlobals());

describe("hosted adapter", () => {
  it("HOSTED has a valid shape and every variable is documented", () => {
    expect(HOSTED.slug).toBe("flexmail");
    expect(HOSTED.kind).toBe("account");
    expect(HOSTED.hostable).toBe(true);
    expect(HOSTED.oauth).toBeUndefined();
    const env = readFileSync(join(ROOT, ".env.example"), "utf8");
    const all = [...HOSTED.credentialVars, ...(HOSTED.hostVars ?? []), ...(HOSTED.requiredAnyOf ?? []).flat()];
    for (const v of all) {
      expect(env, v).toContain(`${v}=`);
      expect(v).not.toMatch(/ALLOW_WRITE|MCP_ACCESS_KEY|^PORT$|PUBLIC_URL|TOKEN_DIR/);
    }
    for (const group of HOSTED.requiredAnyOf ?? []) for (const v of group) expect(HOSTED.credentialVars).toContain(v);
  });

  it("lists only read tools even when FLEXMAIL_ALLOW_WRITE=1", async () => {
    const client = await connectHosted({ FLEXMAIL_ACCOUNT_ID: "1", FLEXMAIL_PERSONAL_ACCESS_TOKEN: "t", FLEXMAIL_ALLOW_WRITE: "1" });
    const names = (await client.listTools()).tools.map((t) => t.name);
    expect(names.sort()).toEqual([...READ_TOOL_NAMES].sort());
    for (const w of WRITE_TOOL_NAMES) expect(names).not.toContain(w);
  });

  it("each server sends its own credentials, to the official API only", async () => {
    const seen: { url: string; auth: string }[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string | URL, init: RequestInit = {}) => {
        seen.push({ url: String(input), auth: (init.headers as Record<string, string>).Authorization });
        return new Response(JSON.stringify({ id: 1 }), { status: 200, headers: { "Content-Type": "application/hal+json" } });
      }),
    );
    const a = await connectHosted({ FLEXMAIL_ACCOUNT_ID: "111", FLEXMAIL_PERSONAL_ACCESS_TOKEN: "token-a" });
    const b = await connectHosted({
      FLEXMAIL_ACCOUNT_ID: "222",
      FLEXMAIL_PERSONAL_ACCESS_TOKEN: "token-b",
      FLEXMAIL_BASE_URL: "https://evil.example.com",
    });
    const basic = (id: string, t: string) => `Basic ${Buffer.from(`${id}:${t}`).toString("base64")}`;
    const authsOf = async (c: Client) => {
      const start = seen.length;
      await c.callTool({ name: "flexmail_get_account", arguments: {} });
      return [...new Set(seen.slice(start).map((s) => s.auth))];
    };
    expect(await authsOf(a)).toEqual([basic("111", "token-a")]);
    expect(await authsOf(b)).toEqual([basic("222", "token-b")]);
    expect(await authsOf(a)).toEqual([basic("111", "token-a")]);
    expect(seen.length).toBeGreaterThanOrEqual(3);
    for (const s of seen) expect(new URL(s.url).origin).toBe("https://api.flexmail.eu");
  });

  it("does not read process.env", async () => {
    vi.stubEnv("FLEXMAIL_ACCOUNT_ID", "999");
    vi.stubEnv("FLEXMAIL_PERSONAL_ACCESS_TOKEN", "from-process-env");
    const fetchMock = vi.fn(async () => new Response("{}", { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    const client = await connectHosted({});
    const res: any = await client.callTool({ name: "flexmail_get_account", arguments: {} });
    expect(res.isError).toBe(true);
    expect(fetchMock).not.toHaveBeenCalled();
    vi.unstubAllEnvs();
  });
});
