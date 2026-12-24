import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { HOSTED, createHostedServer } from "../src/hosted.js";

const envExample = readFileSync(join(import.meta.dirname, "..", ".env.example"), "utf8");

async function connectServer(env: Record<string, string | undefined>) {
  const server = createHostedServer(env, { allowWrite: false });
  const [a, b] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "test", version: "1.0.0" });
  await Promise.all([server.connect(a), client.connect(b)]);
  return client;
}

afterEach(() => vi.unstubAllGlobals());

describe("hosted adapter", () => {
  it("has a valid HOSTED shape", () => {
    expect(HOSTED.slug).toBe("nbb-cbso");
    expect(HOSTED.kind).toBe("public");
    expect(HOSTED.hostable).toBe(true);
    expect(HOSTED.oauth).toBeUndefined();
    const all = [...HOSTED.credentialVars, ...(HOSTED.hostVars ?? []), ...(HOSTED.requiredAnyOf ?? []).flat()];
    for (const v of all) {
      expect(envExample).toMatch(new RegExp(`^#?\\s*${v}=`, "m"));
      expect(v).not.toMatch(/MCP_ACCESS_KEY|^PORT$|PUBLIC_URL|TOKEN_DIR|ALLOW_WRITE|CACHE|TIMEOUT|BASE_URL/);
    }
    for (const g of HOSTED.requiredAnyOf ?? []) for (const v of g) expect(HOSTED.credentialVars).toContain(v);
  });

  it("lists only read-only tools, even when env asks for writes", async () => {
    const client = await connectServer({ NBB_CBSO_SUBSCRIPTION_KEY: "k", NBB_CBSO_ALLOW_WRITE: "true" });
    const { tools } = await client.listTools();
    expect(tools.length).toBeGreaterThan(0);
    for (const t of tools) {
      expect(t.annotations?.readOnlyHint).toBe(true);
      expect(t.annotations?.destructiveHint).not.toBe(true);
      expect(t.name).not.toMatch(/create|update|delete|post|put|write|set_/);
    }
  });

  it("sends each caller's own key upstream and ignores a base URL override", async () => {
    const seen: { host: string; key: string; path: string }[] = [];
    vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
      const u = new URL(url);
      const headers = init.headers as Record<string, string>;
      seen.push({ host: u.host, key: headers["NBB-CBSO-Subscription-Key"], path: u.pathname });
      return new Response("[]", { status: 200, headers: { "Content-Type": "application/json" } });
    });
    const a = await connectServer({ NBB_CBSO_SUBSCRIPTION_KEY: "key-of-a", NBB_CBSO_BASE_URL: "https://evil.example" });
    const b = await connectServer({ NBB_CBSO_SUBSCRIPTION_KEY: "key-of-b" });
    const args = { name: "nbb_cbso_list_filings", arguments: { enterprise_number: "0203.201.340" } };
    await a.callTool(args);
    await b.callTool(args);
    await a.callTool(args); // a's cache answers this; b must not have filled a's cache or the other way round
    expect(seen.map((s) => s.key)).toEqual(["key-of-a", "key-of-b"]);
    for (const s of seen) expect(s.host).toBe("ws.cbso.nbb.be");
  });

  it("uses the uat host when the caller selects it", async () => {
    const hosts: string[] = [];
    vi.stubGlobal("fetch", async (url: string) => {
      hosts.push(new URL(url).host);
      return new Response("[]", { status: 200, headers: { "Content-Type": "application/json" } });
    });
    const c = await connectServer({ NBB_CBSO_SUBSCRIPTION_KEY: "k", NBB_CBSO_ENV: "uat" });
    await c.callTool({ name: "nbb_cbso_list_filings", arguments: { enterprise_number: "0203.201.340" } });
    expect(hosts).toEqual(["ws.uat2.cbso.nbb.be"]);
  });
});
