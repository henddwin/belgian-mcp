import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Server } from "node:http";
import { buildQuery, configFromEnv, normalizeApiUrl } from "../src/client.js";
import { createApp, isAuthorized } from "../src/http.js";
import { READ_TOOL_NAMES } from "../src/tools.js";
import { API_KEY, SESSION, callJson, connect, form, makeTwikey, mockFetch } from "./helpers.js";

describe("config", () => {
  it("normalises the API URL", () => {
    expect(normalizeApiUrl("https://mycompany.twikey.com/api")).toBe("https://mycompany.twikey.com/api");
    expect(normalizeApiUrl("https://mycompany.twikey.com/api/")).toBe("https://mycompany.twikey.com/api");
    expect(normalizeApiUrl("https://mycompany.beta.twikey.com/api/creditor")).toBe("https://mycompany.beta.twikey.com/api");
    expect(normalizeApiUrl("https://mycompany.twikey.com")).toBe("https://mycompany.twikey.com/api");
    expect(normalizeApiUrl("")).toBe("https://api.twikey.com");
    expect(normalizeApiUrl("https://api.twikey.com")).toBe("https://api.twikey.com");
    expect(normalizeApiUrl("https://api.twikey.com/creditor")).toBe("https://api.twikey.com");
    expect(normalizeApiUrl("https://api.beta.twikey.com/creditor/")).toBe("https://api.beta.twikey.com");
    expect(() => normalizeApiUrl("http://mycompany.twikey.com/api")).toThrow(/https/);
    expect(() => normalizeApiUrl("mycompany")).toThrow(/not a valid URL/);
  });

  it("reads env vars; writes and feeds are off unless asked", () => {
    const c = configFromEnv({ TWIKEY_API_KEY: " k ", TWIKEY_API_URL: "https://x.twikey.com/api" });
    expect(c).toMatchObject({ apiKey: "k", apiUrl: "https://x.twikey.com/api", allowWrite: false, enableFeeds: false });
    const on = configFromEnv({ TWIKEY_API_KEY: "k", TWIKEY_API_URL: "https://x.twikey.com/api", TWIKEY_ALLOW_WRITE: "1", TWIKEY_ENABLE_FEEDS: "1" });
    expect(on).toMatchObject({ allowWrite: true, enableFeeds: true });
    expect(configFromEnv({ TWIKEY_ALLOW_WRITE: "0" }).allowWrite).toBe(false);
    expect(configFromEnv({ TWIKEY_API_KEY: "k" }).apiUrl).toBe("https://api.twikey.com");
  });

  it("repeats array query values (include=a&include=b)", () => {
    expect(buildQuery({ id: 5, include: ["meta", "refunds"], skip: undefined, empty: "" })).toBe("?id=5&include=meta&include=refunds");
  });
});

