import fs from "node:fs";
import path from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { afterEach, describe, expect, it, vi } from "vitest";
import { allToolSpecs } from "../src/tools.js";
import { MemoryTokenStore, OfficientClient } from "../src/client.js";
import { createHostedServer, HOSTED } from "../src/hosted.js";

const WRITE_TOOLS = allToolSpecs(new OfficientClient({ clientId: "", clientSecret: "", store: new MemoryTokenStore() }))
  .filter((t) => t.write)
  .map((t) => t.name);

async function connect(server: McpServer) {
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(a);
  const mcp = new Client({ name: "test", version: "0" });
  await mcp.connect(b);
  return mcp;
}

interface Call {
  url: string;
  auth?: string;
  body?: any;
}

function stubFetch(handler: (url: URL, init?: RequestInit) => unknown) {
  const calls: Call[] = [];
  vi.stubGlobal("fetch", async (input: string | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    const headers = (init?.headers ?? {}) as Record<string, string>;
    calls.push({ url: String(input), auth: headers.Authorization, body: init?.body ? JSON.parse(String(init.body)) : undefined });
    const out = handler(url, init);
    return new Response(JSON.stringify(out), { status: 200, headers: { "Content-Type": "application/json" } });
  });
  return calls;
}

const people = () => ({ data: [{ id: 1, name: "Test Person", archived: 0 }] });

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("HOSTED spec", () => {
  it("has a valid shape", () => {
    expect(HOSTED.slug).toBe("officient");
    expect(HOSTED.kind).toBe("account");
    expect(HOSTED.hostable).toBe(true);
    expect(HOSTED.credentialVars.length).toBeGreaterThan(0);
    expect(typeof HOSTED.oauth?.authorizeUrl).toBe("function");
    expect(typeof HOSTED.oauth?.exchangeCode).toBe("function");
    for (const v of HOSTED.credentialVars) {
      expect(v).not.toMatch(/ALLOW_WRITE|MCP_ACCESS_KEY|^PORT$|PUBLIC_URL|TOKEN_DIR/);
    }
  });

  it("lists only variables documented in .env.example", () => {
    const example = fs.readFileSync(path.join(__dirname, "..", ".env.example"), "utf8");
    const documented = new Set([...example.matchAll(/^([A-Z0-9_]+)=/gm)].map((m) => m[1]));
    const all = [...HOSTED.credentialVars, ...(HOSTED.hostVars ?? []), ...(HOSTED.requiredAnyOf ?? []).flat()];
    for (const v of all) expect(documented.has(v), v).toBe(true);
  });

  it("builds the authorize URL from the host's client id", () => {
    const url = new URL(HOSTED.oauth!.authorizeUrl({ OFFICIENT_CLIENT_ID: "app-1" }, "st", "https://mcp.vandam.ai/cb"));
    expect(url.origin + url.pathname).toBe("https://app.officient.io/authorize");
    expect(url.searchParams.get("client_id")).toBe("app-1");
    expect(url.searchParams.get("state")).toBe("st");
  });

  it("exchanges a code and returns the token set", async () => {
    const calls = stubFetch(() => ({ access_token: "acc", refresh_token: "ref", expires_in: 3600 }));
    const t: any = await HOSTED.oauth!.exchangeCode({ OFFICIENT_CLIENT_ID: "app-1", OFFICIENT_CLIENT_SECRET: "sec" }, "code-1", "x");
    expect(t.access_token).toBe("acc");
    expect(t.refresh_token).toBe("ref");
    expect(typeof t.expires_at).toBe("number");
    expect(calls[0].url).toBe("https://api.officient.io/1.0/token");
    expect(calls[0].body).toMatchObject({ grant_type: "authorization_code", code: "code-1", client_id: "app-1", client_secret: "sec" });
  });
});

describe("createHostedServer", () => {
  it("registers no write tool even when OFFICIENT_ALLOW_WRITE is set", async () => {
    expect(WRITE_TOOLS.length).toBeGreaterThan(0);
    const mcp = await connect(createHostedServer({ OFFICIENT_ACCESS_TOKEN: "t", OFFICIENT_ALLOW_WRITE: "1" }, { allowWrite: false }));
    const names = (await mcp.listTools()).tools.map((t) => t.name);
    expect(names).toContain("officient_list_people");
    for (const w of WRITE_TOOLS) expect(names).not.toContain(w);
  });

  it("throws a clear error without credentials", () => {
    expect(() => createHostedServer({}, { allowWrite: false })).toThrow(/X-Officient-Access-Token/);
  });

  it("sends each caller's own token upstream", async () => {
    const calls = stubFetch(people);
    const a = await connect(createHostedServer({ OFFICIENT_ACCESS_TOKEN: "token-a" }, { allowWrite: false }));
    const b = await connect(createHostedServer({ OFFICIENT_ACCESS_TOKEN: "token-b" }, { allowWrite: false }));
    await a.callTool({ name: "officient_list_people", arguments: {} });
    const afterA = calls.length;
    await b.callTool({ name: "officient_list_people", arguments: {} });
    expect(afterA).toBeGreaterThan(0);
    expect(calls.slice(0, afterA).every((c) => c.auth === "Bearer token-a")).toBe(true);
    expect(calls.slice(afterA).length).toBeGreaterThan(0);
    expect(calls.slice(afterA).every((c) => c.auth === "Bearer token-b")).toBe(true);
  });

  it("refreshes through the host token store and saves the new token under the lock", async () => {
    let record: unknown = null;
    let locked = 0;
    const events: string[] = [];
    const tokenStore = {
      read: async () => record,
      write: async (v: unknown) => {
        events.push(locked ? "write-locked" : "write-unlocked");
        record = v;
      },
      withLock: async <T>(fn: () => Promise<T>) => {
        locked++;
        try {
          return await fn();
        } finally {
          locked--;
        }
      },
    };
    const calls = stubFetch((url) =>
      url.pathname.endsWith("/token") ? { access_token: "new-access", refresh_token: "new-refresh", expires_in: 3600 } : people(),
    );
    const mcp = await connect(
      createHostedServer(
        { OFFICIENT_CLIENT_ID: "app-1", OFFICIENT_CLIENT_SECRET: "sec", OFFICIENT_REFRESH_TOKEN: "seed-refresh", OFFICIENT_ALLOW_WRITE: "1" },
        { allowWrite: false, tokenStore },
      ),
    );
    const res: any = await mcp.callTool({ name: "officient_list_people", arguments: {} });
    expect(res.isError).toBeFalsy();
    expect(calls[0].body).toMatchObject({ grant_type: "refresh_token", refresh_token: "seed-refresh" });
    expect(record).toMatchObject({ access_token: "new-access", refresh_token: "new-refresh" });
    expect(events).toEqual(["write-locked"]);
    expect(calls.slice(1).every((c) => c.auth === "Bearer new-access")).toBe(true);
  });

  it("prefers a stored token over the seed refresh token", async () => {
    let record: unknown = { access_token: "stored", refresh_token: "stored-refresh", expires_at: Date.now() + 3_600_000 };
    const tokenStore = {
      read: async () => record,
      write: async (v: unknown) => {
        record = v;
      },
      withLock: <T>(fn: () => Promise<T>) => fn(),
    };
    const calls = stubFetch(people);
    const mcp = await connect(createHostedServer({ OFFICIENT_REFRESH_TOKEN: "seed" }, { allowWrite: false, tokenStore }));
    await mcp.callTool({ name: "officient_list_people", arguments: {} });
    expect(calls.every((c) => c.auth === "Bearer stored")).toBe(true);
  });
});
