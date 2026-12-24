import { afterEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { HOSTED, createHostedServer } from "../src/hosted.js";
import { TOOL_NAMES } from "../src/tools.js";
import { fixture } from "./helpers.js";

const ROOT = join(import.meta.dirname, "..");

async function connect(env: Record<string, string | undefined>) {
  const server = createHostedServer(env, { allowWrite: false });
  const [a, b] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "hosted-test", version: "0.0.0" });
  await Promise.all([server.connect(a), client.connect(b)]);
  return client;
}

afterEach(() => vi.unstubAllGlobals());

describe("hosted adapter", () => {
  it("HOSTED has a valid shape and every var is documented in .env.example", () => {
    expect(HOSTED.slug).toBe("yuki");
    expect(HOSTED.kind).toBe("account");
    expect(HOSTED.hostable).toBe(true);
    expect(HOSTED.oauth).toBeUndefined();
    const example = readFileSync(join(ROOT, ".env.example"), "utf8");
    const vars = [...HOSTED.credentialVars, ...(HOSTED.hostVars ?? []), ...(HOSTED.requiredAnyOf ?? []).flat()];
    for (const v of vars) expect(example).toMatch(new RegExp(`^#?\\s*${v}=`, "m"));
    for (const group of HOSTED.requiredAnyOf ?? []) for (const v of group) expect(HOSTED.credentialVars).toContain(v);
    for (const v of HOSTED.credentialVars) expect(v).not.toMatch(/MCP_ACCESS_KEY|^PORT$|PUBLIC_URL|TOKEN_DIR|ALLOW_WRITE|BASE_URL|CACHE/);
  });

  it("lists only read tools, even when env asks for writes", async () => {
    const client = await connect({ YUKI_ACCESS_KEY: "k", YUKI_ADMINISTRATION_ID: "a", YUKI_ALLOW_WRITE: "true" });
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual([...TOOL_NAMES].sort());
    for (const t of tools) {
      expect(t.annotations?.readOnlyHint).toBe(true);
      expect(t.name).not.toMatch(/_(create|update|delete|send|book|upload|process)_/);
    }
  });

  it("two servers send their own credentials upstream and do not share sessions or caches", async () => {
    const seen: { url: string; body: string }[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init: RequestInit) => {
        const body = String(init.body);
        seen.push({ url: String(url), body });
        const method = String((init.headers as Record<string, string>).SOAPAction).replace(/"/g, "").split("/").pop()!;
        return new Response(fixture(method), { status: 200, headers: { "Content-Type": "text/xml" } });
      }),
    );
    const one = await connect({ YUKI_ACCESS_KEY: "key-one", YUKI_ADMINISTRATION_ID: "admin-one", YUKI_REGION: "be" });
    const two = await connect({ YUKI_ACCESS_KEY: "key-two", YUKI_ADMINISTRATION_ID: "admin-two", YUKI_REGION: "nl" });
    await one.callTool({ name: "yuki_get_net_revenue", arguments: { startDate: "2026-01-01", endDate: "2026-03-31" } });
    await two.callTool({ name: "yuki_get_net_revenue", arguments: { startDate: "2026-01-01", endDate: "2026-03-31" } });

    const auth = seen.filter((r) => r.body.includes("<Authenticate"));
    expect(auth).toHaveLength(2);
    expect(auth[0].body).toContain("<accessKey>key-one</accessKey>");
    expect(auth[0].url).toMatch(/^https:\/\/api\.yukiworks\.be\/ws\//);
    expect(auth[1].body).toContain("<accessKey>key-two</accessKey>");
    expect(auth[1].url).toMatch(/^https:\/\/api\.yukiworks\.nl\/ws\//);
    const data = seen.filter((r) => !r.body.includes("<Authenticate"));
    expect(data.some((r) => r.body.includes("admin-one"))).toBe(true);
    expect(data.some((r) => r.body.includes("admin-two"))).toBe(true);
  });

  it("ignores YUKI_BASE_URL from callers", async () => {
    const urls: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init: RequestInit) => {
        urls.push(String(url));
        const method = String((init.headers as Record<string, string>).SOAPAction).replace(/"/g, "").split("/").pop()!;
        return new Response(fixture(method), { status: 200, headers: { "Content-Type": "text/xml" } });
      }),
    );
    const client = await connect({ YUKI_ACCESS_KEY: "k", YUKI_ADMINISTRATION_ID: "a", YUKI_BASE_URL: "https://evil.example/" });
    await client.callTool({ name: "yuki_get_administration", arguments: {} });
    expect(urls.length).toBeGreaterThan(0);
    for (const u of urls) expect(u).toMatch(/^https:\/\/api\.yukiworks\.be\/ws\//);
  });
});
