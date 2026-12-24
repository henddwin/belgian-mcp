import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Server } from "node:http";
import { MAX_CACHE_ENTRIES, VdabClient, configFromEnv, vendorMessage } from "../src/client.js";
import { createApp, isAuthorized } from "../src/http.js";
import { TEST_KEY, callJson, connect, fixture, makeVdab, mockFetch } from "./helpers.js";

describe("config", () => {
  it("reads env vars and defaults to VDAB's open data hosts", () => {
    const c = configFromEnv({ VDAB_API_KEY: " k ", VDAB_CACHE_SECONDS: "0" });
    expect(c).toMatchObject({
      apiKey: "k",
      cacheSeconds: 0,
      competentBaseUrl: "https://api.vdab.be/services/opendata/competent/v2",
      eventsBaseUrl: "https://api.vdab.be/services/opendata/evenementen/v1",
    });
    expect(configFromEnv({ VDAB_COMPETENT_BASE_URL: "https://example.test/c/" }).competentBaseUrl).toBe("https://example.test/c");
    expect(configFromEnv({ VDAB_CACHE_SECONDS: "-1" }).cacheSeconds).toBe(300);
  });
});

describe("VdabClient errors", () => {
  it("explains a missing key without calling VDAB", async () => {
    const fx = mockFetch([]);
    const client = await connect(makeVdab(fx.impl, { apiKey: "" }));
    const { isError, data } = await callJson(client, "vdab_search_competent", { searchValue: "kok" });
    expect(isError).toBe(true);
    expect(data.error).toMatch(/VDAB_API_KEY is not set/);
    expect(data.error).toContain("developer.vdab.be/opendata");
    expect(fx.requests).toHaveLength(0);
  });

  it("surfaces the gateway's 401 (body recorded from api.vdab.be without a key)", async () => {
    const fx = mockFetch([[/.*/, { status: 401, fixture: "error-gateway-401" }]]);
    const client = await connect(makeVdab(fx.impl));
    const { isError, data, text } = await callJson(client, "vdab_get_competent_release");
    expect(isError).toBe(true);
    expect(data.error).toMatch(/HTTP 401: Unauthorized: Invalid client id or secret\./);
    expect(data.error).toMatch(/Check VDAB_API_KEY/);
    expect(text).not.toContain(TEST_KEY);
  });

  it("surfaces Competent's own messages on a 404 (documented example)", async () => {
    const fx = mockFetch([[/.*/, { status: 404, fixture: "error-release-404" }]]);
    const client = await connect(makeVdab(fx.impl));
    const { isError, data } = await callJson(client, "vdab_get_competent_release", { releaseNumber: "77.0" });
    expect(isError).toBe(true);
    expect(data.error).toContain("HTTP 404: The requested entity (with ReleaseCode 77.0) does not exist (anymore).");
  });

  it("reports a network failure clearly", async () => {
    const impl = (async () => {
      throw new Error("getaddrinfo ENOTFOUND");
    }) as unknown as typeof fetch;
    const client = await connect(makeVdab(impl));
    const { isError, data } = await callJson(client, "vdab_list_events");
    expect(isError).toBe(true);
    expect(data.error).toMatch(/Could not reach VDAB .*ENOTFOUND/);
  });

  it("vendorMessage handles text and the events error shape", () => {
    expect(vendorMessage('{"code":403,"message":"Geen toegang. API key vereist."}')).toBe("Geen toegang. API key vereist.");
    expect(vendorMessage("plain text")).toBe("plain text");
    expect(vendorMessage("")).toBe("");
    expect(JSON.parse(fixture("error-gateway-401")).httpCode).toBe("401");
  });

  it("caches identical calls when caching is on", async () => {
    const fx = mockFetch([[/.*/, "release"]]);
    const client = await connect(makeVdab(fx.impl, { cacheSeconds: 60 }));
    await callJson(client, "vdab_get_competent_release");
    await callJson(client, "vdab_get_competent_release");
    expect(fx.requests).toHaveLength(1);
  });

  it("keeps the cache bounded", async () => {
    const fx = mockFetch([[/.*/, "release"]]);
    const vdab = makeVdab(fx.impl, { cacheSeconds: 60 });
    for (let i = 0; i < MAX_CACHE_ENTRIES + 5; i++) await vdab.get("competent", "/releases/current", { page: i });
    expect((vdab as any).cache.size).toBeLessThanOrEqual(MAX_CACHE_ENTRIES);
  });

  it("repeats array query values", () => {
    expect(VdabClient.queryString({ lang: ["nl", "fr"], page: 0, x: undefined, y: "" })).toBe("?lang=nl&lang=fr&page=0");
  });
});

describe("HTTP mode", () => {
  let server: Server;
  let base = "";
  const KEY = "0123456789abcdef-test";

  beforeAll(async () => {
    process.env.MCP_ACCESS_KEY = KEY;
    process.env.VDAB_API_KEY = "";
    await new Promise<void>((resolve) => {
      server = createApp().listen(0, () => resolve());
    });
    const addr = server.address();
    base = `http://127.0.0.1:${typeof addr === "object" && addr ? addr.port : 0}`;
  });
  afterAll(() => {
    server?.close();
    delete process.env.MCP_ACCESS_KEY;
  });

  it("isAuthorized fails closed", () => {
    expect(isAuthorized("", "Bearer x", undefined)).toBe(false);
    expect(isAuthorized("short", "Bearer short", undefined)).toBe(false);
    expect(isAuthorized(KEY, `Bearer ${KEY}`, undefined)).toBe(true);
    expect(isAuthorized(KEY, undefined, KEY)).toBe(true);
    expect(isAuthorized(KEY, "Bearer wrong-wrong-wrong", undefined)).toBe(false);
  });

  it("rejects /mcp without the key and reports health without secrets", async () => {
    const r = await fetch(`${base}/mcp`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
    expect(r.status).toBe(401);
    const h = await (await fetch(`${base}/health`)).json();
    expect(h).toMatchObject({ ok: true, vdab_configured: false, mcp_access_key_configured: true });
    expect(JSON.stringify(h)).not.toContain(KEY);
  });

  it("lists tools over streamable HTTP with the path key", async () => {
    const r = await fetch(`${base}/mcp/${KEY}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }),
    });
    expect(r.status).toBe(200);
    const j: any = await r.json();
    expect(j.result.tools.length).toBeGreaterThan(5);
  });
});
