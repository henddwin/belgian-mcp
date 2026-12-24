// Offline tests of the client and every tool, against the documented samples in test/fixtures.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Server } from "node:http";
import { SESSION_TTL_MS, buildQuery, configFromEnv } from "../src/client.js";
import { createApp, isAuthorized } from "../src/http.js";
import { ACCESS_TOKEN, SECRET, SESSION_TOKEN, callJson, connect, makeClient, mockFetch, type Routes } from "./helpers.js";

const LOGIN = { "POST /access/get_token": "token" } as const;
const routes = (r: Routes): Routes => ({ ...LOGIN, ...r });
const noSecrets = (text: string) => {
  expect(text).not.toContain(ACCESS_TOKEN);
  expect(text).not.toContain(SECRET);
  expect(text).not.toContain(SESSION_TOKEN);
};

describe("config", () => {
  it("reads env vars; writes are off unless asked; the host is fixed", () => {
    expect(configFromEnv({ LENGOW_ACCESS_TOKEN: " a ", LENGOW_SECRET: " s " })).toMatchObject({
      accessToken: "a",
      secret: "s",
      apiUrl: "https://api.lengow.io",
      allowWrite: false,
    });
    expect(configFromEnv({ LENGOW_ALLOW_WRITE: "1" }).allowWrite).toBe(true);
    expect(configFromEnv({ LENGOW_ALLOW_WRITE: "0" }).allowWrite).toBe(false);
    expect(configFromEnv({ LENGOW_API_URL: "https://evil.test" } as any).apiUrl).toBe("https://api.lengow.io");
  });

  it("skips empty query values", () => {
    expect(buildQuery({ a: 1, b: undefined, c: "" })).toBe("?a=1");
  });
});

describe("session", () => {
  it("logs in with form fields, then sends the bare session token; keys never in a URL or a result", async () => {
    const fx = mockFetch(routes({ "GET /me": "me" }));
    const r = await callJson(await connect(makeClient(fx.impl)), "lengow_get_session");
    expect(r.isError).toBe(false);
    expect(r.data).toMatchObject({ connected: true, account_id: 1, expire_at: "2023-10-23T13:45:23Z", writesEnabled: false });
    const [login, me] = fx.requests;
    expect(login.method).toBe("POST");
    expect(login.url).toBe("https://api.lengow.io/access/get_token");
    expect(login.headers["Content-Type"]).toBe("application/x-www-form-urlencoded");
    expect(Object.fromEntries(new URLSearchParams(login.body))).toEqual({ access_token: ACCESS_TOKEN, secret: SECRET });
    expect(login.headers.Authorization).toBeUndefined();
    expect(me.headers.Authorization).toBe(SESSION_TOKEN);
    for (const q of fx.requests) {
      expect(q.url).not.toContain(ACCESS_TOKEN);
      expect(q.url).not.toContain(SECRET);
      expect(q.url).not.toContain(SESSION_TOKEN);
    }
    noSecrets(r.text);
  });

  it("reuses the session token and logs in again after 55 minutes", async () => {
    let t = 0;
    const fx = mockFetch(routes({ "GET /me": "me" }));
    const mcp = await connect(makeClient(fx.impl, { now: () => t }));
    await callJson(mcp, "lengow_get_session");
    t = SESSION_TTL_MS - 1;
    await callJson(mcp, "lengow_get_session");
    t = SESSION_TTL_MS + 1;
    await callJson(mcp, "lengow_get_session");
    expect(fx.calls()).toEqual(["POST /access/get_token", "GET /me", "GET /me", "POST /access/get_token", "GET /me"]);
  });

  it("logs in once more when Lengow says a cached token expired, and only once", async () => {
    const fx = mockFetch(
      routes({ "GET /me": (_req, n) => (n === 2 ? { status: 403, fixture: "error-expired" } : { fixture: "me" }) }),
    );
    const mcp = await connect(makeClient(fx.impl));
    await callJson(mcp, "lengow_get_session");
    const r = await callJson(mcp, "lengow_get_session");
    expect(r.isError).toBe(false);
    expect(fx.calls()).toEqual(["POST /access/get_token", "GET /me", "GET /me", "POST /access/get_token", "GET /me"]);
  });

  it("passes the login error through with a hint", async () => {
    const fx = mockFetch({ "POST /access/get_token": () => ({ status: 400, fixture: "error-login" }) });
    const r = await callJson(await connect(makeClient(fx.impl)), "lengow_get_session");
    expect(r.isError).toBe(true);
    expect(r.data.error).toMatch(/HTTP 400 for POST \/access\/get_token: Authentication error - Secret is not accepted\..*LENGOW_SECRET/);
    noSecrets(r.text);
  });

  it("says clearly when the keys are not set, without calling the API", async () => {
    const fx = mockFetch({});
    const r = await callJson(await connect(makeClient(fx.impl, { secret: "" })), "lengow_get_session");
    expect(r.isError).toBe(true);
    expect(r.data.error).toMatch(/LENGOW_ACCESS_TOKEN or LENGOW_SECRET is not set/);
    expect(fx.requests).toHaveLength(0);
  });
});

