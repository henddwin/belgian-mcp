import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Server } from "node:http";
import { READ_OPERATIONS, WRITE_OPERATIONS, buildQuery, configFromEnv, resolveBaseUrl, vendorMessage } from "../src/client.js";
import { createApp, isAuthorized } from "../src/http.js";
import { OPENAPI, callJson, connect, makeClient, mockFetch } from "./helpers.js";

describe("config", () => {
  it("defaults to the documented host", () => {
    expect(resolveBaseUrl({})).toBe("https://services.strobbo.com/api");
    expect(resolveBaseUrl({ STROBBO_BASE_URL: "https://example.test/api/" })).toBe("https://example.test/api");
  });

  it("reads env vars", () => {
    const c = configFromEnv({ STROBBO_API_KEY: " k ", STROBBO_CACHE_SECONDS: "0", STROBBO_INCLUDE_SENSITIVE: "1" });
    expect(c).toMatchObject({ apiKey: "k", cacheSeconds: 0, includeSensitive: true, allowWrite: false });
  });

  it("repeats array query values (OpenAPI form/explode)", () => {
    expect(buildQuery({ status: ["REQUESTED", "APPROVED"], page: 1, x: undefined })).toBe("?status=REQUESTED&status=APPROVED&page=1");
  });
});

describe("allowlist", () => {
  it("contains only operations from the OpenAPI document", () => {
    for (const op of [...READ_OPERATIONS, ...WRITE_OPERATIONS]) expect(OPENAPI.operations[op], op).toBeDefined();
    for (const op of READ_OPERATIONS) expect(op.startsWith("GET ")).toBe(true);
  });

  it("refuses operations outside the allowlist without calling Strobbo", async () => {
    const fx = mockFetch();
    const c = makeClient(fx.impl, { allowWrite: true });
    await expect(c.request("POST /employees")).rejects.toThrow(/not on the allowlist/);
    await expect(c.request("POST /clock")).rejects.toThrow(/not on the allowlist/);
    expect(fx.requests).toHaveLength(0);
  });

  it("refuses write operations unless STROBBO_ALLOW_WRITE=1", async () => {
    const fx = mockFetch();
    await expect(makeClient(fx.impl).request("POST /revenue/daily", { body: {} })).rejects.toThrow(/STROBBO_ALLOW_WRITE/);
    expect(fx.requests).toHaveLength(0);
  });
});

