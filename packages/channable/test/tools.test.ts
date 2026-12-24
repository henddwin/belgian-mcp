// Offline tests of the client and every tool, against fixtures from the Channable OpenAPI document.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Server } from "node:http";
import { buildQuery, configFromEnv } from "../src/client.js";
import { createApp, isAuthorized } from "../src/http.js";
import { API_KEY, COMPANY, PROJECT, callJson, connect, makeClient, mockFetch } from "./helpers.js";

const P1 = `/v1/companies/${COMPANY}/projects/${PROJECT}`;
const P2 = `/v2/companies/${COMPANY}/projects/${PROJECT}`;

describe("config", () => {
  it("reads env vars; writes are off unless asked", () => {
    expect(configFromEnv({ CHANNABLE_API_TOKEN: " t ", CHANNABLE_COMPANY_ID: " 12 ", CHANNABLE_PROJECT_ID: "34" })).toMatchObject({
      apiToken: "t",
      companyId: "12",
      projectId: "34",
      allowWrite: false,
    });
    expect(configFromEnv({ CHANNABLE_ALLOW_WRITE: "1" }).allowWrite).toBe(true);
    expect(configFromEnv({ CHANNABLE_ALLOW_WRITE: "0" }).allowWrite).toBe(false);
  });

  it("skips empty query values and repeats array keys", () => {
    expect(buildQuery({ a: 1, b: undefined, c: "" })).toBe("?a=1");
    expect(buildQuery({ status: ["shipped", "partial"] })).toBe("?status=shipped&status=partial");
  });
});

