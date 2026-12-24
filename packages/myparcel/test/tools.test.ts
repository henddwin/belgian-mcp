// Offline tests of the client and every tool, against the reference samples in test/fixtures.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Server } from "node:http";
import { buildQuery, configFromEnv, normalizeApiUrl } from "../src/client.js";
import { createApp, isAuthorized } from "../src/http.js";
import { API_KEY, callJson, connect, makeClient, mockFetch } from "./helpers.js";

const AUTH = `bearer ${Buffer.from(API_KEY).toString("base64")}`;
const q = (r: { query: URLSearchParams }) => Object.fromEntries(r.query);

describe("config", () => {
  it("reads env vars; writes are off unless asked", () => {
    expect(configFromEnv({ MYPARCEL_API_KEY: " k " })).toMatchObject({ apiKey: "k", apiUrl: "https://api.myparcel.nl", allowWrite: false });
    expect(configFromEnv({ MYPARCEL_ALLOW_WRITE: "1" }).allowWrite).toBe(true);
    expect(configFromEnv({ MYPARCEL_ALLOW_WRITE: "0" }).allowWrite).toBe(false);
  });

  it("accepts only the two documented API hosts", () => {
    expect(normalizeApiUrl("")).toBe("https://api.myparcel.nl");
    expect(normalizeApiUrl("https://api.sendmyparcel.be/")).toBe("https://api.sendmyparcel.be");
    expect(() => normalizeApiUrl("https://api.myparcel.com")).toThrow(/api\.myparcel\.nl/);
    expect(() => normalizeApiUrl("https://backoffice.sendmyparcel.be")).toThrow(/api\.sendmyparcel\.be/);
    expect(() => normalizeApiUrl("not a url")).toThrow(/not a valid URL/);
  });

  it("skips empty query values and keeps the documented list separators", () => {
    expect(buildQuery({ a: 1, b: undefined, c: "" })).toBe("?a=1");
    expect(buildQuery({ status: "1;2", positions: "3,4", cutoff_time: "15:30:00" })).toBe("?status=1;2&positions=3,4&cutoff_time=15:30:00");
  });
});

