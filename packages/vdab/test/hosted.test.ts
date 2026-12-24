import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { HOSTED, createHostedServer } from "../src/hosted.js";
import { TOOL_NAMES } from "../src/tools.js";
import { KEY_HEADER } from "../src/client.js";
import { mockFetch } from "./helpers.js";

const ROOT = join(import.meta.dirname, "..");
const ROUTES: [RegExp, string][] = [[/\/competent\/v2\/search(\/[^/]+)?$/, "search"]];

async function connectHosted(env: Record<string, string | undefined>) {
  const server = createHostedServer(env, { allowWrite: false });
  const [a, b] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "hosted-test", version: "1.0.0" });
  await Promise.all([server.connect(a), client.connect(b)]);
  return client;
}

const SEARCH = { name: "vdab_search_competent", arguments: { searchValue: "verpleegkundige" } };

afterEach(() => vi.unstubAllGlobals());

describe("hosted adapter", () => {
  it("HOSTED has a valid shape and every variable is documented", () => {
    expect(HOSTED.slug).toBe("vdab");
    expect(HOSTED.kind).toBe("public");
    expect(HOSTED.hostable).toBe(true);
    expect(HOSTED.oauth).toBeUndefined();
    const example = readFileSync(join(ROOT, ".env.example"), "utf8");
    const vars = [...HOSTED.credentialVars, ...(HOSTED.hostVars ?? []), ...(HOSTED.requiredAnyOf ?? []).flat()];
    expect(vars.length).toBeGreaterThan(0);
    for (const v of vars) {
      expect(v).toMatch(/^[A-Z][A-Z0-9_]*$/);
      expect(example, v).toMatch(new RegExp(`^#?\\s*${v}=`, "m"));
    }
    for (const v of HOSTED.credentialVars) {
      expect(v).not.toMatch(/^(MCP_ACCESS_KEY|PORT|PUBLIC_URL|TOKEN_DIR)$|_ALLOW_WRITE$|CACHE|TIMEOUT|BASE_URL/);
    }
  });

  it("lists only read tools, even when env asks for writes", async () => {
    const client = await connectHosted({ VDAB_API_KEY: "k", VDAB_ALLOW_WRITE: "true" });
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual([...TOOL_NAMES].sort());
    for (const t of tools) {
      expect(t.annotations?.readOnlyHint, t.name).toBe(true);
      expect(t.annotations?.destructiveHint ?? false, t.name).toBe(false);
    }
  });

  it("two servers send their own key upstream, keep separate caches and ignore base URL overrides", async () => {
    const fx = mockFetch(ROUTES);
    vi.stubGlobal("fetch", fx.impl);
    const a = await connectHosted({ VDAB_API_KEY: "key-a", VDAB_COMPETENT_BASE_URL: "https://evil.example" });
    const b = await connectHosted({ VDAB_API_KEY: "key-b", VDAB_EVENTS_BASE_URL: "https://evil.example" });
    const ra: any = await a.callTool(SEARCH);
    const rb: any = await b.callTool(SEARCH);
    expect(ra.isError).toBeFalsy();
    expect(rb.isError).toBeFalsy();
    // the identical query from b is not served from a's cache
    expect(fx.requests.map((r) => r.headers[KEY_HEADER])).toEqual(["key-a", "key-b"]);
    for (const r of fx.requests) expect(new URL(r.url).host).toBe("api.vdab.be");
  });

  it("without a key the tool answers with a clear error, no request is sent", async () => {
    const fx = mockFetch(ROUTES);
    vi.stubGlobal("fetch", fx.impl);
    const c = await connectHosted({});
    const r: any = await c.callTool(SEARCH);
    expect(r.isError).toBe(true);
    expect(r.content[0].text).toContain("VDAB_API_KEY");
    expect(fx.requests).toHaveLength(0);
  });
});
