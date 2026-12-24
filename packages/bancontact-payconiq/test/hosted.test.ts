import { afterEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { HOSTED, createHostedServer } from "../src/hosted.js";
import { WRITE_TOOL_NAMES } from "../src/tools.js";
import { fixture, searchPage } from "./helpers.js";

const ROOT = join(import.meta.dirname, "..");

async function connectHosted(env: Record<string, string | undefined>) {
  const server = createHostedServer(env, { allowWrite: false });
  const [a, b] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "hosted-test", version: "1.0.0" });
  await Promise.all([server.connect(a), client.connect(b)]);
  return client;
}

afterEach(() => vi.unstubAllGlobals());

describe("HOSTED", () => {
  it("has a valid shape", () => {
    expect(HOSTED.slug).toBe("bancontact-payconiq");
    expect(HOSTED.kind).toBe("account");
    expect(HOSTED.hostable).toBe(true);
    expect(HOSTED.credentialVars.length).toBeGreaterThan(0);
    for (const group of HOSTED.requiredAnyOf ?? []) for (const v of group) expect(HOSTED.credentialVars).toContain(v);
    for (const v of HOSTED.credentialVars) {
      expect(v).not.toMatch(/MCP_ACCESS_KEY|^PORT$|PUBLIC_URL|TOKEN_DIR|ALLOW_WRITE/);
    }
  });

  it("only names variables documented in .env.example", () => {
    const example = readFileSync(join(ROOT, ".env.example"), "utf8");
    const all = [...HOSTED.credentialVars, ...(HOSTED.hostVars ?? []), ...(HOSTED.requiredAnyOf ?? []).flat()];
    for (const v of all) expect(example).toMatch(new RegExp(`^#?\\s*${v}=`, "m"));
  });
});

describe("createHostedServer", () => {
  it("lists no write tool even when env turns writes on", async () => {
    const client = await connectHosted({ BANCONTACT_PAYCONIQ_API_KEY: "k1", BANCONTACT_PAYCONIQ_ALLOW_WRITE: "1" });
    const names = (await client.listTools()).tools.map((t) => t.name);
    expect(names).toContain("bancontact_payconiq_get_payment");
    for (const w of WRITE_TOOL_NAMES) expect(names).not.toContain(w);
  });

  it("sends each caller's own key upstream", async () => {
    const seen: { auth: string; url: string }[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string, init: RequestInit = {}) => {
        seen.push({ auth: (init.headers as Record<string, string>).Authorization, url: String(input) });
        return new Response(JSON.stringify(searchPage([fixture("payment-succeeded")])), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }),
    );
    const one = await connectHosted({ BANCONTACT_PAYCONIQ_API_KEY: "key-one" });
    const two = await connectHosted({ BANCONTACT_PAYCONIQ_API_KEY: "key-two", BANCONTACT_PAYCONIQ_ENV: "preprod" });
    const r1: any = await one.callTool({ name: "bancontact_payconiq_get_connection_status", arguments: {} });
    const r2: any = await two.callTool({ name: "bancontact_payconiq_get_connection_status", arguments: {} });
    expect(r1.isError).toBeFalsy();
    expect(r2.isError).toBeFalsy();
    expect(seen).toHaveLength(2);
    expect(seen[0]).toEqual({ auth: "Bearer key-one", url: expect.stringContaining("merchant.api.bancontact.net") });
    expect(seen[1]).toEqual({ auth: "Bearer key-two", url: expect.stringContaining("merchant.api.preprod.bancontact.net") });
  });

  it("ignores a caller-supplied base URL override", async () => {
    const urls: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string) => {
        urls.push(String(input));
        return new Response(JSON.stringify(searchPage([])), { status: 200, headers: { "Content-Type": "application/json" } });
      }),
    );
    const c = await connectHosted({ BANCONTACT_PAYCONIQ_API_KEY: "k", BANCONTACT_PAYCONIQ_BASE_URL: "https://evil.example" });
    await c.callTool({ name: "bancontact_payconiq_get_connection_status", arguments: {} });
    expect(urls[0]).toMatch(/^https:\/\/merchant\.api\.bancontact\.net\//);
  });
});
