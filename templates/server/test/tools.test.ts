// Offline tests of the client and every tool, against fixtures. TEMPLATE: one test per tool at least: the exact
// request sent (method, path, query, body), the shape returned, and the error path.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Server } from "node:http";
import { buildQuery, configFromEnv, normalizeApiUrl } from "../src/client.js";
import { createApp, isAuthorized } from "../src/http.js";
import { API_KEY, callJson, connect, makeClient, mockFetch } from "./helpers.js";

describe("config", () => {
  it("reads env vars; writes are off unless asked", () => {
    expect(configFromEnv({ EXAMPLE_API_KEY: " k " })).toMatchObject({ apiKey: "k", apiUrl: "https://api.example.com", allowWrite: false });
    expect(configFromEnv({ EXAMPLE_ALLOW_WRITE: "1" }).allowWrite).toBe(true);
    expect(configFromEnv({ EXAMPLE_ALLOW_WRITE: "0" }).allowWrite).toBe(false);
  });

  it("keeps the API URL on the vendor's domain", () => {
    expect(normalizeApiUrl("")).toBe("https://api.example.com");
    expect(normalizeApiUrl("https://sandbox.api.example.com/")).toBe("https://sandbox.api.example.com");
    expect(() => normalizeApiUrl("https://api.example.org")).toThrow(/example\.com/);
    expect(() => normalizeApiUrl("not a url")).toThrow(/not a valid URL/);
  });

  it("skips empty query values", () => {
    expect(buildQuery({ a: 1, b: undefined, c: "" })).toBe("?a=1");
  });
});

describe("read tools", () => {
  it("example_get_status sends the key as a Bearer header, never in the URL", async () => {
    const fx = mockFetch({ "GET /v1/status": "status" });
    const r = await callJson(await connect(makeClient(fx.impl)), "example_get_status");
    expect(r.isError).toBe(false);
    expect(r.data).toMatchObject({ connected: true, account: { name: "Voorbeeld BV" }, writesEnabled: false });
    expect(fx.requests[0].headers.Authorization).toBe(`Bearer ${API_KEY}`);
    expect(fx.requests[0].url).not.toContain(API_KEY);
    expect(r.text).not.toContain(API_KEY);
  });

  it("example_list_items sends the documented query parameters and returns the page", async () => {
    const fx = mockFetch({ "GET /v1/items": "items" });
    const r = await callJson(await connect(makeClient(fx.impl)), "example_list_items", { state: "open", created_from: "2026-12-01", page: 1 });
    expect(Object.fromEntries(fx.requests[0].query)).toEqual({ state: "open", created_from: "2026-12-01", page: "1", per_page: "25" });
    expect(r.data.returned).toBe(2);
    expect(r.data.items[0]).toMatchObject({ id: "itm_2", state: "open" });
    expect(r.data.next_page).toBe(2);
  });

  it("passes the vendor's error through, with a hint, instead of an empty answer", async () => {
    const fx = mockFetch({ "GET /v1/status": () => ({ status: 401, fixture: "error-unauthorized" }) });
    const r = await callJson(await connect(makeClient(fx.impl)), "example_get_status");
    expect(r.isError).toBe(true);
    expect(r.data.error).toMatch(/HTTP 401 for GET \/v1\/status: invalid_api_key: The API key is not valid\..*EXAMPLE_API_KEY/);
  });

  it("says clearly when no key is set, without calling the API", async () => {
    const fx = mockFetch({});
    const r = await callJson(await connect(makeClient(fx.impl, { apiKey: "" })), "example_get_status");
    expect(r.isError).toBe(true);
    expect(r.data.error).toMatch(/EXAMPLE_API_KEY is not set/);
    expect(fx.requests).toHaveLength(0);
  });
});

describe("write tools", () => {
  it("the client refuses anything but GET without EXAMPLE_ALLOW_WRITE", async () => {
    const fx = mockFetch({});
    await expect(makeClient(fx.impl).request("POST", "/v1/items", { json: {} })).rejects.toThrow(/EXAMPLE_ALLOW_WRITE/);
    expect(fx.requests).toHaveLength(0);
  });

  it("example_create_item posts JSON when writes are on", async () => {
    const fx = mockFetch({ "POST /v1/items": "item-create" });
    const r = await callJson(await connect(makeClient(fx.impl, { allowWrite: true })), "example_create_item", { title: "New item", amount: 10.5 });
    expect(r.isError).toBe(false);
    expect(JSON.parse(fx.requests[0].body)).toEqual({ title: "New item", amount: 10.5 });
    expect(r.data.item).toMatchObject({ id: "itm_3" });
  });
});

describe("http mode", () => {
  let server: Server;
  let base = "";
  const KEY = "k".repeat(32);
  const saved = process.env.MCP_ACCESS_KEY;

  beforeAll(async () => {
    process.env.MCP_ACCESS_KEY = KEY;
    server = createApp().listen(0);
    await new Promise((r) => server.once("listening", r));
    const addr = server.address();
    base = `http://127.0.0.1:${typeof addr === "object" && addr ? addr.port : 0}`;
  });
  afterAll(() => {
    server.close();
    if (saved === undefined) delete process.env.MCP_ACCESS_KEY;
    else process.env.MCP_ACCESS_KEY = saved;
  });

  it("checks the access key in constant time and fails closed", () => {
    expect(isAuthorized("", "Bearer x", undefined)).toBe(false);
    expect(isAuthorized("short", "Bearer short", undefined)).toBe(false);
    expect(isAuthorized(KEY, `Bearer ${KEY}`, undefined)).toBe(true);
    expect(isAuthorized(KEY, undefined, KEY)).toBe(true);
    expect(isAuthorized(KEY, "Bearer wrong", "wrong")).toBe(false);
  });

  it("answers 401 without the key and lists tools with it", async () => {
    const init = (auth?: string) => ({
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream", ...(auth ? { Authorization: auth } : {}) },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }),
    });
    expect((await fetch(`${base}/mcp`, init())).status).toBe(401);
    const res = await fetch(`${base}/mcp`, init(`Bearer ${KEY}`));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.result.tools.map((t: { name: string }) => t.name)).toContain("example_get_status");
    const health = await (await fetch(`${base}/health`)).json();
    expect(JSON.stringify(health)).not.toContain(KEY);
  });
});