describe("read tools", () => {
  it("lengow_get_rate_limits returns the quotas", async () => {
    const fx = mockFetch(routes({ "GET /rate-limits": "rate-limits" }));
    const r = await callJson(await connect(makeClient(fx.impl)), "lengow_get_rate_limits");
    expect(r.data.quotas[0]).toMatchObject({ name: "catalogue write requests", max_requests: 250 });
    expect(r.data.routes[0]).toMatchObject({ url_base: "/orders", boundary: 500 });
  });

  it("lengow_list_orders sends the documented filters with the account id and returns compact rows", async () => {
    const fx = mockFetch(routes({ "GET /v3.0/orders/": "orders" }));
    const r = await callJson(await connect(makeClient(fx.impl)), "lengow_list_orders", {
      lengow_status: ["waiting_shipment", "waiting_acceptance"],
      marketplace: "laredoute",
      order_date_from: "2020-11-01T00:00:00Z",
      updated_to: "2020-12-01",
      page: 1,
    });
    expect(r.isError).toBe(false);
    expect(Object.fromEntries(fx.requests[1].query)).toEqual({
      account_id: "1",
      lengow_status: "waiting_shipment,waiting_acceptance",
      marketplace: "laredoute",
      marketplace_order_date_from: "2020-11-01T00:00:00Z",
      updated_to: "2020-12-01",
      page: "1",
      page_size: "50",
    });
    expect(r.data).toMatchObject({ account_id: 1, count: 1, returned: 1, next_page: null });
    expect(r.data.orders[0]).toMatchObject({
      marketplace: "laredoute",
      marketplace_order_id: "2020.111.123456789",
      lengow_status: "waiting_shipment",
      total_order: 74.8,
      currency: "EUR",
      delivery_country: "FR",
    });
    expect(r.data.orders[0].lines[0]).toMatchObject({ marketplace_order_line_id: "2020.111.123456789-1", merchant_product_id: "111111", quantity: 1 });
    // No names, addresses or phone numbers in the compact rows.
    expect(r.text).not.toContain("DUPONT");
    expect(r.text).not.toContain("0670000");
  });

  it("lengow_list_orders reads the reference sample, whose results is an array of arrays, and pages on", async () => {
    const fx = mockFetch(routes({ "GET /v3.0/orders/": "orders-reference" }));
    const r = await callJson(await connect(makeClient(fx.impl)), "lengow_list_orders", { page: 3, page_size: 100 });
    expect(fx.requests[1].query.get("page_size")).toBe("100");
    expect(r.data.returned).toBe(1);
    expect(r.data.orders[0]).toMatchObject({ marketplace: "amazon_fr", marketplace_order_id: "D3M0-010001" });
    expect(r.data.next_page).toBe(4);
  });

  it("lengow_list_orders refuses a status Lengow does not document", async () => {
    const fx = mockFetch(routes({}));
    const r: any = await (await connect(makeClient(fx.impl))).callTool({ name: "lengow_list_orders", arguments: { lengow_status: ["paid"] } });
    expect(r.isError).toBe(true);
    expect(fx.requests).toHaveLength(0);
  });

  it("lengow_get_order returns the full order, and an error when there is none", async () => {
    const fx = mockFetch(routes({ "GET /v3.0/orders/": "orders" }));
    const mcp = await connect(makeClient(fx.impl));
    const r = await callJson(mcp, "lengow_get_order", { marketplace_order_id: "2020.111.123456789", marketplace: "laredoute" });
    expect(Object.fromEntries(fx.requests[1].query)).toEqual({ account_id: "1", marketplace_order_id: "2020.111.123456789", marketplace: "laredoute" });
    expect(r.data.orders[0].packages[0].delivery.trackings[0].method).toBe("Home / Regular");

    const empty = mockFetch(routes({ "GET /v3.0/orders/": () => ({ body: JSON.stringify({ count: 0, next: null, previous: null, results: [] }) }) }));
    const e = await callJson(await connect(makeClient(empty.impl)), "lengow_get_order", { marketplace_order_id: "nope" });
    expect(e.isError).toBe(true);
    expect(e.data.error).toMatch(/no order nope/);
  });

  it("lengow_list_order_actions sends the filters and returns processed and errors", async () => {
    const fx = mockFetch(routes({ "GET /v3.0/orders/actions/": "actions" }));
    const r = await callJson(await connect(makeClient(fx.impl)), "lengow_list_order_actions", {
      marketplace_order_id: "12-05319-12345",
      processed: false,
      action_type: "ship",
    });
    expect(Object.fromEntries(fx.requests[1].query)).toEqual({
      account_id: "1",
      marketplace_order_id: "12-05319-12345",
      action_type: "ship",
      processed: "false",
      page: "1",
      page_size: "50",
    });
    expect(r.data.count).toBe(2);
    expect(r.data.actions[1]).toMatchObject({ processed: false, errors: "Tracking needs number AND carrier for ship order action" });
  });

  it("lengow_list_marketplaces gives short rows, a feed filter, and full rules for one code", async () => {
    const fx = mockFetch(routes({ "GET /v3.1/marketplaces/": "marketplaces" }));
    const mcp = await connect(makeClient(fx.impl));
    const list = await callJson(mcp, "lengow_list_marketplaces", { only_with_feeds: true });
    expect(fx.requests[1].query.get("account_id")).toBe("1");
    expect(list.data.marketplaces[0]).toMatchObject({ code: "leroymerlin", name: "Leroy Merlin", feed_ids: [1234, 1235] });
    expect(list.data.marketplaces[0].actions).toEqual(expect.arrayContaining(["accept", "ship", "refuse"]));
    const one = await callJson(mcp, "lengow_list_marketplaces", { marketplace: "leroymerlin" });
    expect(fx.requests.at(-1)!.query.get("marketplace")).toBe("leroymerlin");
    expect(one.data.marketplace.orders.actions.ship.args).toEqual(["tracking_number"]);
    const missing = await callJson(mcp, "lengow_list_marketplaces", { marketplace: "nope" });
    expect(missing.isError).toBe(true);
  });

  it("catalogue tools call the v1.0 paths with account_id and return the samples", async () => {
    const fx = mockFetch(
      routes({
        "GET /v1.0/catalogues": "catalogues",
        "GET /v1.0/catalogues/123": "catalogue",
        "GET /v1.0/catalogues/123/products": "products",
        "GET /v1.0/catalogues/123/products/ABC%2F123": "product",
      }),
    );
    const mcp = await connect(makeClient(fx.impl));
    const list = await callJson(mcp, "lengow_list_catalogues", { limit: 20 });
    expect(Object.fromEntries(fx.requests[1].query)).toEqual({ account_id: "1", limit: "20" });
    expect(list.data).toMatchObject({ total: 3, page: 1, next_page: 2 });
    expect(list.data.catalogues[0]).toMatchObject({ catalogue_id: 123, role: "main_source", product_id_key: "sku" });

    const one = await callJson(mcp, "lengow_get_catalogue", { catalogue_id: 123 });
    expect(one.data.catalogue).toMatchObject({ products_count: 2500, source: "Akeneo" });

    const products = await callJson(mcp, "lengow_list_catalogue_products", { catalogue_id: 123, page: 1 });
    expect(products.data).toMatchObject({ total: 2, returned: 2, next_page: null });
    expect(products.data.products[0]).toMatchObject({ product_id_value: "ABC123", attributes: { price: 19.99 } });

    const product = await callJson(mcp, "lengow_get_catalogue_product", { catalogue_id: 123, product_id_value: "ABC/123" });
    expect(fx.requests.at(-1)!.url).toContain("/v1.0/catalogues/123/products/ABC%2F123?account_id=1");
    expect(product.data.product).toMatchObject({ SKU: "ABC123", in_stock: true });
  });

  it("passes the documented error bodies through: detail object, 429 with Retry-After", async () => {
    const fx = mockFetch(
      routes({
        "GET /v1.0/catalogues/9": () => ({ status: 404, fixture: "error-catalogue-not-found" }),
        "GET /v3.0/orders/": () => ({ status: 429, fixture: "error-rate-limited", headers: { "Retry-After": "7" } }),
      }),
    );
    const mcp = await connect(makeClient(fx.impl));
    const nf = await callJson(mcp, "lengow_get_catalogue", { catalogue_id: 9 });
    expect(nf.isError).toBe(true);
    expect(nf.data.error).toMatch(/HTTP 404 for GET \/v1\.0\/catalogues\/9: catalogue\.not_found: Catalogue 123 not found in account 890/);
    const rl = await callJson(mcp, "lengow_list_orders", {});
    expect(rl.data.error).toMatch(/HTTP 429 .*Request limitation : 120 reached on \/v3\.0\/orders.*retry after 7 seconds/);
  });
});

