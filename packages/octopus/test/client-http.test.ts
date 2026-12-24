import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Server } from "node:http";
import { DEFAULT_BASE_URL, OctopusClient, configFromEnv, toOctopusTimestamp } from "../src/client.js";
import { createApp, isAuthorized } from "../src/http.js";
import { READ_TOOL_NAMES } from "../src/tools.js";
import { BASE_URL, DOSSIER_ID, callJson, connect, makeOctopus, mockFetch } from "./helpers.js";

describe("config", () => {
  it("reads env vars and defaults to the documented host", () => {
    const c = configFromEnv({ OCTOPUS_SOFTWARE_HOUSE_UUID: " u ", OCTOPUS_USER: "me", OCTOPUS_PASSWORD: "pw", OCTOPUS_DOSSIER_ID: "101", OCTOPUS_CACHE_SECONDS: "0" });
    expect(c).toMatchObject({ softwareHouseUuid: "u", user: "me", password: "pw", dossierId: 101, cacheSeconds: 0, localeId: 0, allowWrite: false });
    expect(c.baseUrl).toBe(DEFAULT_BASE_URL);
    expect(DEFAULT_BASE_URL).toBe(BASE_URL);
    expect(configFromEnv({ OCTOPUS_BASE_URL: "https://example.test/api/" }).baseUrl).toBe("https://example.test/api");
    expect(configFromEnv({}).referenceCacheSeconds).toBe(43_200);
  });

  it("rejects a bad dossier ID or locale", () => {
    expect(() => configFromEnv({ OCTOPUS_DOSSIER_ID: "abc" })).toThrow(/OCTOPUS_DOSSIER_ID/);
    expect(() => configFromEnv({ OCTOPUS_LOCALE_ID: "9" })).toThrow(/OCTOPUS_LOCALE_ID/);
  });

  it("formats timestamps the way the OpenAPI examples show them", () => {
    expect(toOctopusTimestamp("2020-02-08")).toBe("2020-02-08 00:00:00.000");
    expect(toOctopusTimestamp("2020-02-08T14:55")).toBe("2020-02-08 14:55:00.000");
    expect(toOctopusTimestamp("2020-02-08 14:55:00.5")).toBe("2020-02-08 14:55:00.500");
    expect(() => toOctopusTimestamp("yesterday")).toThrow(/not a date/);
  });
});