describe("read tools", () => {
  it("myparcel_check_connection sends the base64 key after bearer, never in the URL or the result", async () => {
    const fx = mockFetch({ "GET /shipments": "shipments-search" });
    const r = await callJson(await connect(makeClient(fx.impl)), "myparcel_check_connection");
    expect(r.isError).toBe(false);
    expect(r.data).toEqual({ connected: true, shipments_in_account: 50, apiUrl: "https://api.myparcel.nl", writesEnabled: false });
    expect(fx.requests[0].headers.Authorization).toBe(AUTH);
    expect(fx.requests[0].headers["User-Agent"]).toMatch(/^belgian-mcp-myparcel\/0\.1\.0 Node\//);
    expect(q(fx.requests[0])).toEqual({ page: "1", size: "30" });
    for (const secret of [API_KEY, Buffer.from(API_KEY).toString("base64")]) {
      expect(fx.requests[0].url).not.toContain(secret);
      expect(r.text).not.toContain(secret);
    }
  });

  it("myparcel_list_shipments sends the documented filters and returns the page", async () => {
    const fx = mockFetch({ "GET /shipments": "shipments-search" });
    const r = await callJson(await connect(makeClient(fx.impl)), "myparcel_list_shipments", {
      q: "Parcel",
      status: [1, 2],
      from: "2026-12-01",
      to: "2026-12-24 23:59:59",
      dropoff_today: false,
      size: 50,
      order: "DESC",
    });
    expect(r.isError).toBe(false);
    expect(fx.requests[0].url).toContain("status=1;2");
    expect(q(fx.requests[0])).toEqual({ q: "Parcel", status: "1;2", from: "2026-12-01", to: "2026-12-24 23:59:59", dropoff_today: "0", size: "50", order: "DESC" });
    expect(r.data).toMatchObject({ returned: 1, page: 1, size: 30, results: 50 });
    expect(r.data.shipments[0]).toMatchObject({ id: 12345, barcode: "3SMYPA77773333", status: 1 });
  });

  it("myparcel_list_shipments refuses an undocumented status and a page size below 30", async () => {
    const fx = mockFetch({});
    const mcp = await connect(makeClient(fx.impl));
    expect((await callJson(mcp, "myparcel_list_shipments", { status: [25] })).isError).toBe(true);
    expect((await callJson(mcp, "myparcel_list_shipments", { size: 10 })).isError).toBe(true);
    expect(fx.requests).toHaveLength(0);
  });

  it("an answer without the documented array is an error, not an empty list", async () => {
    const fx = mockFetch({ "GET /shipments": () => ({ body: JSON.stringify({ data: {} }) }) });
    const r = await callJson(await connect(makeClient(fx.impl)), "myparcel_list_shipments");
    expect(r.isError).toBe(true);
    expect(r.data.error).toMatch(/without the documented data\.search_results\.shipments array/);
  });

  it("myparcel_get_shipments joins the ids with a semicolon", async () => {
    const fx = mockFetch({ "GET /shipments/12345;67890": "shipments-by-id" });
    const r = await callJson(await connect(makeClient(fx.impl)), "myparcel_get_shipments", { ids: [12345, 67890] });
    expect(r.isError).toBe(false);
    expect(fx.calls()).toEqual(["GET /shipments/12345;67890"]);
    expect(r.data.shipments[0]).toMatchObject({ id: 12345, carrier_id: 2 });
  });

  it("myparcel_track_shipments asks for the delivery moment and a language", async () => {
    const fx = mockFetch({ "GET /tracktraces/43393092": "tracktraces" });
    const r = await callJson(await connect(makeClient(fx.impl)), "myparcel_track_shipments", { ids: [43393092], delivery_moment: true, language: "en_GB" });
    expect(r.isError).toBe(false);
    expect(q(fx.requests[0])).toEqual({ extra_info: "delivery_moment" });
    expect(fx.requests[0].headers["Accept-Language"]).toBe("en_GB");
    expect(fx.requests[0].headers.Authorization).toBe(AUTH);
    expect(r.data.tracktraces[0].status).toEqual({ current: 7, main: "delivered", final: true });
  });

  it("myparcel_get_delivery_options is public: no key sent, works without one", async () => {
    const fx = mockFetch({ "GET /delivery_options": "delivery-options-be" });
    const r = await callJson(await connect(makeClient(fx.impl, { apiKey: "" })), "myparcel_get_delivery_options", {
      platform: "belgie",
      carrier: "bpost",
      cc: "be",
      postal_code: "1000",
      number: "49",
      dropoff_days: [1, 2, 3, 4, 5],
      saturday_delivery: true,
    });
    expect(r.isError).toBe(false);
    expect(q(fx.requests[0])).toEqual({
      platform: "belgie",
      carrier: "bpost",
      cc: "BE",
      postal_code: "1000",
      number: "49",
      dropoff_days: "1,2,3,4,5",
      saturday_delivery: "1",
    });
    expect(fx.requests[0].headers.Authorization).toBeUndefined();
    expect(fx.requests[0].headers.Accept).toBe("application/json;charset=utf-8");
    expect(r.data.delivery).toHaveLength(2);
    expect(r.data.delivery[0].time[0]).toMatchObject({ price_comment: "standard", price: { amount: 0 } });
  });

  it("myparcel_get_delivery_options passes MyParcel's error code through", async () => {
    const fx = mockFetch({ "GET /delivery_options": () => ({ status: 503, fixture: "error-delivery-options" }) });
    const r = await callJson(await connect(makeClient(fx.impl)), "myparcel_get_delivery_options", { cc: "BE", postal_code: "1000", number: "1" });
    expect(r.isError).toBe(true);
    expect(r.data.error).toMatch(/HTTP 503 for GET \/delivery_options: 9: Example/);
  });

  it("myparcel_find_pickup_locations sends coordinates and returns the points", async () => {
    const fx = mockFetch({ "GET /pickup_locations": "pickup-locations" });
    const r = await callJson(await connect(makeClient(fx.impl)), "myparcel_find_pickup_locations", {
      carrier: "postnl",
      cc: "NL",
      postal_code: "2132JE",
      number: "31",
      exclude_parcel_lockers: true,
    });
    expect(r.isError).toBe(false);
    expect(q(fx.requests[0])).toEqual({ carrier: "postnl", cc: "NL", postal_code: "2132JE", number: "31", exclude_parcel_lockers: "1" });
    expect(fx.requests[0].headers.Authorization).toBeUndefined();
    expect(fx.requests[0].headers.Accept).toBe("application/json;charset=utf-8;version=2.0");
    expect(r.data.pickup_locations[0].location).toMatchObject({ location_code: "176227", retail_network_id: "PNPNL-01" });
  });

  it("passes the vendor's error through, with a hint, instead of an empty answer", async () => {
    const fx = mockFetch({ "GET /shipments": () => ({ status: 401, fixture: "error-unauthorized" }) });
    const r = await callJson(await connect(makeClient(fx.impl)), "myparcel_check_connection");
    expect(r.isError).toBe(true);
    expect(r.data.error).toMatch(/HTTP 401 for GET \/shipments: 3001: Toestemming geweigerd\. \(selectShipment\).*MYPARCEL_API_KEY/);
  });

  it("explains a 429 without retrying", async () => {
    const fx = mockFetch({ "GET /tracktraces/1": () => ({ status: 429, body: "" }) });
    const r = await callJson(await connect(makeClient(fx.impl)), "myparcel_track_shipments", { ids: [1] });
    expect(r.isError).toBe(true);
    expect(r.data.error).toMatch(/HTTP 429.*5 minutes/);
    expect(fx.requests).toHaveLength(1);
  });

  it("says clearly when no key is set, without calling the API", async () => {
    const fx = mockFetch({});
    const r = await callJson(await connect(makeClient(fx.impl, { apiKey: "" })), "myparcel_check_connection");
    expect(r.isError).toBe(true);
    expect(r.data.error).toMatch(/MYPARCEL_API_KEY is not set/);
    expect(fx.requests).toHaveLength(0);
  });
});

describe("write tools", () => {
  it("the client refuses POST, DELETE and the label GET without MYPARCEL_ALLOW_WRITE", async () => {
    const fx = mockFetch({});
    const c = makeClient(fx.impl);
    await expect(c.request("POST", "/shipments", { json: {} })).rejects.toThrow(/MYPARCEL_ALLOW_WRITE/);
    await expect(c.request("DELETE", "/shipments/1")).rejects.toThrow(/MYPARCEL_ALLOW_WRITE/);
    await expect(c.request("GET", "/shipment_labels/1", { write: true })).rejects.toThrow(/MYPARCEL_ALLOW_WRITE/);
    await expect(c.request("GET", "/accounts")).rejects.toThrow(/unexpected MyParcel path/);
    expect(fx.requests).toHaveLength(0);
  });

  it("myparcel_create_shipment posts one concept shipment in the documented envelope", async () => {
    const fx = mockFetch({ "POST /shipments": "shipment-ids" });
    const r = await callJson(await connect(makeClient(fx.impl, { allowWrite: true })), "myparcel_create_shipment", {
      carrier: 2,
      reference_identifier: "order-012356",
      recipient: { cc: "BE", city: "Antwerpen", street: "Adriaan Brouwerstraat", number: "16", person: "Test", postal_code: "2000" },
      package_type: 1,
      delivery_type: 4,
      signature: true,
      insurance_cents: 50000,
      pickup: { city: "ANTWERPEN", location_code: "618925", location_name: "KLAPKRANT", number: "15", postal_code: "2000", street: "KLAPDORP" },
    });
    expect(r.isError).toBe(false);
    expect(fx.requests[0].headers["Content-Type"]).toBe("application/vnd.shipment+json;version=1.1;charset=utf-8");
    expect(JSON.parse(fx.requests[0].body)).toEqual({
      data: {
        shipments: [
          {
            carrier: 2,
            reference_identifier: "order-012356",
            recipient: { cc: "BE", city: "Antwerpen", street: "Adriaan Brouwerstraat", number: "16", person: "Test", postal_code: "2000" },
            options: { package_type: 1, delivery_type: 4, signature: 1, insurance: { amount: 50000, currency: "EUR" } },
            pickup: { city: "ANTWERPEN", location_code: "618925", location_name: "KLAPKRANT", number: "15", postal_code: "2000", street: "KLAPDORP" },
          },
        ],
      },
    });
    expect(r.data).toEqual({ created: [{ id: 49571535, reference_identifier: "order-012356" }], status: "concept" });
  });

  it("myparcel_create_shipment refuses pickup delivery without a pickup point", async () => {
    const fx = mockFetch({});
    const r = await callJson(await connect(makeClient(fx.impl, { allowWrite: true })), "myparcel_create_shipment", {
      carrier: 4,
      recipient: { cc: "BE", city: "Gent", street: "Veldstraat", number: "1", person: "Test", postal_code: "9000" },
      package_type: 1,
      delivery_type: 4,
    });
    expect(r.isError).toBe(true);
    expect(fx.requests).toHaveLength(0);
  });

  it("myparcel_create_labels asks for the JSON link with format and positions", async () => {
    const fx = mockFetch({ "GET /shipment_labels/2;3": "label-link" });
    const r = await callJson(await connect(makeClient(fx.impl, { allowWrite: true })), "myparcel_create_labels", { ids: [2, 3], format: "A4", positions: [3, 4] });
    expect(r.isError).toBe(false);
    expect(fx.requests[0].url).toContain("positions=3,4");
    expect(q(fx.requests[0])).toEqual({ format: "A4", positions: "3,4" });
    expect(fx.requests[0].headers.Accept).toBe("application/json;charset=utf-8");
    expect(r.data.pdf_url).toBe("https://api.myparcel.nl/pdfs/461efc8b5c7e71dbd0c39a25067bda9455b0ca5a");
  });

  it("myparcel_create_labels reports a 402 for prepaid accounts", async () => {
    const fx = mockFetch({ "GET /shipment_labels/2": () => ({ status: 402, body: JSON.stringify({ data: { payment_instructions: [] } }) }) });
    const r = await callJson(await connect(makeClient(fx.impl, { allowWrite: true })), "myparcel_create_labels", { ids: [2] });
    expect(r.isError).toBe(true);
    expect(r.data.error).toMatch(/HTTP 402.*paid in the backoffice/);
  });

  it("myparcel_delete_concept_shipments sends DELETE and accepts 204", async () => {
    const fx = mockFetch({ "DELETE /shipments/1234": () => ({ status: 204 }) });
    const r = await callJson(await connect(makeClient(fx.impl, { allowWrite: true })), "myparcel_delete_concept_shipments", { ids: [1234] });
    expect(r.isError).toBe(false);
    expect(r.data).toEqual({ deleted: [1234], http_status: 204 });
    expect(fx.requests[0].headers.Authorization).toBe(AUTH);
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
    expect(body.result.tools.map((t: { name: string }) => t.name)).toContain("myparcel_check_connection");
    const health = await (await fetch(`${base}/health`)).json();
    expect(JSON.stringify(health)).not.toContain(KEY);
  });
});
