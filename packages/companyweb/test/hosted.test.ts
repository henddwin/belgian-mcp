import { afterEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { HOSTED, createHostedServer } from "../src/hosted.js";
import { WRITE_TOOL_NAMES } from "../src/tools.js";
import { fixture, sentValue } from "./helpers.js";

const ROOT = join(import.meta.dirname, "..");

function creds(n: string) {
  return {
    COMPANYWEB_LOGIN: `login-${n}`,
    COMPANYWEB_PASSWORD: `password-${n}`,
    COMPANYWEB_SERVICE_INTEGRATOR: `integrator-${n}`,
    COMPANYWEB_INTEGRATOR_SECRET: `secret-${n}`,
  };
}

async function connect(env: Record<string, string | undefined>) {
  const server = createHostedServer(env, { allowWrite: false });
  const [a, b] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "test", version: "1.0.0" });
  await Promise.all([server.connect(a), client.connect(b)]);
  return client;
}

function stubFetch() {
  const sent: { url: string; body: string }[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init: RequestInit) => {
      const body = String(init.body);
      sent.push({ url: String(url), body });
      const op = String((init.headers as Record<string, string>).SOAPAction).replace(/"/g, "").split("/").pop()!;
      return new Response(fixture(op), { status: 200, headers: { "Content-Type": "text/xml; charset=utf-8" } });
    }),
  );
  return sent;
}

afterEach(() => vi.unstubAllGlobals());

describe("hosted adapter", () => {
  it("HOSTED has a valid shape and every variable is documented in .env.example", () => {
    expect(HOSTED.slug).toBe("companyweb");
    expect(HOSTED.kind).toBe("account");
    expect(HOSTED.hostable).toBe(true);
    expect(HOSTED.oauth).toBeUndefined();
    const env = readFileSync(join(ROOT, ".env.example"), "utf8");
    const vars = new Set([...HOSTED.credentialVars, ...(HOSTED.hostVars ?? []), ...(HOSTED.requiredAnyOf ?? []).flat()]);
    for (const v of vars) expect(env, v).toMatch(new RegExp(`^#?\\s*${v}=`, "m"));
    for (const group of HOSTED.requiredAnyOf ?? []) for (const v of group) expect(HOSTED.credentialVars).toContain(v);
    for (const v of HOSTED.credentialVars) expect(v).not.toMatch(/ALLOW_WRITE|MCP_ACCESS_KEY|^PORT$|PUBLIC_URL|TOKEN_DIR|CACHE|BASE_URL/);
  });

  it("registers no write tool even when env sets COMPANYWEB_ALLOW_WRITE=1", async () => {
    const client = await connect({ ...creds("a"), COMPANYWEB_ALLOW_WRITE: "1" });
    const { tools } = await client.listTools();
    expect(tools.length).toBeGreaterThan(0);
    for (const t of tools) expect(WRITE_TOOL_NAMES as readonly string[]).not.toContain(t.name);
  });

  it("two servers send their own credentials upstream and ignore a base URL override", async () => {
    const sent = stubFetch();
    const a = await connect({ ...creds("a"), COMPANYWEB_BASE_URL: "https://evil.example/x" });
    const b = await connect(creds("b"));
    const args = { name: "companyweb_search_companies", arguments: { search_term: "Voorbeeld" } };
    const ra: any = await a.callTool(args);
    const rb: any = await b.callTool(args);
    expect(ra.isError).toBeFalsy();
    expect(rb.isError).toBeFalsy();
    expect(sent).toHaveLength(2);
    expect(sentValue(sent[0].body, "Login")).toBe("login-a");
    expect(sentValue(sent[0].body, "ServiceIntegrator")).toBe("integrator-a");
    expect(sentValue(sent[1].body, "Login")).toBe("login-b");
    expect(sentValue(sent[1].body, "ServiceIntegrator")).toBe("integrator-b");
    expect(sent[1].body).not.toContain("login-a");
    for (const s of sent) expect(s.url).toBe("https://connect.companyweb.be/V2.0/alacarteService.asmx");
  });

  it("cache is per server: a second caller with the same query still calls upstream with its own login", async () => {
    const sent = stubFetch();
    const args = { name: "companyweb_search_companies", arguments: { search_term: "Voorbeeld" } };
    await (await connect(creds("a"))).callTool(args);
    await (await connect(creds("b"))).callTool(args);
    expect(sent.map((s) => sentValue(s.body, "Login"))).toEqual(["login-a", "login-b"]);
  });
});