describe("OctopusClient", () => {
  it("logs in, connects to the dossier and sends the documented headers", async () => {
    const fx = mockFetch();
    const client = await connect(makeOctopus(fx.impl));
    const { isError } = await callJson(client, "octopus_list_bookyears");
    expect(isError).toBe(false);
    expect(fx.ops()).toEqual(["authenticateUser", "connectDossier", "getBookyears"]);
    const [auth, conn, call] = fx.requests;
    expect(auth.url.href).toBe(`${BASE_URL}/authentication`);
    expect(auth.headers.softwareHouseUuid).toBe("00000000-0000-0000-0000-000000000000");
    expect(auth.body).toEqual({ user: "test-user", password: "test-password" });
    expect(conn.method).toBe("POST");
    expect(conn.url.pathname).toBe("/octopus-rest-api/v1/dossiers");
    expect(conn.url.searchParams.get("dossierId")).toBe(String(DOSSIER_ID));
    expect(conn.url.searchParams.get("localeId")).toBe("0");
    expect(conn.headers.Token).toBe("synthetic-auth-token");
    expect(call.url.pathname).toBe(`/octopus-rest-api/v1/dossiers/${DOSSIER_ID}/bookyears`);
    expect(call.headers.dossierToken).toBe("synthetic-dossier-token");
  });

  it("reuses both tokens for 9 minutes, then renews them", async () => {
    let now = 1_000_000;
    const fx = mockFetch();
    const octopus = makeOctopus(fx.impl, { now: () => now });
    await octopus.request("getBookyears");
    await octopus.request("getVatCodes");
    expect(fx.ops()).toEqual(["authenticateUser", "connectDossier", "getBookyears", "getVatCodes"]);
    now += 9 * 60 * 1000 + 1;
    await octopus.request("getVatCodes");
    expect(fx.ops().slice(4)).toEqual(["authenticateUser", "connectDossier", "getVatCodes"]);
  });

  it("keeps one dossier token per dossier", async () => {
    const fx = mockFetch();
    const octopus = makeOctopus(fx.impl);
    await octopus.request("getBookyears");
    await octopus.request("getBookyears", { dossierId: 102 });
    expect(fx.ops()).toEqual(["authenticateUser", "connectDossier", "getBookyears", "connectDossier", "getBookyears"]);
    expect(fx.requests[3].url.searchParams.get("dossierId")).toBe("102");
    expect(fx.requests[4].url.pathname).toContain("/dossiers/102/");
  });

  it("renews the tokens once when a data call answers 401", async () => {
    const fx = mockFetch({ getBookyears: (_r, n) => (n === 1 ? { status: 401, fixture: "recorded-error-401" } : "getBookyears") });
    const octopus = makeOctopus(fx.impl);
    const { data } = await octopus.request("getBookyears");
    expect(data).toHaveLength(2);
    expect(fx.ops()).toEqual(["authenticateUser", "connectDossier", "getBookyears", "authenticateUser", "connectDossier", "getBookyears"]);
  });

  it("does not retry a failed login, and reports status and vendor message", async () => {
    const fx = mockFetch({ authenticateUser: { status: 401, fixture: "synthetic-error-login" } });
    const client = await connect(makeOctopus(fx.impl));
    const { isError, data } = await callJson(client, "octopus_list_dossiers");
    expect(isError).toBe(true);
    expect(data.error).toMatch(/HTTP 401 for authenticateUser: Ongeldige login \| Invalid credentials or softwarehouse Uuid provided/);
    expect(fx.ops()).toEqual(["authenticateUser"]);
  });

  it("reports the vendor's error body (recorded sample) with the documented daily limit", async () => {
    const fx = mockFetch({ getFinancialJournalBalance: { status: 400, fixture: "recorded-error-sample" } });
    const client = await connect(makeOctopus(fx.impl));
    const { isError, data } = await callJson(client, "octopus_get_journal_balance", { bookyearId: 2026, journalKey: "F1" });
    expect(isError).toBe(true);
    expect(data.error).toBe(
      "Octopus returned HTTP 400 for getFinancialJournalBalance: WS_ERROR1 | This is a sample Error object | Octopus error code 1 (Octopus documents a maximum of 24 calls per day for this operation.)",
    );
  });

  it("also reads the error field names from the manual's example", async () => {
    const fx = mockFetch({ getFinancialJournalBalance: { status: 400, fixture: "synthetic-error-manual-shape" } });
    const client = await connect(makeOctopus(fx.impl));
    const { isError, data } = await callJson(client, "octopus_get_journal_balance", { bookyearId: 2026, journalKey: "F1" });
    expect(isError).toBe(true);
    expect(data.error).toMatch(
      /^Octopus returned HTTP 400 for getFinancialJournalBalance: Authentication failed\. Please check your credentials\. \| Invalid token or expired session\. \| Octopus error code ERR-401/,
    );
  });

  it("caches reads; reference lists use the long cache", async () => {
    let now = 5_000_000;
    const fx = mockFetch();
    const octopus = makeOctopus(fx.impl, { cacheSeconds: 60, referenceCacheSeconds: 3600, now: () => now });
    await octopus.request("getBookyears");
    await octopus.request("getBookyears");
    await octopus.request("getVatCodes");
    now += 61_000;
    await octopus.request("getBookyears");
    await octopus.request("getVatCodes");
    expect(fx.ops().filter((o) => o === "getBookyears")).toHaveLength(2);
    expect(fx.ops().filter((o) => o === "getVatCodes")).toHaveLength(1);
  });

  it("refuses write operations and unknown operations before any request", async () => {
    const fx = mockFetch();
    const octopus = makeOctopus(fx.impl);
    await expect(octopus.request("insertBuySellBooking", { body: {} })).rejects.toThrow(/OCTOPUS_ALLOW_WRITE=1 is not set/);
    await expect(octopus.request("insertUpdateRelation", { body: {} })).rejects.toThrow(/OCTOPUS_ALLOW_WRITE=1 is not set/);
    await expect(octopus.request("deleteJournal" as any)).rejects.toThrow(/not on the allowlist/);
    await expect(octopus.request("authenticateUser")).rejects.toThrow(/handled by the client/);
    expect(fx.requests).toHaveLength(0);
  });

  it("gives a clear error when not configured or no dossier is chosen, without calling Octopus", async () => {
    const fx = mockFetch();
    const a = await connect(makeOctopus(fx.impl, { password: "" }));
    const r1 = await callJson(a, "octopus_list_dossiers");
    expect(r1.isError).toBe(true);
    expect(r1.data.error).toMatch(/OCTOPUS_PASSWORD not set/);
    const b = await connect(makeOctopus(fx.impl, { dossierId: undefined }));
    const r2 = await callJson(b, "octopus_list_vat_codes");
    expect(r2.isError).toBe(true);
    expect(r2.data.error).toMatch(/No dossier chosen/);
    expect(fx.requests).toHaveLength(0);
  });

  it("never puts credentials or tokens in tool output", async () => {
    const fx = mockFetch();
    const client = await connect(makeOctopus(fx.impl));
    const res: any = await client.callTool({ name: "octopus_list_dossiers", arguments: {} });
    const text = JSON.stringify(res);
    for (const secret of ["test-password", "synthetic-auth-token", "synthetic-dossier-token", "00000000-0000-0000-0000-000000000000"]) {
      expect(text).not.toContain(secret);
    }
  });
});

