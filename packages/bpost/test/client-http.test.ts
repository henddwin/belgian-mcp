import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Server } from "node:http";
import { configFromEnv, vendorMessage } from "../src/client.js";
import { createApp, isAuthorized } from "../src/http.js";
import { fixture, makeBpost, mockFetch } from "./helpers.js";

describe("config", () => {
  it("defaults to the hosts in the bpost manuals", () => {
    const c = configFromEnv({});
    expect(c.shmBaseUrl).toBe("https://shm-rest.bpost.cloud/services/shm");
    expect(c.trackingBaseUrl).toBe("https://api.parcel.bpost.cloud/services/trackedmail");
    expect(c.geolocatorBaseUrl).toBe("https://pudo.bpost.cloud/Locator");
    expect(c.addressBaseUrl).toBe("https://api.mailops.bpost.cloud/roa-info/externalMailingAddressProofingRest");
    expect(c.allowWrite).toBe(false);
    expect(c.cacheSeconds).toBe(300);
  });

  it("reads env vars, trims them and insists on https", () => {
    const c = configFromEnv({ BPOST_ACCOUNT_ID: " 123456 ", BPOST_PASSPHRASE: " p ", BPOST_SHM_BASE_URL: "https://example.test/shm/", BPOST_CACHE_SECONDS: "0" });
    expect(c).toMatchObject({ accountId: "123456", passphrase: "p", shmBaseUrl: "https://example.test/shm", cacheSeconds: 0 });
    expect(() => configFromEnv({ BPOST_SHM_BASE_URL: "http://example.test" })).toThrow(/https/);
  });
});

describe("BpostClient", () => {
  it("rejects an account ID that is not six digits before any request", async () => {
    const fx = mockFetch([]);
    const bpost = makeBpost(fx.impl, { accountId: "12AB" });
    await expect(bpost.getOrder("X")).rejects.toThrow(/six digits/);
    expect(fx.requests).toHaveLength(0);
  });

  it("names the missing credential per service", async () => {
    const fx = mockFetch([]);
    const bpost = makeBpost(fx.impl, { passphrase: "", geolocatorApiKey: "", addressApiKey: "" });
    await expect(bpost.getProductConfiguration()).rejects.toThrow(/BPOST_PASSPHRASE/);
    await expect(bpost.locator("search", [["Zone", "1000"]])).rejects.toThrow(/BPOST_GEOLOCATOR_API_KEY/);
    await expect(bpost.validateAddresses({})).rejects.toThrow(/BPOST_ADDRESS_API_KEY/);
    expect(fx.requests).toHaveLength(0);
  });

  it("reads bpost's exception formats", () => {
    expect(vendorMessage(fixture("business-exception.xml"))).toBe("[409] The order is in CANCELLED state and cannot be modified anymore.");
    expect(
      vendorMessage('<unknownItems xmlns="http://schema.post.be/shm/deepintegration/v3/"><order>REF_1</order><order>REF_2</order></unknownItems>'),
    ).toBe("Unknown items: REF_1, REF_2");
    expect(vendorMessage("<invalidSelection><error>Product not allowed</error></invalidSelection>")).toBe("Product not allowed");
    expect(vendorMessage("plain text")).toBe("plain text");
  });

  it("reports network failures as errors, not as empty results", async () => {
    const impl = (async () => {
      throw new Error("getaddrinfo ENOTFOUND");
    }) as unknown as typeof fetch;
    await expect(makeBpost(impl).getTrackingInfo("323212345659900040669030")).rejects.toThrow(/Network error calling bpost tracking/);
  });

  it("logs calls without secrets", async () => {
    const fx = mockFetch([{ match: /orders/, fixture: "order-info.xml" }]);
    const bpost = makeBpost(fx.impl);
    await bpost.getOrder("WEB-1");
    expect(bpost.calls).toEqual(["GET shm /orders/{reference}"]);
  });
});

describe("HTTP mode", () => {
  const KEY = "k".repeat(32);
  let server: Server;
  let base: string;
  const prev = process.env.MCP_ACCESS_KEY;

  beforeAll(async () => {
    process.env.MCP_ACCESS_KEY = KEY;
    const app = createApp();
    await new Promise<void>((resolve) => {
      server = app.listen(0, "127.0.0.1", () => resolve());
    });
    const addr = server.address();
    base = `http://127.0.0.1:${typeof addr === "object" && addr ? addr.port : 0}`;
  });
  afterAll(async () => {
    if (prev === undefined) delete process.env.MCP_ACCESS_KEY;
    else process.env.MCP_ACCESS_KEY = prev;
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it("isAuthorized fails closed", () => {
    expect(isAuthorized("", "Bearer x", undefined)).toBe(false);
    expect(isAuthorized("short", "Bearer short", undefined)).toBe(false);
    expect(isAuthorized(KEY, `Bearer ${KEY}`, undefined)).toBe(true);
    expect(isAuthorized(KEY, undefined, KEY)).toBe(true);
    expect(isAuthorized(KEY, "Bearer wrong", "wrong")).toBe(false);
  });

  it("rejects /mcp without the key and only allows POST", async () => {
    const init = { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" };
    expect((await fetch(`${base}/mcp`, init)).status).toBe(401);
    expect((await fetch(`${base}/mcp/wrong-key`, init)).status).toBe(401);
    expect((await fetch(`${base}/mcp`)).status).toBe(405);
  });

  it("serves the tool list over streamable HTTP with the key, read-only by default", async () => {
    const res = await fetch(`${base}/mcp/${KEY}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }),
    });
    expect(res.status).toBe(200);
    const json: any = await res.json();
    const names = json.result.tools.map((t: any) => t.name);
    expect(names).toContain("bpost_track_parcel");
    expect(names).not.toContain("bpost_create_order");
  });

  it("/health shows what is configured without secrets", async () => {
    const res = await fetch(`${base}/health`);
    const json: any = await res.json();
    expect(json.ok).toBe(true);
    expect(json.mcp_access_key_configured).toBe(true);
    expect(json.write_enabled).toBeTypeOf("boolean");
    expect(JSON.stringify(json)).not.toContain(KEY);
  });
});