describe("write tools", () => {
  it("the client refuses anything but GET without LENGOW_ALLOW_WRITE", async () => {
    const fx = mockFetch(routes({}));
    await expect(makeClient(fx.impl).request("POST", "/v3.0/orders/actions/", { json: {} })).rejects.toThrow(/LENGOW_ALLOW_WRITE/);
    expect(fx.requests).toHaveLength(0);
  });

  it("the client refuses undocumented paths", async () => {
    const fx = mockFetch(routes({}));
    await expect(makeClient(fx.impl).request("GET", "/v2/whatever")).rejects.toThrow(/unexpected Lengow path/);
  });

  it("lengow_send_order_action posts the documented JSON body when writes are on", async () => {
    const fx = mockFetch(routes({ "POST /v3.0/orders/actions/": () => ({ status: 201, fixture: "action-created" }) }));
    const r = await callJson(await connect(makeClient(fx.impl, { allowWrite: true })), "lengow_send_order_action", {
      marketplace: "boulanger",
      marketplace_order_id: "1234-ABC",
      action_type: "ship",
      carrier: "ups",
      tracking_number: "123456",
      extra: { weight: "1.2", weight_unit: "kilograms" },
    });
    expect(r.isError).toBe(false);
    const req = fx.requests[1];
    expect(req.headers["Content-Type"]).toBe("application/json");
    expect(req.headers.Authorization).toBe(SESSION_TOKEN);
    expect(JSON.parse(req.body)).toEqual({
      account_id: 1,
      marketplace: "boulanger",
      marketplace_order_id: "1234-ABC",
      action_type: "ship",
      carrier: "ups",
      tracking_number: "123456",
      weight: "1.2",
      weight_unit: "kilograms",
    });
    expect(r.data.action).toMatchObject({ id: 117874286, queued: true, processed: false });
  });

  it("lengow_send_order_action passes field errors through and never sends refunds", async () => {
    const fx = mockFetch(routes({ "POST /v3.0/orders/actions/": () => ({ status: 400, fixture: "error-action-missing-parameter" }) }));
    const mcp = await connect(makeClient(fx.impl, { allowWrite: true }));
    const r = await callJson(mcp, "lengow_send_order_action", { marketplace: "bol", marketplace_order_id: "1", action_type: "ship" });
    expect(r.isError).toBe(true);
    expect(r.data.error).toMatch(/HTTP 400 for POST \/v3\.0\/orders\/actions\/: tracking_number: tracking_number is required\./);

    const refund: any = await mcp.callTool({
      name: "lengow_send_order_action",
      arguments: { marketplace: "bol", marketplace_order_id: "1", action_type: "refund" },
    });
    expect(refund.isError).toBe(true);
    const sneaky = await callJson(mcp, "lengow_send_order_action", {
      marketplace: "bol",
      marketplace_order_id: "1",
      action_type: "cancel",
      extra: { refund_price: "10" },
    });
    expect(sneaky.isError).toBe(true);
    expect(fx.calls().filter((c) => c.startsWith("POST /v3.0"))).toHaveLength(1);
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
    expect(body.result.tools.map((t: { name: string }) => t.name)).toContain("lengow_get_session");
    const health = await (await fetch(`${base}/health`)).json();
    expect(JSON.stringify(health)).not.toContain(KEY);
  });
});