describe("HTTP auth", () => {
  const SECRET = "s3cret-s3cret-s3cret-123";
  let server: Server;
  let base: string;

  beforeAll(async () => {
    process.env.MCP_ACCESS_KEY = SECRET;
    process.env.OCTOPUS_PASSWORD = "";
    delete process.env.OCTOPUS_ALLOW_WRITE;
    server = createApp().listen(0);
    await new Promise((r) => server.once("listening", r));
    const addr = server.address() as { port: number };
    base = `http://127.0.0.1:${addr.port}`;
  });
  afterAll(() => server.close());

  const init = {
    jsonrpc: "2.0",
    id: 1,
    method: "initialize",
    params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "t", version: "1" } },
  };
  const post = (path: string, headers: Record<string, string> = {}) =>
    fetch(base + path, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream", ...headers },
      body: JSON.stringify(init),
    });

  it("isAuthorized fails closed", () => {
    expect(isAuthorized("", undefined, "")).toBe(false);
    expect(isAuthorized("short", undefined, "short")).toBe(false);
    expect(isAuthorized(SECRET, `Bearer ${SECRET}`, undefined)).toBe(true);
    expect(isAuthorized(SECRET, undefined, SECRET)).toBe(true);
    expect(isAuthorized(SECRET, "Bearer nope", "nope")).toBe(false);
  });

  it("rejects requests without the secret", async () => {
    expect((await post("/mcp")).status).toBe(401);
    expect((await post("/mcp/wrong-key-wrong-key")).status).toBe(401);
  });

  it("accepts the secret in the path and as Bearer", async () => {
    const a = await post(`/mcp/${SECRET}`);
    expect(a.status).toBe(200);
    const body = await a.json();
    expect(body.result.serverInfo.name).toBe("belgian-mcp-octopus");
    expect((await post("/mcp", { Authorization: `Bearer ${SECRET}` })).status).toBe(200);
  });

  it("lists only the read tools over HTTP by default", async () => {
    const res = await fetch(`${base}/mcp/${SECRET}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/list", params: {} }),
    });
    const body = await res.json();
    expect(body.result.tools).toHaveLength(READ_TOOL_NAMES.length);
  });

  it("health does not leak secrets", async () => {
    const res = await fetch(`${base}/health`);
    const text = await res.text();
    expect(JSON.parse(text)).toMatchObject({ ok: true, octopus_configured: false, write_enabled: false, mcp_access_key_configured: true });
    expect(text).not.toContain(SECRET);
  });

  it("GET /mcp is 405", async () => {
    expect((await fetch(`${base}/mcp/${SECRET}`)).status).toBe(405);
  });
});

export type _Unused = OctopusClient;
