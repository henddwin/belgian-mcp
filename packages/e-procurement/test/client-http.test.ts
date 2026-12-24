import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Server } from "node:http";
import { TedApiError, TedClient, configFromEnv } from "../src/client.js";
import { createApp, isAuthorized } from "../src/http.js";
import { makeTed, mockFetch } from "./helpers.js";

describe("config", () => {
  it("defaults to the public TED API host, no key", () => {
    expect(configFromEnv({})).toEqual({ baseUrl: "https://api.ted.europa.eu", cacheSeconds: 60, timeoutMs: 30000 });
    expect(configFromEnv({ E_PROCUREMENT_TED_BASE_URL: "https://example.test/", E_PROCUREMENT_CACHE_SECONDS: "0", E_PROCUREMENT_TIMEOUT_MS: "5000" })).toEqual({
      baseUrl: "https://example.test",
      cacheSeconds: 0,
      timeoutMs: 5000,
    });
  });
});

describe("TedClient", () => {
  it("surfaces HTTP status, error type and TED's message", async () => {
    const ted = makeTed(mockFetch(() => [400, "error-unknown-field"]).impl);
    const err = await ted.search({ query: "foo-bar=1", fields: ["publication-number"], limit: 1 }).catch((e) => e);
    expect(err).toBeInstanceOf(TedApiError);
    expect(err.status).toBe(400);
    expect(err.type).toBe("QUERY_UNKNOWN_FIELD");
    expect(err.message).toBe(
      "TED Search API returned HTTP 400 QUERY_UNKNOWN_FIELD: Unknown search field 'foo-bar' found in expert query (line 1, column 22)",
    );
  });

  it("also reads the error type when the body is the bare documented error object", async () => {
    const body = JSON.stringify({ type: "QUERY_SYNTAX_ERROR", location: { beginLine: 1, beginColumn: 5, endLine: 1, endColumn: 5 } });
    const impl = (async () => new Response(body, { status: 400, headers: { "Content-Type": "application/json" } })) as unknown as typeof fetch;
    const err = await makeTed(impl).search({ query: "x AND", fields: ["publication-number"] }).catch((e) => e);
    expect(err).toBeInstanceOf(TedApiError);
    expect(err.type).toBe("QUERY_SYNTAX_ERROR");
    expect(err.message).toMatch(/^TED Search API returned HTTP 400 QUERY_SYNTAX_ERROR: .* \(line 1, column 5\)$/);
  });

  it("reports a non-JSON server error with its status", async () => {
    const impl = (async () => new Response("Service Unavailable", { status: 503 })) as unknown as typeof fetch;
    const ted = makeTed(impl);
    await expect(ted.search({ query: "buyer-country=BEL", fields: ["publication-number"] })).rejects.toThrow(
      "TED Search API returned HTTP 503: Service Unavailable",
    );
  });

  it("reports network failures clearly", async () => {
    const impl = (async () => {
      throw new TypeError("fetch failed");
    }) as unknown as typeof fetch;
    await expect(makeTed(impl).search({ query: "x", fields: ["publication-number"] })).rejects.toThrow(
      "Could not reach the TED Search API at https://api.ted.europa.eu/v3/notices/search: fetch failed",
    );
  });

  it("enforces TED's documented page limits before sending", async () => {
    const fx = mockFetch();
    const ted = makeTed(fx.impl);
    await expect(ted.search({ query: "x", fields: ["a"], limit: 251 })).rejects.toThrow(/between 1 and 250/);
    const many = Array.from({ length: 41 }, (_, i) => `f${i}`);
    await expect(ted.search({ query: "x", fields: many, limit: 250 })).rejects.toThrow(/10000/);
    expect(fx.requests).toHaveLength(0);
  });

  it("caches identical searches when caching is on", async () => {
    const fx = mockFetch();
    const ted = makeTed(fx.impl, { cacheSeconds: 60 });
    const req = { query: "buyer-country=BEL", fields: ["publication-number"], limit: 2 };
    await ted.search(req);
    await ted.search(req);
    await ted.search({ ...req, page: 2 });
    expect(fx.requests).toHaveLength(2);
  });

  it("is a TedClient with the search URL derived from the base", () => {
    const ted = new TedClient({ baseUrl: "https://api.ted.europa.eu", cacheSeconds: 0, timeoutMs: 1000 });
    expect(ted.searchUrl).toBe("https://api.ted.europa.eu/v3/notices/search");
  });
});

describe("HTTP auth", () => {
  const KEY = "0123456789abcdef0123";
  it("fails closed", () => {
    expect(isAuthorized("", `Bearer ${KEY}`, undefined)).toBe(false);
    expect(isAuthorized("short", "Bearer short", undefined)).toBe(false);
    expect(isAuthorized(KEY, `Bearer ${KEY}`, undefined)).toBe(true);
    expect(isAuthorized(KEY, undefined, KEY)).toBe(true);
    expect(isAuthorized(KEY, "Bearer wrong-key-wrong-key", undefined)).toBe(false);
  });

  let server: Server;
  let base = "";
  const saved = process.env.MCP_ACCESS_KEY;
  beforeAll(async () => {
    process.env.MCP_ACCESS_KEY = KEY;
    server = createApp().listen(0);
    await new Promise((r) => server.once("listening", r));
    const addr = server.address();
    base = `http://127.0.0.1:${typeof addr === "object" && addr ? addr.port : 0}`;
  });
  afterAll(() => {
    server?.close();
    if (saved === undefined) delete process.env.MCP_ACCESS_KEY;
    else process.env.MCP_ACCESS_KEY = saved;
  });

  it("rejects /mcp without the key and lists tools with it", async () => {
    const init = (auth?: string) => ({
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
        ...(auth ? { Authorization: auth } : {}),
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }),
    });
    expect((await fetch(`${base}/mcp`, init())).status).toBe(401);
    const res = await fetch(`${base}/mcp`, init(`Bearer ${KEY}`));
    expect(res.status).toBe(200);
    const body: any = await res.json();
    expect(body.result.tools.length).toBe(6);
    expect((await fetch(`${base}/mcp`)).status).toBe(405);
    const health: any = await (await fetch(`${base}/health`)).json();
    expect(health).toEqual({ ok: true, api_host: "https://api.ted.europa.eu", mcp_access_key_configured: true });
  });
});