describe("StrobboClient", () => {
  it("sends the ApiKey header", async () => {
    const fx = mockFetch();
    await makeClient(fx.impl).request("GET /workspaces");
    expect(fx.requests[0].headers.ApiKey).toBe("test-api-key");
    expect(fx.requests[0].url).toBe("https://services.strobbo.com/api/workspaces");
  });

  it("uses tenant pool headers when no ApiKey is set", async () => {
    const fx = mockFetch();
    await makeClient(fx.impl, { apiKey: "", tenantPoolApiKey: "pool", companyExternalIdentifier: "C1" }).request("GET /workspaces");
    expect(fx.requests[0].headers).toMatchObject({ TenantPoolApiKey: "pool", CompanyExternalIdentifier: "C1" });
    expect(fx.requests[0].headers.ApiKey).toBeUndefined();
  });

  it("gives a clear error when not configured, without calling Strobbo", async () => {
    const fx = mockFetch();
    const client = await connect(makeClient(fx.impl, { apiKey: "" }));
    const { isError, data } = await callJson(client, "strobbo_list_workspaces");
    expect(isError).toBe(true);
    expect(data.error).toMatch(/STROBBO_API_KEY is not set/);
    expect(fx.requests).toHaveLength(0);
  });

  it("explains a 401 with an empty body (what services.strobbo.com answers to a wrong key)", async () => {
    const fx = mockFetch({ "GET /system": { status: 401, raw: "" } });
    const client = await connect(makeClient(fx.impl));
    const { isError, data } = await callJson(client, "strobbo_check_connection");
    expect(isError).toBe(true);
    expect(data.error).toMatch(/HTTP 401 for GET \/system \(empty body\).*Check the API key/);
  });

  it("surfaces Strobbo's functional error (409, ExtErrorDto code + message)", async () => {
    const fx = mockFetch({ "GET /employees/{employeeCompanyId}": { status: 409, body: { code: "EMPLOYEE_NOT_FOUND", message: "Employee does not exist" } } });
    const client = await connect(makeClient(fx.impl));
    const { isError, data } = await callJson(client, "strobbo_get_employee", { employeeCompanyId: 999 });
    expect(isError).toBe(true);
    expect(data.error).toMatch(/HTTP 409.*EMPLOYEE_NOT_FOUND: Employee does not exist/);
  });

  it("explains a 403 on the reporting module", async () => {
    const fx = mockFetch({ "GET /reporting/wages": { status: 403, raw: "" } });
    const client = await connect(makeClient(fx.impl));
    const { isError, data } = await callJson(client, "strobbo_get_report", { report: "wages", dateFrom: "2026-12-01", dateTo: "2026-12-07" });
    expect(isError).toBe(true);
    expect(data.error).toMatch(/HTTP 403.*reporting module/);
  });

  it("caches identical reads when caching is on and clears the cache after a write", async () => {
    const fx = mockFetch();
    const c = makeClient(fx.impl, { cacheSeconds: 60, allowWrite: true });
    await c.request("GET /workspaces");
    await c.request("GET /workspaces");
    expect(fx.requests).toHaveLength(1);
    await c.request("POST /revenue/daily", { body: {} });
    await c.request("GET /workspaces");
    expect(fx.requests).toHaveLength(3);
  });

  it("reads vendor messages of several shapes", () => {
    expect(vendorMessage('{"code":"X","message":"Y"}')).toBe("X: Y");
    expect(vendorMessage('{"message":["a","b"]}')).toBe("a; b");
    expect(vendorMessage("plain text")).toBe("plain text");
    expect(vendorMessage("")).toBe("");
  });
});

describe("HTTP mode", () => {
  const KEY = "0123456789abcdef0123";
  let server: Server;
  let base = "";

  beforeAll(async () => {
    process.env.MCP_ACCESS_KEY = KEY;
    server = createApp().listen(0);
    await new Promise((r) => server.once("listening", r));
    const addr = server.address();
    base = `http://127.0.0.1:${typeof addr === "object" && addr ? addr.port : 0}`;
  });
  afterAll(() => {
    server.close();
    delete process.env.MCP_ACCESS_KEY;
  });

  it("checks the access key in constant time and fails closed", () => {
    expect(isAuthorized("", "Bearer ", undefined)).toBe(false);
    expect(isAuthorized("short", "Bearer short", undefined)).toBe(false);
    expect(isAuthorized(KEY, `Bearer ${KEY}`, undefined)).toBe(true);
    expect(isAuthorized(KEY, undefined, KEY)).toBe(true);
    expect(isAuthorized(KEY, "Bearer wrong-key-wrong-key", undefined)).toBe(false);
  });

  it("rejects /mcp without the key and accepts it with the key", async () => {
    const init = (auth?: string): RequestInit => ({
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream", ...(auth ? { Authorization: auth } : {}) },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }),
    });
    expect((await fetch(`${base}/mcp`, init())).status).toBe(401);
    const res = await fetch(`${base}/mcp`, init(`Bearer ${KEY}`));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.result.tools.some((t: { name: string }) => t.name === "strobbo_list_planning")).toBe(true);
    const viaPath = await fetch(`${base}/mcp/${KEY}`, init());
    expect(viaPath.status).toBe(200);
  });

  it("health does not leak the key", async () => {
    const res = await fetch(`${base}/health`);
    const text = await res.text();
    expect(text).not.toContain(KEY);
    expect(JSON.parse(text).ok).toBe(true);
  });
});