describe("read tools", () => {
  it("channable_check_connection sends the token as a Bearer header, never in the URL", async () => {
    const fx = mockFetch({ [`GET ${P2}/orders`]: "orders-v2" });
    const r = await callJson(await connect(makeClient(fx.impl)), "channable_check_connection");
    expect(r.isError).toBe(false);
    expect(r.data).toMatchObject({ connected: true, company_id: COMPANY, project_id: PROJECT, error_count: 0, writesEnabled: false });
    expect(fx.requests[0].url).toBe(`https://api.channable.com${P2}/orders?limit=1`);
    expect(fx.requests[0].headers.Authorization).toBe(`Bearer ${API_KEY}`);
    expect(fx.requests[0].url).not.toContain(API_KEY);
    expect(r.text).not.toContain(API_KEY);
  });

  it("channable_list_orders sends the documented filters to the v2 endpoint", async () => {
    const fx = mockFetch({ [`GET /v2/companies/${COMPANY}/projects/777/orders`]: "orders-v2" });
    const r = await callJson(await connect(makeClient(fx.impl)), "channable_list_orders", {
      project_id: 777,
      status: ["not_shipped", "partial"],
      start_date: "2026-12-01",
      last_modified_after: "2026-12-20T00:00:00Z",
      limit: 1,
      offset: 0,
    });
    expect(r.isError).toBe(false);
    const q = fx.requests[0].query;
    expect(q.getAll("status")).toEqual(["not_shipped", "partial"]);
    expect(q.get("start_date")).toBe("2026-12-01");
    expect(q.get("last_modified_after")).toBe("2026-12-20T00:00:00Z");
    expect(q.get("limit")).toBe("1");
    expect(r.data.orders[0]).toMatchObject({ id: 8355, channel_name: "ebay", status_shipped: "not_shipped" });
    expect(r.data.returned).toBe(1);
    expect(r.data.next_offset).toBe(1);
  });

  it("channable_list_orders reports no next page when the page is not full", async () => {
    const fx = mockFetch({ [`GET ${P2}/orders`]: "orders-v2" });
    const r = await callJson(await connect(makeClient(fx.impl)), "channable_list_orders", {});
    expect([...fx.requests[0].query.keys()]).toEqual([]);
    expect(r.data.next_offset).toBeNull();
  });

  it("channable_get_order returns the order and its events", async () => {
    const fx = mockFetch({ [`GET ${P2}/orders/8355`]: "order-v2" });
    const r = await callJson(await connect(makeClient(fx.impl)), "channable_get_order", { order_id: 8355 });
    expect(r.isError).toBe(false);
    expect(r.data.order).toMatchObject({ channel_name: "ebay" });
    expect(r.data.events[0]).toMatchObject({ message: "Order sent to Lightspeed" });
  });

  it("channable_list_returns sends status and dates and returns the connections", async () => {
    const fx = mockFetch({ [`GET ${P1}/returns`]: "returns" });
    const r = await callJson(await connect(makeClient(fx.impl)), "channable_list_returns", { status: "new", end_date: "2026-12-24" });
    expect(Object.fromEntries(fx.requests[0].query)).toEqual({ status: "new", end_date: "2026-12-24" });
    expect(r.data.returns[0]).toMatchObject({ channel_name: "bol", status: "new" });
    expect(r.data.channels[0]).toMatchObject({ id: 1 });
  });

  it("channable_get_return reads one return", async () => {
    const fx = mockFetch({ [`GET ${P1}/returns/42`]: "return" });
    const r = await callJson(await connect(makeClient(fx.impl)), "channable_get_return", { return_id: 42 });
    expect(r.isError).toBe(false);
    expect(r.data.return).toMatchObject({ channel_name: "bol" });
  });

  it("channable_list_stock_updates reads the offers endpoint", async () => {
    const fx = mockFetch({ [`GET ${P1}/offers`]: "offers" });
    const r = await callJson(await connect(makeClient(fx.impl)), "channable_list_stock_updates", { search: "123" });
    expect(fx.requests[0].query.get("search")).toBe("123");
    expect(r.data.stock_updates[0]).toMatchObject({ gtin: "1234567890123", stock: 0 });
  });

  it("channable_get_order_statistics passes the period", async () => {
    const fx = mockFetch({ [`GET ${P1}/statistics/orders`]: "statistics" });
    const r = await callJson(await connect(makeClient(fx.impl)), "channable_get_order_statistics", {
      start_date: "2026-12-01",
      end_date: "2026-12-24",
    });
    expect(Object.fromEntries(fx.requests[0].query)).toEqual({ start_date: "2026-12-01", end_date: "2026-12-24" });
    expect(r.data.total).toMatchObject({ revenue: "120.00", currency: "EUR" });
  });

  it("channable_list_transporters lists all codes, or one channel's transporters", async () => {
    const fx = mockFetch({ "GET /v1/transporters/all": "transporters-all", "GET /v1/transporters/channel/bol": "transporters-channel" });
    const mcp = await connect(makeClient(fx.impl));
    const all = await callJson(mcp, "channable_list_transporters");
    expect(all.data.transporters.map((t: any) => t.transporter_code)).toContain("POSTNL");
    const bol = await callJson(mcp, "channable_list_transporters", { channel: "bol" });
    expect(bol.data.transporters).toContainEqual({ country: "BE", label: "DPD Pakketshop België" });
    expect(fx.calls()).toEqual(["GET /v1/transporters/all", "GET /v1/transporters/channel/bol"]);
  });

  it("passes the vendor's error through, with a hint, instead of an empty answer", async () => {
    const fx = mockFetch({ [`GET ${P2}/orders`]: () => ({ status: 401, fixture: "error-unauthorized" }) });
    const r = await callJson(await connect(makeClient(fx.impl)), "channable_list_orders");
    expect(r.isError).toBe(true);
    expect(r.data.error).toMatch(/HTTP 401 for GET \/v2\/companies\/1234\/projects\/53967\/orders: Invalid or revoked API token\..*Company settings > Channable API/);
  });

  it("flattens a 422 validation error and explains a 429", async () => {
    const fx = mockFetch({
      [`GET ${P1}/returns`]: () => ({ status: 422, fixture: "error-validation" }),
      [`GET ${P1}/offers`]: () => ({ status: 429, body: "" }),
    });
    const mcp = await connect(makeClient(fx.impl));
    const v = await callJson(mcp, "channable_list_returns");
    expect(v.data.error).toMatch(/HTTP 422 .*query\.limit: Input should be less than or equal to 100/);
    const t = await callJson(mcp, "channable_list_stock_updates");
    expect(t.data.error).toMatch(/HTTP 429 .*4 requests per second/);
  });

  it("says clearly what is missing, without calling the API", async () => {
    const fx = mockFetch({});
    const noToken = await callJson(await connect(makeClient(fx.impl, { apiToken: "" })), "channable_check_connection");
    expect(noToken.data.error).toMatch(/CHANNABLE_API_TOKEN is not set/);
    const noProject = await callJson(await connect(makeClient(fx.impl, { projectId: "" })), "channable_list_orders");
    expect(noProject.data.error).toMatch(/pass project_id or set CHANNABLE_PROJECT_ID/);
    expect(fx.requests).toHaveLength(0);
  });
});