describe("TwikeyClient", () => {
  it("logs in with the API key in the form body and sends the raw session token afterwards", async () => {
    const fx = mockFetch({ "GET /creditor/customer/customer123": "customer" });
    const client = await connect(makeTwikey(fx.impl));
    await callJson(client, "twikey_get_customer", { customer_number: "customer123" });
    await callJson(client, "twikey_get_customer", { customer_number: "customer123" });
    expect(fx.calls()).toEqual(["POST /creditor", "GET /creditor/customer/customer123", "GET /creditor/customer/customer123"]);
    const login = fx.requests[0];
    expect(login.url).toBe("https://api.beta.twikey.com/creditor");
    expect(login.url).not.toContain(API_KEY);
    expect(form(login.body)).toEqual({ apiToken: API_KEY });
    expect(login.headers["Content-Type"]).toBe("application/x-www-form-urlencoded");
    expect(fx.requests[1].headers.Authorization).toBe(SESSION);
  });

  it("uses the per-company /api base when one is configured", async () => {
    const fx = mockFetch({ "GET /creditor/customer/customer123": "customer" });
    const client = await connect(makeTwikey(fx.impl, { apiUrl: normalizeApiUrl("https://mycompany.twikey.com/api/creditor") }));
    await callJson(client, "twikey_get_customer", { customer_number: "customer123" });
    expect(fx.requests.map((r) => r.url)).toEqual([
      "https://mycompany.twikey.com/api/creditor",
      "https://mycompany.twikey.com/api/creditor/customer/customer123",
    ]);
  });

  it("logs in again once after a 401 and repeats the call", async () => {
    const fx = mockFetch({
      "GET /creditor/customer/customer123": (_r, n) => (n === 1 ? { status: 401, body: "" } : { fixture: "customer" }),
    });
    const client = await connect(makeTwikey(fx.impl));
    const r = await callJson(client, "twikey_get_customer", { customer_number: "customer123" });
    expect(r.isError).toBe(false);
    expect(r.data.customer.customerNumber).toBe("customer123");
    expect(fx.calls()).toEqual(["POST /creditor", "GET /creditor/customer/customer123", "POST /creditor", "GET /creditor/customer/customer123"]);
  });

  it("reports a failed login from the ApiErrorCode header (login answers HTTP 200 even on failure)", async () => {
    const fx = mockFetch({}, { login: () => ({ status: 200, body: "{}", headers: { ApiErrorCode: "err_no_login", ApiError: "Not logged in" } }) });
    const client = await connect(makeTwikey(fx.impl));
    const r = await callJson(client, "twikey_check_connection");
    expect(r.isError).toBe(true);
    expect(r.data.error).toMatch(/login failed \(HTTP 200, err_no_login: Not logged in\)/);
    expect(r.data.error).toMatch(/TWIKEY_API_KEY/);
    expect(fx.calls()).toEqual(["POST /creditor"]);
  });

  it("reports a login without a session token", async () => {
    const fx = mockFetch({}, { login: () => ({ status: 200, body: "<html>not twikey</html>" }) });
    const r = await callJson(await connect(makeTwikey(fx.impl)), "twikey_check_connection");
    expect(r.isError).toBe(true);
    expect(r.data.error).toMatch(/without a session token/);
  });

  it("returns the HTTP status, Twikey's error code, message and extra on an upstream error", async () => {
    const fx = mockFetch({
      "GET /creditor/mandate/detail": () => ({ status: 400, fixture: "error-no-contract", headers: { ApiErrorCode: "err_no_contract", ApiError: "No contract was found" } }),
    });
    const r = await callJson(await connect(makeTwikey(fx.impl)), "twikey_get_mandate", { mandate_number: "MNDT404" });
    expect(r.isError).toBe(true);
    expect(r.data.error).toBe("Twikey returned HTTP 400 for GET /creditor/mandate/detail: err_no_contract: No contract was found. Extra: MNDT404.");
  });

  it("explains a rate limit with the retry time", async () => {
    const fx = mockFetch({
      "GET /creditor/invoice/INV-1": () => ({ status: 429, body: "", headers: { "X-Rate-Limit-Retry-After-Seconds": "42" } }),
    });
    const r = await callJson(await connect(makeTwikey(fx.impl)), "twikey_get_invoice", { invoice: "INV-1" });
    expect(r.isError).toBe(true);
    expect(r.data.error).toMatch(/HTTP 429/);
    expect(r.data.error).toMatch(/retry after 42 seconds/);
  });

  it("refuses writes and feeds before any request when the switches are off", async () => {
    const fx = mockFetch();
    const twikey = makeTwikey(fx.impl);
    await expect(twikey.request("POST", "/creditor/transaction", { form: { mndtId: "X", amount: 1, message: "m" } })).rejects.toThrow(/TWIKEY_ALLOW_WRITE/);
    await expect(twikey.request("DELETE", "/creditor/mandate", { query: { mndtId: "X", rsn: "r" } })).rejects.toThrow(/TWIKEY_ALLOW_WRITE/);
    await expect(twikey.request("GET", "/creditor/transaction")).rejects.toThrow(/TWIKEY_ENABLE_FEEDS/);
    await expect(twikey.request("GET", "/creditor/invoice")).rejects.toThrow(/TWIKEY_ENABLE_FEEDS/);
    await expect(twikey.request("GET", "/other/path")).rejects.toThrow(/unexpected Twikey path/);
    expect(fx.requests).toHaveLength(0);
  });

  it("gives a clear error when not configured, without calling Twikey", async () => {
    const fx = mockFetch();
    const r1 = await callJson(await connect(makeTwikey(fx.impl, { apiKey: "" })), "twikey_check_connection");
    expect(r1.data.error).toMatch(/TWIKEY_API_KEY is not set/);
    const r2 = await callJson(await connect(makeTwikey(fx.impl, { apiUrl: "" })), "twikey_get_customer", { customer_number: "c" });
    expect(r2.data.error).toMatch(/TWIKEY_API_URL is not set/);
    expect(fx.requests).toHaveLength(0);
  });

  it("never puts the API key or the session token in tool output", async () => {
    const fx = mockFetch({
      "GET /creditor/customer/customer123": "customer",
      "GET /creditor/mandate/detail": () => ({ status: 400, fixture: "error-no-contract" }),
    });
    const client = await connect(makeTwikey(fx.impl));
    const outputs = [
      await callJson(client, "twikey_check_connection"),
      await callJson(client, "twikey_get_customer", { customer_number: "customer123" }),
      await callJson(client, "twikey_get_mandate", { mandate_number: "MNDT404" }),
    ];
    for (const o of outputs) {
      expect(o.text).not.toContain(API_KEY);
      expect(o.text).not.toContain(SESSION);
    }
  });
});

describe("HTTP auth", () => {
  const SECRET = "s3cret-s3cret-s3cret-123";
  let server: Server;
  let base: string;

  beforeAll(async () => {
    process.env.MCP_ACCESS_KEY = SECRET;
    process.env.TWIKEY_API_KEY = "";
    process.env.TWIKEY_API_URL = "";
    delete process.env.TWIKEY_ALLOW_WRITE;
    delete process.env.TWIKEY_ENABLE_FEEDS;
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

  it("accepts the secret in the path (claude.ai connector) and as Bearer", async () => {
    const a = await post(`/mcp/${SECRET}`);
    expect(a.status).toBe(200);
    const body = await a.json();
    expect(body.result.serverInfo.name).toBe("belgian-mcp-twikey");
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
    expect(JSON.parse(text)).toMatchObject({ ok: true, twikey_configured: false, writes_enabled: false, feeds_enabled: false, mcp_access_key_configured: true });
    expect(text).not.toContain(SECRET);
  });

  it("GET /mcp is 405", async () => {
    expect((await fetch(`${base}/mcp/${SECRET}`)).status).toBe(405);
  });
});
