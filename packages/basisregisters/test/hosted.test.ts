import { afterEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { HOSTED, createHostedServer } from "../src/hosted.js";
import { TOOL_NAMES } from "../src/tools.js";
import { fixture } from "./helpers.js";

const ROOT = join(import.meta.dirname, "..");

async function connectHosted(env: Record<string, string | undefined>) {
  const server = createHostedServer(env, { allowWrite: false });
  const [a, b] = InMemoryTransport.createLinkedPair();
  const mcp = new Client({ name: "test", version: "1.0.0" });
  await Promise.all([server.connect(a), mcp.connect(b)]);
  return mcp;
}

/** Stubs global fetch; records URL and headers of every request. */
function stubFetch() {
  const requests: { url: URL; headers: Record<string, string> }[] = [];
  vi.stubGlobal("fetch", async (input: string, init: RequestInit) => {
    const url = new URL(input);
    requests.push({ url, headers: { ...(init.headers as Record<string, string>) } });
    const name = url.pathname === "/v2/gemeenten/44021" ? "gemeente-44021" : "geo-suggestion-docsample";
    return new Response(fixture(name), { status: 200, headers: { "Content-Type": "application/json" } });
  });
  return requests;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("hosted adapter", () => {
  it("exports a valid HOSTED spec whose variables are documented in .env.example", () => {
    expect(HOSTED.slug).toBe("basisregisters");
    expect(HOSTED.kind).toBe("public");
    expect(HOSTED.hostable).toBe(true);
    expect(HOSTED.notHostableReason).toBeUndefined();
    expect(HOSTED.oauth).toBeUndefined();
    const example = readFileSync(join(ROOT, ".env.example"), "utf8");
    const vars = [...HOSTED.credentialVars, ...(HOSTED.hostVars ?? []), ...(HOSTED.requiredAnyOf ?? []).flat()];
    expect(vars.length).toBeGreaterThan(0);
    for (const v of vars) {
      expect(v).toMatch(/^[A-Z][A-Z0-9_]*$/);
      expect(example).toMatch(new RegExp(`^#?\\s*${v}=`, "m"));
      expect(v).not.toMatch(/^(MCP_ACCESS_KEY|PORT|PUBLIC_URL|TOKEN_DIR)$|_ALLOW_WRITE$/);
    }
  });

  it("lists only read tools, even when env asks for writes", async () => {
    const mcp = await connectHosted({ BASISREGISTERS_ALLOW_WRITE: "true" });
    const { tools } = await mcp.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual([...TOOL_NAMES].sort());
    for (const t of tools) {
      expect(t.annotations?.readOnlyHint).toBe(true);
      expect(t.annotations?.destructiveHint).not.toBe(true);
    }
  });

  it("two servers with different keys each send their own key, and never to Geopunt", async () => {
    const requests = stubFetch();
    const a = await connectHosted({ BASISREGISTERS_API_KEY: "key-of-caller-a" });
    const b = await connectHosted({ BASISREGISTERS_API_KEY: "key-of-caller-b" });
    const none = await connectHosted({});

    await a.callTool({ name: "basisregisters_get_municipality", arguments: { nisCode: "44021" } });
    await b.callTool({ name: "basisregisters_get_municipality", arguments: { nisCode: "44021" } });
    await none.callTool({ name: "basisregisters_get_municipality", arguments: { nisCode: "44021" } });
    await a.callTool({ name: "basisregisters_suggest_addresses", arguments: { query: "Kerkstraat 1 Gent" } });

    expect(requests.length).toBe(4);
    expect(requests[0].headers["x-api-key"]).toBe("key-of-caller-a");
    expect(requests[1].headers["x-api-key"]).toBe("key-of-caller-b");
    expect(requests[2].headers["x-api-key"]).toBeUndefined();
    expect(requests[3].url.host).toBe("geo.api.vlaanderen.be");
    expect(requests[3].headers["x-api-key"]).toBeUndefined();
  });

  it("ignores base URL overrides from env, so the key cannot be sent to another host", async () => {
    const requests = stubFetch();
    const mcp = await connectHosted({ BASISREGISTERS_API_KEY: "k", BASISREGISTERS_BASE_URL: "https://evil.example" });
    await mcp.callTool({ name: "basisregisters_get_municipality", arguments: { nisCode: "44021" } });
    expect(requests[0].url.host).toBe("api.basisregisters.vlaanderen.be");
  });
});