describe("write tools", () => {
  it("the client refuses anything but GET without CHANNABLE_ALLOW_WRITE", async () => {
    const fx = mockFetch({});
    await expect(makeClient(fx.impl).request("POST", `${P1}/stock_updates`, { json: [] })).rejects.toThrow(/CHANNABLE_ALLOW_WRITE/);
    expect(fx.requests).toHaveLength(0);
  });

  it("channable_ship_order posts the documented shipment body", async () => {
    const fx = mockFetch({ [`POST ${P1}/orders/8355/shipment`]: "shipment" });
    const r = await callJson(await connect(makeClient(fx.impl, { allowWrite: true })), "channable_ship_order", {
      order_id: 8355,
      transporter: "POSTNL",
      tracking_code: "3S1234567890",
      order_item_ids: [1, 2],
    });
    expect(r.isError).toBe(false);
    expect(fx.requests[0].headers["Content-Type"]).toBe("application/json");
    expect(JSON.parse(fx.requests[0].body)).toEqual({ tracking_code: "3S1234567890", transporter: "POSTNL", order_item_ids: [1, 2] });
    expect(r.data.result).toMatchObject({ status: "success", channable_order_id: 8355 });
  });

  it("channable_cancel_order posts an empty body for a full cancel and item ids for a partial one", async () => {
    const fx = mockFetch({ [`POST ${P1}/orders/8355/cancel`]: "cancel" });
    const mcp = await connect(makeClient(fx.impl, { allowWrite: true }));
    await callJson(mcp, "channable_cancel_order", { order_id: 8355 });
    await callJson(mcp, "channable_cancel_order", { order_id: 8355, order_item_ids: [2] });
    expect(JSON.parse(fx.requests[0].body)).toEqual({});
    expect(JSON.parse(fx.requests[1].body)).toEqual({ order_item_ids: [2] });
  });

  it("channable_update_stock posts the item array and refuses more than 50 items", async () => {
    const fx = mockFetch({ [`POST ${P1}/stock_updates`]: "stock-update" });
    const mcp = await connect(makeClient(fx.impl, { allowWrite: true }));
    const r = await callJson(mcp, "channable_update_stock", { items: [{ id: "123", stock: 1, gtin: "123-456", title: "Some offer" }] });
    expect(r.isError).toBe(false);
    expect(JSON.parse(fx.requests[0].body)).toEqual([{ id: "123", stock: 1, gtin: "123-456", title: "Some offer" }]);
    const many = Array.from({ length: 51 }, (_, i) => ({ id: String(i), stock: 1 }));
    const tooMany = await callJson(mcp, "channable_update_stock", { items: many });
    expect(tooMany.isError).toBe(true);
    expect(fx.requests).toHaveLength(1);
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
    expect(body.result.tools.map((t: { name: string }) => t.name)).toContain("channable_check_connection");
    const health = await (await fetch(`${base}/health`)).json();
    expect(JSON.stringify(health)).not.toContain(KEY);
  });
});
