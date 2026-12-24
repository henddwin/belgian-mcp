import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { afterEach, describe, expect, it, vi } from "vitest";
import { HOSTED, createHostedServer, hostedApiHost } from "../src/hosted.js";
import { TOOL_SPECS } from "../src/tools.js";
import { fakeApi, reply, tokenResponse, type Recorded } from "./fake.js";

const HOST = "https://rapi.winbooksonweb.be";
const ENV_EXAMPLE = fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), "..", ".env.example"), "utf8");

async function connect(server: McpServer) {
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(a);
  const mcp = new Client({ name: "test", version: "0" });
  await mcp.connect(b);
  return mcp;
}

function envFor(n: number) {
  return {
    WINBOOKS_API_HOST: HOST,
    WINBOOKS_EMAIL: `user${n}@example.test`,
    WINBOOKS_EXCHANGE_TOKEN: `exchange-${n}`,
    WINBOOKS_FOLDER: `FOLDER_${n}`,
  };
}

/** Routes for one folder: the token endpoint answers per exchange token, the book period search answers []. */
function routes(folders: string[], token: (req: Recorded) => unknown) {
  const r: Record<string, (req: Recorded) => unknown> = { "POST /OAuth20/Token": token };
  for (const f of folders) r[`POST /app/BookPeriods/Folder/${f}/ExecuteCriteria`] = () => [];
  return r;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("HOSTED spec", () => {
  it("has a valid shape and only documented variables", () => {
    expect(HOSTED.slug).toBe("winbooks");
    expect(HOSTED.kind).toBe("account");
    expect(HOSTED.hostable).toBe(true);
    expect(HOSTED.oauth).toBeUndefined();
    const vars = [...HOSTED.credentialVars, ...(HOSTED.hostVars ?? []), ...(HOSTED.requiredAnyOf ?? []).flat()];
    for (const v of vars) expect(ENV_EXAMPLE).toMatch(new RegExp(`^${v}=`, "m"));
    for (const group of HOSTED.requiredAnyOf ?? []) for (const v of group) expect(HOSTED.credentialVars).toContain(v);
    for (const banned of ["MCP_ACCESS_KEY", "PORT", "PUBLIC_URL", "TOKEN_DIR", "WINBOOKS_ALLOW_WRITE"]) {
      expect(HOSTED.credentialVars).not.toContain(banned);
    }
  });

  it("accepts only https WinBooks API hosts", () => {
    expect(hostedApiHost({ WINBOOKS_API_HOST: `${HOST}/` })).toBe(HOST);
    expect(hostedApiHost({ WINBOOKS_API_HOST: "https://prd.winbooksapis.be/wow/v2" })).toBe("https://prd.winbooksapis.be/wow/v2");
    for (const bad of ["http://rapi.winbooksonweb.be", "https://evil.example", "https://winbooksonweb.be.evil.example", "https://rapi.winbooksonweb.be:8443", "nope"]) {
      expect(() => hostedApiHost({ WINBOOKS_API_HOST: bad })).toThrow(/WINBOOKS_API_HOST/);
    }
    expect(() => createHostedServer({ ...envFor(1), WINBOOKS_API_HOST: "https://169.254.169.254" }, { allowWrite: false })).toThrow();
  });
});

describe("createHostedServer", () => {
  it("registers no write tool even when WINBOOKS_ALLOW_WRITE is set", async () => {
    const mcp = await connect(createHostedServer({ ...envFor(1), WINBOOKS_ALLOW_WRITE: "1" }, { allowWrite: false }));
    const { tools } = await mcp.listTools();
    const writeNames = TOOL_SPECS.filter((t) => t.write).map((t) => t.name);
    expect(writeNames.length).toBeGreaterThan(0);
    expect(tools.length).toBeGreaterThan(5);
    for (const t of tools) {
      expect(writeNames).not.toContain(t.name);
      expect(t.annotations?.readOnlyHint).toBe(true);
    }
  });

  it("keeps two callers apart: each server sends its own credentials and folder upstream", async () => {
    const api = fakeApi(
      routes(["FOLDER_1", "FOLDER_2"], (req) => tokenResponse(Number(String(req.body.code).split("-")[1]))),
    );
    vi.stubGlobal("fetch", api.fetch);
    const one = await connect(createHostedServer(envFor(1), { allowWrite: false }));
    const two = await connect(createHostedServer(envFor(2), { allowWrite: false }));

    const r1: any = await one.callTool({ name: "winbooks_check_connection", arguments: {} });
    const r2: any = await two.callTool({ name: "winbooks_check_connection", arguments: {} });
    expect(r1.isError).toBeFalsy();
    expect(r2.isError).toBeFalsy();
    // the second call on server one reuses its own in-memory token, never server two's
    await one.callTool({ name: "winbooks_check_connection", arguments: {} });

    const tokenCalls = api.calls.filter((c) => c.key === "POST /OAuth20/Token");
    expect(tokenCalls.map((c) => [c.headers.Authorization, c.body.grant_type, c.body.code])).toEqual([
      [`Basic ${Buffer.from("user1@example.test").toString("base64")}`, "exchange_token", "exchange-1"],
      [`Basic ${Buffer.from("user2@example.test").toString("base64")}`, "exchange_token", "exchange-2"],
    ]);
    const dataCalls = api.calls.filter((c) => c.key !== "POST /OAuth20/Token");
    expect(dataCalls.map((c) => [c.key, c.headers.Authorization])).toEqual([
      ["POST /app/BookPeriods/Folder/FOLDER_1/ExecuteCriteria", "Bearer access-1"],
      ["POST /app/BookPeriods/Folder/FOLDER_2/ExecuteCriteria", "Bearer access-2"],
      ["POST /app/BookPeriods/Folder/FOLDER_1/ExecuteCriteria", "Bearer access-1"],
    ]);
  });

  it("seeds from WINBOOKS_REFRESH_TOKEN when the token store is empty and saves the rotated tokens under the lock", async () => {
    const api = fakeApi(routes(["FOLDER_1"], () => tokenResponse(7)));
    vi.stubGlobal("fetch", api.fetch);
    let saved: unknown = null;
    const events: string[] = [];
    let locked = false;
    const tokenStore = {
      read: async () => {
        events.push(`read${locked ? " (locked)" : ""}`);
        return saved;
      },
      write: async (v: unknown) => {
        events.push(`write${locked ? " (locked)" : ""}`);
        saved = v;
      },
      withLock: async <T>(fn: () => Promise<T>) => {
        locked = true;
        try {
          return await fn();
        } finally {
          locked = false;
        }
      },
    };
    const mcp = await connect(createHostedServer({ ...envFor(1), WINBOOKS_REFRESH_TOKEN: "seed-refresh" }, { allowWrite: false, tokenStore }));
    const res: any = await mcp.callTool({ name: "winbooks_check_connection", arguments: {} });
    expect(res.isError).toBeFalsy();

    const token = api.calls.find((c) => c.key === "POST /OAuth20/Token")!;
    expect(token.body).toEqual({ grant_type: "refresh_token", code: "seed-refresh" });
    expect(saved).toMatchObject({ access_token: "access-7", refresh_token: "refresh-7" });
    expect(events).toEqual(["read (locked)", "write (locked)"]);
  });

  it("uses a valid stored token, and does not reseed over a stored refresh token", async () => {
    const api = fakeApi(routes(["FOLDER_1"], () => reply(500, "should not be called")));
    vi.stubGlobal("fetch", api.fetch);
    const stored = { access_token: "stored-access", refresh_token: "stored-refresh", expires_at: Date.now() + 600_000 };
    const tokenStore = { read: async () => stored, write: async () => {}, withLock: <T>(fn: () => Promise<T>) => fn() };
    const mcp = await connect(createHostedServer({ ...envFor(1), WINBOOKS_REFRESH_TOKEN: "seed" }, { allowWrite: false, tokenStore }));
    await mcp.callTool({ name: "winbooks_check_connection", arguments: {} });
    expect(api.calls.map((c) => [c.key, c.headers.Authorization])).toEqual([
      ["POST /app/BookPeriods/Folder/FOLDER_1/ExecuteCriteria", "Bearer stored-access"],
    ]);
  });

  it("after a 401 takes the token another instance stored meanwhile instead of spending the refresh token", async () => {
    let n = 0;
    const api = fakeApi({
      "POST /OAuth20/Token": () => reply(500, "should not be called"),
      "POST /app/BookPeriods/Folder/FOLDER_1/ExecuteCriteria": (req) => (req.headers.Authorization === "Bearer old" ? reply(401, "expired") : []),
    });
    vi.stubGlobal("fetch", api.fetch);
    const far = Date.now() + 600_000;
    const tokenStore = {
      read: async () => (n++ === 0 ? { access_token: "old", refresh_token: "r1", expires_at: far } : { access_token: "new", refresh_token: "r2", expires_at: far }),
      write: async () => {},
      withLock: <T>(fn: () => Promise<T>) => fn(),
    };
    const mcp = await connect(createHostedServer(envFor(1), { allowWrite: false, tokenStore }));
    const res: any = await mcp.callTool({ name: "winbooks_check_connection", arguments: {} });
    expect(res.isError).toBeFalsy();
    expect(api.calls.map((c) => c.headers.Authorization)).toEqual(["Bearer old", "Bearer new"]);
  });
});
