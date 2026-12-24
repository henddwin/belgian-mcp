// Checks src/hosted.ts against the hosting contract (hosted/src/contract.ts).
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { HOSTED, createHostedServer } from "../src/hosted.js";
import { WRITE_TOOL_NAMES } from "../src/tools.js";

const ROOT = join(import.meta.dirname, "..");

async function connect(env: Record<string, string | undefined>) {
  const server = createHostedServer(env, { allowWrite: false });
  const [a, b] = InMemoryTransport.createLinkedPair();
  const mcp = new Client({ name: "hosted-test", version: "1.0.0" });
  await Promise.all([server.connect(a), mcp.connect(b)]);
  return mcp;
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

/** Fake Lengow: the login hands out a session token derived from the access token, /me echoes it back. */
function fakeLengow(seen: Array<{ url: string; auth: string; body: string }>) {
  return async (input: string, init: RequestInit = {}) => {
    const url = String(input);
    const headers = (init.headers ?? {}) as Record<string, string>;
    const body = init.body ? String(init.body) : "";
    seen.push({ url, auth: headers.Authorization ?? "", body });
    if (url.endsWith("/access/get_token")) {
      const key = new URLSearchParams(body).get("access_token");
      return new Response(JSON.stringify({ token: `session-${key}`, account_id: key === "key-a" ? 1 : 2 }), { status: 200 });
    }
    return new Response(JSON.stringify({ account_id: 0, expire_at: "2026-12-24T13:00:00Z" }), { status: 200 });
  };
}

describe("hosted adapter", () => {
  it("HOSTED has a valid shape and every variable is documented in .env.example", () => {
    expect(HOSTED.slug).toBe("lengow");
    expect(HOSTED.kind).toBe("account");
    expect(HOSTED.hostable).toBe(false);
    expect(HOSTED.notHostableReason).toMatch(/IP address banned/);
    expect(HOSTED.oauth).toBeUndefined();
    const vars = [...HOSTED.credentialVars, ...(HOSTED.hostVars ?? []), ...(HOSTED.requiredAnyOf ?? []).flat()];
    const example = readFileSync(join(ROOT, ".env.example"), "utf8");
    for (const v of vars) expect(example).toMatch(new RegExp(`^#?\\s*${v}=`, "m"));
    for (const group of HOSTED.requiredAnyOf ?? []) for (const v of group) expect(HOSTED.credentialVars).toContain(v);
    for (const v of HOSTED.credentialVars) expect(v).not.toMatch(/ALLOW_WRITE|MCP_ACCESS_KEY|^PORT$|_URL$|_HOST$|_BASE$/);
  });

  it("lists no write tool, even when env turns writes on", async () => {
    const mcp = await connect({ LENGOW_ACCESS_TOKEN: "k", LENGOW_SECRET: "s", LENGOW_ALLOW_WRITE: "1" });
    const names = (await mcp.listTools()).tools.map((t) => t.name);
    expect(names.length).toBeGreaterThan(0);
    for (const w of WRITE_TOOL_NAMES) expect(names).not.toContain(w);
  });

  it("never reads process.env: keys there are not used", async () => {
    vi.stubEnv("LENGOW_ACCESS_TOKEN", "process-env-key");
    vi.stubEnv("LENGOW_SECRET", "process-env-secret");
    const seen: Array<{ url: string; auth: string; body: string }> = [];
    vi.stubGlobal("fetch", fakeLengow(seen));
    const mcp = await connect({});
    const res: any = await mcp.callTool({ name: "lengow_get_session", arguments: {} });
    expect(res.isError).toBe(true);
    expect(res.content[0].text).toMatch(/LENGOW_ACCESS_TOKEN or LENGOW_SECRET is not set/);
    expect(seen).toEqual([]);
  });

  it("two servers log in with their own keys and keep their own session (fresh client per call)", async () => {
    const seen: Array<{ url: string; auth: string; body: string }> = [];
    vi.stubGlobal("fetch", fakeLengow(seen));
    const a = await connect({ LENGOW_ACCESS_TOKEN: "key-a", LENGOW_SECRET: "secret-a" });
    const b = await connect({ LENGOW_ACCESS_TOKEN: "key-b", LENGOW_SECRET: "secret-b" });
    await a.callTool({ name: "lengow_get_session", arguments: {} });
    await b.callTool({ name: "lengow_get_session", arguments: {} });
    await a.callTool({ name: "lengow_get_session", arguments: {} });
    expect(seen.map((s) => `${s.url} ${s.auth}`)).toEqual([
      "https://api.lengow.io/access/get_token ",
      "https://api.lengow.io/me session-key-a",
      "https://api.lengow.io/access/get_token ",
      "https://api.lengow.io/me session-key-b",
      "https://api.lengow.io/me session-key-a",
    ]);
    expect(seen[0].body).toBe("access_token=key-a&secret=secret-a");
    expect(seen[2].body).toBe("access_token=key-b&secret=secret-b");
  });

  it("has no URL variable: a caller cannot point the keys at another host", async () => {
    const seen: Array<{ url: string; auth: string; body: string }> = [];
    vi.stubGlobal("fetch", fakeLengow(seen));
    const mcp = await connect({ LENGOW_ACCESS_TOKEN: "key-a", LENGOW_SECRET: "s", LENGOW_API_URL: "https://evil.test" });
    await mcp.callTool({ name: "lengow_get_session", arguments: {} });
    for (const s of seen) expect(s.url.startsWith("https://api.lengow.io/")).toBe(true);
  });
});
