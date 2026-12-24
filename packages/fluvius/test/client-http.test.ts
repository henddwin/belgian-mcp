import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Server } from "node:http";
import { DEFAULT_BASE_URL, buildUrl, configFromEnv, describeError, odsqlString } from "../src/client.js";
import { createApp, isAuthorized } from "../src/http.js";
import { OPENAPI, makeFluvius, mockFetch } from "./helpers.js";

describe("config", () => {
  it("defaults to the public portal, keyless, with a cache", () => {
    const c = configFromEnv({});
    expect(c.baseUrl).toBe(DEFAULT_BASE_URL);
    expect(c.baseUrl).toBe(OPENAPI.server);
    expect(c.apiKey).toBeUndefined();
    expect(c.cacheSeconds).toBe(300);
  });
  it("reads env vars", () => {
    const c = configFromEnv({ FLUVIUS_BASE_URL: "https://example.test/api/explore/v2.1/", FLUVIUS_API_KEY: " k ", FLUVIUS_CACHE_SECONDS: "0" });
    expect(c).toMatchObject({ baseUrl: "https://example.test/api/explore/v2.1", apiKey: "k", cacheSeconds: 0 });
  });
});

describe("FluviusClient", () => {
  it("refuses paths outside the read-only allowlist", async () => {
    const fx = mockFetch();
    const c = makeFluvius(fx.impl);
    await expect(c.get("/catalog/exports/csv")).rejects.toThrow(/allowlist/);
    await expect(c.get("/catalog/datasets/x/records/../../../monitoring")).rejects.toThrow(/allowlist/);
    await expect(c.get("/catalog/datasets/../records")).rejects.toThrow(/allowlist/);
    expect(fx.requests).toHaveLength(0);
  });

  it("sends no Authorization header without a key, and Apikey <key> with one", async () => {
    const url = `${DEFAULT_BASE_URL}/catalog/datasets/1_21-aangemelde-oplaadpunten-voor-ev`;
    const fx = mockFetch();
    await makeFluvius(fx.impl).get("/catalog/datasets/1_21-aangemelde-oplaadpunten-voor-ev");
    expect(fx.requests[0].url).toBe(url);
    expect(fx.requests[0].headers.Authorization).toBeUndefined();
    const fx2 = mockFetch();
    await makeFluvius(fx2.impl, { apiKey: "test-key" }).get("/catalog/datasets/1_21-aangemelde-oplaadpunten-voor-ev");
    expect(fx2.requests[0].headers.Authorization).toBe("Apikey test-key");
  });

  it("caches identical calls when caching is on", async () => {
    const fx = mockFetch();
    const c = makeFluvius(fx.impl, { cacheSeconds: 60 });
    await c.getDataset("1_21-aangemelde-oplaadpunten-voor-ev");
    await c.getDataset("1_21-aangemelde-oplaadpunten-voor-ev");
    expect(fx.requests).toHaveLength(1);
  });

  it("explains a network failure without hiding it", async () => {
    const impl = (async () => {
      throw new Error("getaddrinfo ENOTFOUND");
    }) as unknown as typeof fetch;
    await expect(makeFluvius(impl).getDataset("x")).rejects.toThrow(/Could not reach the Fluvius open data API.*ENOTFOUND/);
  });
});

describe("query building", () => {
  it("escapes ODSQL string literals", () => {
    expect(odsqlString('Sint-"Niklaas"')).toBe('"Sint-\\"Niklaas\\""');
    expect(odsqlString("a\\b")).toBe('"a\\\\b"');
  });
  it("repeats array parameters and drops empty ones", () => {
    const u = buildUrl(DEFAULT_BASE_URL, "/catalog/datasets/x/facets", { facet: ["a", "b"], where: undefined, refine: "" });
    expect(u).toBe(`${DEFAULT_BASE_URL}/catalog/datasets/x/facets?facet=a&facet=b`);
  });
  it("reads the documented 400 example", () => {
    expect(describeError(400, JSON.stringify(OPENAPI.examples.bad_request)).message).toBe(
      "Fluvius open data API 400 ODSQLError: ODSQL query is malformed: invalid_function() Clause(s) containing the error(s): select.",
    );
  });
  it("keeps a non-JSON error body", () => {
    expect(describeError(502, "<html>Bad gateway</html>").message).toBe("Fluvius open data API 502: <html>Bad gateway</html>");
  });
});

describe("HTTP mode", () => {
  const KEY = "a".repeat(32);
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

  it("fails closed on a short or missing key", () => {
    expect(isAuthorized("", "Bearer x", undefined)).toBe(false);
    expect(isAuthorized("short", "Bearer short", undefined)).toBe(false);
    expect(isAuthorized(KEY, `Bearer ${KEY}`, undefined)).toBe(true);
    expect(isAuthorized(KEY, undefined, KEY)).toBe(true);
    expect(isAuthorized(KEY, "Bearer wrong", "wrong")).toBe(false);
  });

  it("rejects /mcp without the key and lists tools with it", async () => {
    const body = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} });
    const headers = { "Content-Type": "application/json", Accept: "application/json, text/event-stream" };
    const denied = await fetch(`${base}/mcp`, { method: "POST", headers, body });
    expect(denied.status).toBe(401);
    const res = await fetch(`${base}/mcp/${KEY}`, { method: "POST", headers, body });
    expect(res.status).toBe(200);
    const json: any = await res.json();
    expect(json.result.tools.length).toBe(14);
  });

  it("health does not leak secrets", async () => {
    const res = await fetch(`${base}/health`);
    const json: any = await res.json();
    expect(json.ok).toBe(true);
    expect(JSON.stringify(json)).not.toContain(KEY);
  });
});
