import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { HOSTED, createHostedServer } from "../src/hosted.js";
import { FEED_TOOL_NAMES, WRITE_TOOL_NAMES } from "../src/tools.js";

const ROOT = join(import.meta.dirname, "..");

async function connect(env: Record<string, string | undefined>) {
  const server = createHostedServer(env, { allowWrite: false });
  const [a, b] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "hosted-test", version: "1.0.0" });
  await Promise.all([server.connect(a), client.connect(b)]);
  return client;
}

afterEach(() => vi.unstubAllGlobals());

describe("hosted adapter", () => {
  it("HOSTED has a valid shape and every variable is documented in .env.example", () => {
    expect(HOSTED.slug).toBe("twikey");
    expect(HOSTED.kind).toBe("account");
    expect(HOSTED.hostable).toBe(true);
    expect(HOSTED.oauth).toBeUndefined();
    const vars = [...HOSTED.credentialVars, ...(HOSTED.hostVars ?? []), ...(HOSTED.requiredAnyOf ?? []).flat()];
    const example = readFileSync(join(ROOT, ".env.example"), "utf8");
    for (const v of vars) expect(example).toMatch(new RegExp(`^#?\\s*${v}=`, "m"));
    for (const group of HOSTED.requiredAnyOf ?? []) for (const v of group) expect(HOSTED.credentialVars).toContain(v);
    for (const v of HOSTED.credentialVars) expect(v).not.toMatch(/ALLOW_WRITE|ENABLE_FEEDS|MCP_ACCESS_KEY|^PORT$/);
  });

  it("lists no write or feed tool, even when env turns them on", async () => {
    const client = await connect({ TWIKEY_API_KEY: "k", TWIKEY_ALLOW_WRITE: "1", TWIKEY_ENABLE_FEEDS: "1" });
    const names = (await client.listTools()).tools.map((t) => t.name);
    expect(names.length).toBeGreaterThan(0);
    for (const w of [...WRITE_TOOL_NAMES, ...FEED_TOOL_NAMES]) expect(names).not.toContain(w);
  });

  it("two servers send their own credentials upstream", async () => {
    const seen: Array<{ url: string; apiToken: string | null; auth: string | null }> = [];
    vi.stubGlobal("fetch", async (input: string, init: RequestInit = {}) => {
      const url = String(input);
      const headers = (init.headers ?? {}) as Record<string, string>;
      if (url.endsWith("/creditor") && init.method === "POST") {
        const apiToken = new URLSearchParams(String(init.body)).get("apiToken");
        seen.push({ url, apiToken, auth: null });
        return new Response("{}", { status: 200, headers: { Authorization: `session-${apiToken}` } });
      }
      seen.push({ url, apiToken: null, auth: headers.Authorization ?? null });
      return new Response(JSON.stringify({ Contracts: [] }), { status: 200, headers: { "Content-Type": "application/json" } });
    });

    const a = await connect({ TWIKEY_API_KEY: "key-a", TWIKEY_API_URL: "https://api.beta.twikey.com" });
    const b = await connect({ TWIKEY_API_KEY: "key-b" });
    await a.callTool({ name: "twikey_check_connection", arguments: {} });
    await b.callTool({ name: "twikey_check_connection", arguments: {} });
    await a.callTool({ name: "twikey_search_mandates", arguments: { email: "a@example.com" } });
    await b.callTool({ name: "twikey_search_mandates", arguments: { email: "b@example.com" } });

    const logins = seen.filter((s) => s.apiToken !== null);
    expect(logins.map((l) => l.apiToken)).toEqual(["key-a", "key-b"]);
    expect(logins[0].url).toBe("https://api.beta.twikey.com/creditor");
    expect(logins[1].url).toBe("https://api.twikey.com/creditor");
    const authed = seen.filter((s) => s.auth !== null);
    expect(authed.length).toBe(2);
    for (const r of authed) {
      if (r.url.startsWith("https://api.beta.twikey.com")) expect(r.auth).toBe("session-key-a");
      else expect(r.auth).toBe("session-key-b");
    }
  });
});
