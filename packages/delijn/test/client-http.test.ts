import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Server } from "node:http";
import { DeLijnClient, buildPath, configFromEnv, vendorMessage } from "../src/client.js";
import { createApp, isAuthorized } from "../src/http.js";
import { callJson, connect, makeDeLijn, mockFetch } from "./helpers.js";

describe("config", () => {
  it("reads env vars and defaults to De Lijn's hosts", () => {
    const c = configFromEnv({ DELIJN_SUBSCRIPTION_KEY: " k ", DELIJN_CACHE_SECONDS: "0" });
    expect(c).toMatchObject({
      subscriptionKey: "k",
      cacheSeconds: 0,
      coreBaseUrl: "https://api.delijn.be/DLKernOpenData/api/v1",
      searchBaseUrl: "https://api.delijn.be/DLZoekOpenData/v1",
    });
  });
  it("encodes every path segment", () => {
    expect(buildPath("zoek", "haltes", "Gent/Sint Pieters")).toBe("/zoek/haltes/Gent%2FSint%20Pieters");
  });
});

describe("DeLijnClient errors", () => {
  it("refuses to call without a key", async () => {
    const fx = mockFetch();
    const client = await connect(new DeLijnClient({ ...makeDeLijn(fx.impl).config, subscriptionKey: "" }));
    const { isError, data } = await callJson(client, "delijn_list_entities");
    expect(isError).toBe(true);
    expect(data.error).toMatch(/DELIJN_SUBSCRIPTION_KEY is not set/);
    expect(fx.requests).toHaveLength(0);
  });

  it("surfaces the HTTP status and De Lijn's message", async () => {
    const fx = mockFetch({
      "/entiteiten": () =>
        new Response(JSON.stringify({ statusCode: 401, message: "Access denied due to invalid subscription key." }), { status: 401 }),
    });
    const client = await connect(makeDeLijn(fx.impl));
    const { isError, data } = await callJson(client, "delijn_list_entities");
    expect(isError).toBe(true);
    expect(data.error).toMatch(/HTTP 401/);
    expect(data.error).toMatch(/invalid subscription key/);
  });

  it("reports rate limiting with Retry-After", async () => {
    const fx = mockFetch({
      "/vervoerregios": () => new Response(JSON.stringify({ statusCode: 429, message: "Rate limit is exceeded." }), { status: 429, headers: { "Retry-After": "12" } }),
    });
    const client = await connect(makeDeLijn(fx.impl));
    const { data } = await callJson(client, "delijn_list_transport_regions");
    expect(data.error).toMatch(/HTTP 429.*Rate limit is exceeded.*Retry-After: 12s/);
  });

  it("extracts vendor messages from JSON or text", () => {
    expect(vendorMessage('{"statusCode":404,"message":"Resource not found"}')).toBe("Resource not found");
    expect(vendorMessage("plain text")).toBe("plain text");
    expect(vendorMessage("")).toBe("");
  });
});

describe("HTTP mode", () => {
  const KEY = "0123456789abcdef0123";
  let server: Server;
  let base: string;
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

  it("checks the access key", () => {
    expect(isAuthorized("", `Bearer x`, undefined)).toBe(false);
    expect(isAuthorized(KEY, `Bearer ${KEY}`, undefined)).toBe(true);
    expect(isAuthorized(KEY, undefined, KEY)).toBe(true);
    expect(isAuthorized(KEY, "Bearer wrong", "wrong")).toBe(false);
  });

  it("rejects /mcp without the key and lists tools with it", async () => {
    const body = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} });
    const headers = { "Content-Type": "application/json", Accept: "application/json, text/event-stream" };
    const denied = await fetch(`${base}/mcp`, { method: "POST", headers, body });
    expect(denied.status).toBe(401);
    const ok = await fetch(`${base}/mcp/${KEY}`, { method: "POST", headers, body });
    expect(ok.status).toBe(200);
    const json: any = await ok.json();
    expect(json.result.tools.length).toBe(20);
  });

  it("health does not leak the key", async () => {
    const res = await fetch(`${base}/health`);
    const text = await res.text();
    expect(text).not.toContain(KEY);
    expect(JSON.parse(text).mcp_access_key_configured).toBe(true);
  });
});
