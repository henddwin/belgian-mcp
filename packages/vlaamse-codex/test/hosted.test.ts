import { afterEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { HOSTED, createHostedServer, type Env } from "../src/hosted.js";
import { TOOL_NAMES } from "../src/tools.js";
import { fixtureText } from "./helpers.js";

const ROOT = join(import.meta.dirname, "..");

async function connectHosted(env: Env) {
  const server = createHostedServer(env, { allowWrite: false });
  const [a, b] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "test", version: "1.0.0" });
  await Promise.all([server.connect(a), client.connect(b)]);
  return client;
}

function stubFetch() {
  const urls: string[] = [];
  vi.stubGlobal("fetch", (async (url: string) => {
    urls.push(String(url));
    return new Response(fixtureText("updated-until"), { status: 200, headers: { "Content-Type": "application/json" } });
  }) as unknown as typeof fetch);
  return urls;
}

afterEach(() => vi.unstubAllGlobals());

describe("hosted adapter", () => {
  it("HOSTED is a valid public spec and every variable is documented in .env.example", () => {
    expect(HOSTED.slug).toBe("vlaamse-codex");
    expect(HOSTED.kind).toBe("public");
    expect(HOSTED.hostable).toBe(true);
    expect(HOSTED.notHostableReason).toBeUndefined();
    expect(HOSTED.oauth).toBeUndefined();
    const example = readFileSync(join(ROOT, ".env.example"), "utf8");
    const vars = [...HOSTED.credentialVars, ...(HOSTED.hostVars ?? []), ...(HOSTED.requiredAnyOf ?? []).flat()];
    for (const v of vars) expect(example).toContain(v);
    for (const v of HOSTED.credentialVars) expect(v).not.toMatch(/MCP_ACCESS_KEY|^PORT$|PUBLIC_URL|TOKEN_DIR|ALLOW_WRITE|CACHE|TIMEOUT/);
  });

  it("registers only the read-only tools, even when env asks for writes", async () => {
    const client = await connectHosted({ VLAAMSE_CODEX_ALLOW_WRITE: "true" });
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual([...TOOL_NAMES].sort());
    for (const t of tools) {
      expect(t.annotations?.readOnlyHint).toBe(true);
      expect(t.annotations?.destructiveHint).toBe(false);
    }
  });

  it("ignores a base URL override from env and calls the official API", async () => {
    const urls = stubFetch();
    const client = await connectHosted({ VLAAMSE_CODEX_BASE_URL: "https://evil.example" });
    const res: any = await client.callTool({ name: "vlaamse_codex_get_updated_until", arguments: {} });
    expect(res.isError).toBeFalsy();
    expect(urls).toHaveLength(1);
    expect(new URL(urls[0]).origin).toBe("https://codex.opendata.api.vlaanderen.be");
  });

  it("two servers do not share a client or its cache", async () => {
    const urls = stubFetch();
    const a = await connectHosted({});
    const b = await connectHosted({});
    await a.callTool({ name: "vlaamse_codex_get_updated_until", arguments: {} });
    await a.callTool({ name: "vlaamse_codex_get_updated_until", arguments: {} }); // cached inside server a
    expect(urls).toHaveLength(1);
    await b.callTool({ name: "vlaamse_codex_get_updated_until", arguments: {} }); // b has its own empty cache
    expect(urls).toHaveLength(2);
  });
});
