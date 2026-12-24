import { afterEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { HOSTED, createHostedServer } from "../src/hosted.js";
import { PontoClient } from "../src/client.js";
import { allToolSpecs } from "../src/tools.js";

const ROOT = join(import.meta.dirname, "..");
const WRITE_TOOLS = allToolSpecs(new PontoClient({ clientId: "x", clientSecret: "y" }))
  .filter((t) => t.write)
  .map((t) => t.name);

async function connectHosted(env: Record<string, string | undefined>) {
  const server = createHostedServer(env, { allowWrite: false });
  const [a, b] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "hosted-test", version: "1.0.0" });
  await Promise.all([server.connect(a), client.connect(b)]);
  return client;
}

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

afterEach(() => vi.unstubAllGlobals());

describe("HOSTED", () => {
  it("has a valid shape", () => {
    expect(HOSTED.slug).toBe("ponto");
    expect(HOSTED.kind).toBe("account");
    expect(HOSTED.hostable).toBe(true);
    expect(HOSTED.oauth).toBeUndefined();
    expect(HOSTED.credentialVars.length).toBeGreaterThan(0);
    for (const group of HOSTED.requiredAnyOf ?? []) for (const v of group) expect(HOSTED.credentialVars).toContain(v);
    for (const v of [...HOSTED.credentialVars, ...(HOSTED.hostVars ?? [])]) {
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
    expect(WRITE_TOOLS.length).toBeGreaterThan(0);
    const client = await connectHosted({ PONTO_CLIENT_ID: "id", PONTO_CLIENT_SECRET: "secret", PONTO_ALLOW_WRITE: "1" });
    const names = (await client.listTools()).tools.map((t) => t.name);
    expect(names).toContain("ponto_list_accounts");
    for (const w of WRITE_TOOLS) expect(names).not.toContain(w);
  });

  it("sends each caller's own credentials upstream and keeps tokens apart", async () => {
    const seen: { url: string; auth: string }[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string, init: RequestInit = {}) => {
        const url = String(input);
        const auth = (init.headers as Record<string, string>).Authorization;
        seen.push({ url, auth });
        if (url.endsWith("/oauth2/token")) {
          const [id] = Buffer.from(auth.replace("Basic ", ""), "base64").toString().split(":");
          return json({ access_token: `token-of-${id}`, expires_in: 1800, scope: "ai", token_type: "bearer" });
        }
        return json({ data: [], links: {} });
      }),
    );
    const one = await connectHosted({ PONTO_CLIENT_ID: "id-one", PONTO_CLIENT_SECRET: "s1" });
    const two = await connectHosted({
      PONTO_CLIENT_ID: "id-two",
      PONTO_CLIENT_SECRET: "s2",
      PONTO_API_BASE: "https://evil.example.com",
    });
    const r1: any = await one.callTool({ name: "ponto_list_accounts", arguments: {} });
    const r2: any = await two.callTool({ name: "ponto_list_accounts", arguments: {} });
    expect(r1.isError).toBeFalsy();
    expect(r2.isError).toBeFalsy();

    const basic = (id: string, s: string) => `Basic ${Buffer.from(`${id}:${s}`).toString("base64")}`;
    const tokenCalls = seen.filter((c) => c.url.endsWith("/oauth2/token"));
    expect(tokenCalls.map((c) => c.auth)).toEqual([basic("id-one", "s1"), basic("id-two", "s2")]);
    const apiCalls = seen.filter((c) => !c.url.endsWith("/oauth2/token"));
    expect(apiCalls.map((c) => c.auth)).toEqual(["Bearer token-of-id-one", "Bearer token-of-id-two"]);
    // a caller cannot redirect the client secret elsewhere
    for (const c of seen) expect(c.url.startsWith("https://api.myponto.com/")).toBe(true);
  });

  it("reports missing credentials as a tool error", async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    const client = await connectHosted({});
    const r: any = await client.callTool({ name: "ponto_list_accounts", arguments: {} });
    expect(r.isError).toBe(true);
    expect(r.content[0].text).toMatch(/PONTO_CLIENT_ID/);
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
