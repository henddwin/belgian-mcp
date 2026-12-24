import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { buildQuery, sign, timestamp } from "../src/client.js";
import { ACCESS_KEY, ACCOUNT, API_BASE, SECRET_KEY, callJson, connect, fixture, makeClient, mockFetch } from "./helpers.js";

const TS = "2026-12-24T10:00:00";

function expectNoSecrets(text: string) {
  expect(text).not.toContain(SECRET_KEY);
}

async function setup(routes: Parameters<typeof mockFetch>[0], extra: Parameters<typeof makeClient>[1] = {}) {
  const f = mockFetch(routes);
  const mcp = await connect(makeClient(f.impl, extra));
  return { f, mcp };
}

describe("signing and the request basics", () => {
  it("signs with HMAC-SHA256 over accesskey + account + timestamp, as documented", () => {
    expect(timestamp(new Date("2014-09-23T17:23:00.123Z"))).toBe("2014-09-23T17:23:00");
    const expected = createHmac("sha256", "secret").update("keyaccount2014-09-23T17:23:00").digest("hex");
    expect(sign("key", "secret", "account", "2014-09-23T17:23:00")).toBe(expected);
    expect(expected).toMatch(/^[0-9a-f]{64}$/);
  });

  it("sends the documented Authorization header, never the secret key, on the account path", async () => {
    const { f, mcp } = await setup({ "GET /api/1/demo/tools/account": "account" });
    const r = await callJson(mcp, "ticketmatic_get_account");
    expect(r.isError).toBe(false);
    const req = f.requests[0];
    expect(req.url).toBe(`${API_BASE}/tools/account`);
    expect(req.headers.Authorization).toBe(
      `TM-HMAC-SHA256 key=${ACCESS_KEY} ts=${TS} sign=${sign(ACCESS_KEY, SECRET_KEY, ACCOUNT, TS)}`,
    );
    expect(req.url).not.toContain(ACCESS_KEY);
    expect(JSON.stringify(req.headers)).not.toContain(SECRET_KEY);
    expect(req.headers["Accept-Language"]).toBeUndefined();
    expect(r.data.account.shortname).toBe("rch");
    expectNoSecrets(r.text);
  });

  it("sends Accept-Language when a language is configured", async () => {
    const { f, mcp } = await setup({ "GET /api/1/demo/tools/account": "account" }, { language: "nl" });
    await callJson(mcp, "ticketmatic_get_account");
    expect(f.requests[0].headers["Accept-Language"]).toBe("nl");
  });

  it("encodes object parameters as JSON, like the official Go client, and leaves out empty ones", () => {
    const q = buildQuery({ simplefilter: { status: [19002] }, context: {}, limit: 5, searchterm: "" });
    expect(new URLSearchParams(q.slice(1)).get("simplefilter")).toBe('{"status":[19002]}');
    expect(q).not.toContain("context");
    expect(q).not.toContain("searchterm");
  });

  it("refuses writes before the network unless TICKETMATIC_ALLOW_WRITE is set", async () => {
    const f = mockFetch();
    const client = makeClient(f.impl);
    await expect(client.request("POST", "/contacts/1/remarks", { json: {} })).rejects.toThrow(/TICKETMATIC_ALLOW_WRITE/);
    await expect(client.request("DELETE", "/orders/1")).rejects.toThrow(/TICKETMATIC_ALLOW_WRITE/);
    expect(f.requests).toHaveLength(0);
  });

  it("refuses odd paths", async () => {
    const client = makeClient(mockFetch().impl);
    await expect(client.request("GET", "/events?x=1")).rejects.toThrow(/unexpected Ticketmatic path/);
    await expect(client.request("GET", "events")).rejects.toThrow(/unexpected Ticketmatic path/);
  });

  it("says which variables are missing without calling out", async () => {
    const f = mockFetch();
    const mcp = await connect(makeClient(f.impl, { secretKey: "" }));
    const r = await callJson(mcp, "ticketmatic_get_account");
    expect(r.isError).toBe(true);
    expect(r.data.error).toMatch(/TICKETMATIC_SECRET_KEY not set/);
    expect(r.data.error).toMatch(/support@ticketmatic.com/);
    expect(f.requests).toHaveLength(0);
  });
});

describe("errors", () => {
  it("passes a 401 through with the vendor's message and a clock hint", async () => {
    const { mcp } = await setup({ "GET /api/1/demo/tools/account": () => ({ status: 401, fixture: "error-unauthorized" }) });
    const r = await callJson(mcp, "ticketmatic_get_account");
    expect(r.isError).toBe(true);
    expect(r.data.error).toMatch(/HTTP 401 for GET \/tools\/account: Unauthorized/);
    expect(r.data.error).toMatch(/clock/);
    expectNoSecrets(r.text);
  });

  it("reports 429 with the Retry-After wait", async () => {
    const { mcp } = await setup({
      "GET /api/1/demo/events": () => ({ status: 429, body: "", headers: { "Retry-After": "12" } }),
    });
    const r = await callJson(mcp, "ticketmatic_list_events");
    expect(r.isError).toBe(true);
    expect(r.data.error).toMatch(/HTTP 429/);
    expect(r.data.error).toMatch(/retry after 12 seconds/);
  });

  it("reports 403 as a permission problem", async () => {
    const { mcp } = await setup({ "GET /api/1/demo/orders/5": () => ({ status: 403, body: JSON.stringify({ code: 403, message: "Forbidden" }) }) });
    const r = await callJson(mcp, "ticketmatic_get_order", { id: 5 });
    expect(r.isError).toBe(true);
    expect(r.data.error).toMatch(/not allowed/);
  });

  it("refuses a 200 body that is not JSON", async () => {
    const { mcp } = await setup({ "GET /api/1/demo/orders/5": () => ({ body: "<html>" }) });
    const r = await callJson(mcp, "ticketmatic_get_order", { id: 5 });
    expect(r.isError).toBe(true);
    expect(r.data.error).toMatch(/not JSON/);
  });
});

describe("events", () => {
  it("lists events with the documented query parameters and a short view", async () => {
    const { f, mcp } = await setup({ "GET /api/1/demo/events": "events" });
    const r = await callJson(mcp, "ticketmatic_list_events", {
      searchterm: "Live",
      status: ["active", "closed"],
      productionid: 4,
      saleschannelid: 3,
      lastupdatesince: "2026-12-01",
      orderby: "startts",
      limit: 10,
      offset: 0,
    });
    expect(r.isError).toBe(false);
    const q = f.requests[0].query;
    expect(q.get("searchterm")).toBe("Live");
    expect(JSON.parse(q.get("simplefilter")!)).toEqual({ status: [19002, 19003], productionid: 4 });
    expect(JSON.parse(q.get("context")!)).toEqual({ saleschannelid: 3 });
    expect(q.get("lastupdatesince")).toBe("2026-12-01 00:00:00");
    expect(q.get("orderby")).toBe("startts");
    expect(q.get("limit")).toBe("10");
    expect(q.get("offset")).toBe("0");
    const ev = r.data.events[0];
    expect(ev).toMatchObject({ id: 1269434, name: "Bonobo Live", locationname: "Concert hall", status: "draft" });
    expect(ev.availability).toMatchObject({ total: 840, free: 815, locked_hard: 10, locked_soft: 15 });
    expect(ev.prices).toBeUndefined();
    expect(r.data.total).toBe(1);
    expect(r.data.next_offset).toBeNull();
  });

  it("returns full objects on request and a default limit of 50", async () => {
    const { f, mcp } = await setup({ "GET /api/1/demo/events": "events" });
    const r = await callJson(mcp, "ticketmatic_list_events", { full: true });
    expect(f.requests[0].query.get("limit")).toBe("50");
    expect(f.requests[0].query.has("simplefilter")).toBe(false);
    expect(r.data.events[0].contingents).toBeDefined();
  });

  it("gives a next_offset when more results exist", async () => {
    const body = JSON.parse(fixture("events"));
    body.nbrofresults = 3;
    const { mcp } = await setup({ "GET /api/1/demo/events": () => ({ body: JSON.stringify(body) }) });
    const r = await callJson(mcp, "ticketmatic_list_events", { offset: 1 });
    expect(r.data.next_offset).toBe(2);
  });

  it("gets one event with prices", async () => {
    const { f, mcp } = await setup({ "GET /api/1/demo/events/1269434": "event" });
    const r = await callJson(mcp, "ticketmatic_get_event", { id: 1269434 });
    expect(f.calls()).toEqual(["GET /api/1/demo/events/1269434"]);
    expect(r.data.event.prices.contingents[0].pricetypes[0].saleschannels[0].price).toBe(30.5);
    expect(r.data.summary.availability.free).toBe(815);
  });

  it("reads the ticket stream line by line and caps it", async () => {
    const { f, mcp } = await setup({ "GET /api/1/demo/events/7/tickets": () => ({ body: fixture("tickets.ndjson") }) });
    const r = await callJson(mcp, "ticketmatic_list_event_tickets", { id: 7, tickettypeid: 123, max_tickets: 1 });
    expect(JSON.parse(f.requests[0].query.get("simplefilter")!)).toEqual({ tickettypeid: 123 });
    expect(r.data.returned).toBe(1);
    expect(r.data.total_in_stream).toBe(2);
    expect(r.data.truncated).toBe(true);
    expect(r.data.entered_now).toBe(1);
    expect(r.data.tickets[0]).toMatchObject({ id: 128942, orderid: 6421522, barcode: "418981919819" });
  });

  it("fails on a broken stream line instead of skipping it", async () => {
    const { mcp } = await setup({ "GET /api/1/demo/events/7/tickets": () => ({ body: '{"id":1}\nnot json\n' }) });
    const r = await callJson(mcp, "ticketmatic_list_event_tickets", { id: 7 });
    expect(r.isError).toBe(true);
    expect(r.data.error).toMatch(/line 2/);
  });
});

describe("orders", () => {
  it("lists orders with the documented simplefilter and labels the statuses", async () => {
    const { f, mcp } = await setup({ "GET /api/1/demo/orders": "orders" });
    const r = await callJson(mcp, "ticketmatic_list_orders", {
      status: "confirmed",
      customerid: 1256,
      saleschannelid: 1,
      createdsince: "2026-01-01 08:00:00",
      includearchived: false,
      orderby: "createdts",
      orderby_asc: true,
      output: "default",
      filter: "select id from tm.order where totalamount > 100",
    });
    const q = f.requests[0].query;
    expect(JSON.parse(q.get("simplefilter")!)).toEqual({
      status: 21002,
      customerid: 1256,
      saleschannelid: 1,
      createdsince: "2026-01-01 08:00:00",
    });
    expect(q.get("includearchived")).toBe("false");
    expect(q.get("orderby_asc")).toBe("true");
    expect(q.get("filter")).toBe("select id from tm.order where totalamount > 100");
    expect(r.data.orders[0]).toMatchObject({ orderid: 1269434, deliverystatus_label: "delivered", paymentstatus_label: "incomplete" });
  });

  it("gets one order and its logs", async () => {
    const { f, mcp } = await setup({ "GET /api/1/demo/orders/1269434": "order", "GET /api/1/demo/orders/1269434/logs": "logs" });
    const o = await callJson(mcp, "ticketmatic_get_order", { id: 1269434 });
    expect(o.data.order.totalamount).toBe(25.5);
    expect(o.data.order.payments[0].amount).toBe(50);
    const l = await callJson(mcp, "ticketmatic_get_order_logs", { id: 1269434 });
    expect(l.data.logs[0].username).toBe("john@ticketmatic.com");
    expect(f.calls()).toEqual(["GET /api/1/demo/orders/1269434", "GET /api/1/demo/orders/1269434/logs"]);
  });

  it("refuses a logs body that is not a list", async () => {
    const { mcp } = await setup({ "GET /api/1/demo/orders/1/logs": () => ({ body: "{}" }) });
    const r = await callJson(mcp, "ticketmatic_get_order_logs", { id: 1 });
    expect(r.isError).toBe(true);
  });
});

describe("contacts and settings", () => {
  it("lists contacts", async () => {
    const { f, mcp } = await setup({ "GET /api/1/demo/contacts": "contacts" });
    const r = await callJson(mcp, "ticketmatic_list_contacts", { searchterm: "John", orderby: "name" });
    expect(f.requests[0].query.get("searchterm")).toBe("John");
    expect(f.requests[0].query.get("orderby")).toBe("name");
    expect(r.data.contacts[0]).toMatchObject({ id: 9364924, lastname: "Doe", vatnumber: "BE123456789" });
    expect(r.data.total).toBeNull();
  });

  it("gets a contact by id, or by e-mail with id 0 as documented", async () => {
    const { f, mcp } = await setup({ "GET /api/1/demo/contacts/9364924": "contact", "GET /api/1/demo/contacts/0": "contact" });
    await callJson(mcp, "ticketmatic_get_contact", { id: 9364924 });
    const r = await callJson(mcp, "ticketmatic_get_contact", { email: "developers@ticketmatic.com" });
    expect(f.requests[1].path).toBe("/api/1/demo/contacts/0");
    expect(f.requests[1].query.get("email")).toBe("developers@ticketmatic.com");
    expect(r.data.contact.email).toBe("developers@ticketmatic.com");
    const none = await callJson(mcp, "ticketmatic_get_contact", {});
    expect(none.isError).toBe(true);
  });

  it("lists sales channels", async () => {
    const { f, mcp } = await setup({ "GET /api/1/demo/settings/ticketsales/saleschannels": "saleschannels" });
    const r = await callJson(mcp, "ticketmatic_list_sales_channels", { includearchived: true });
    expect(f.requests[0].query.get("includearchived")).toBe("true");
    expect(r.data.saleschannels[0].name).toBe("Website");
  });

  it("gets ticket statistics with totals", async () => {
    const { f, mcp } = await setup({ "GET /api/1/demo/tools/ticketsprocessedstatistics": "statistics" });
    const r = await callJson(mcp, "ticketmatic_get_ticket_statistics", { startts: "2015-01-01", endts: "2015-03-01", groupby: "month" });
    const q = f.requests[0].query;
    expect([q.get("startts"), q.get("endts"), q.get("groupby")]).toEqual(["2015-01-01", "2015-03-01", "month"]);
    expect(r.data.totals).toEqual({ processed: 823, soldonline: 540 });
    const bad = await callJson(mcp, "ticketmatic_get_ticket_statistics", { startts: "2015-03-01", endts: "2015-01-01", groupby: "day" });
    expect(bad.isError).toBe(true);
  });
});

describe("queries", () => {
  it("runs a SELECT through the read-only POST with writes off", async () => {
    const { f, mcp } = await setup({ "POST /api/1/demo/tools/queries": "query" });
    const r = await callJson(mcp, "ticketmatic_run_query", { query: "SELECT * FROM tm.paymentscenario", limit: 250, offset: 500 });
    expect(r.isError).toBe(false);
    expect(f.requests[0].headers["Content-Type"]).toBe("application/json");
    expect(JSON.parse(f.requests[0].body)).toEqual({ query: "SELECT * FROM tm.paymentscenario", limit: 250, offset: 500 });
    expect(r.data).toMatchObject({ returned: 2, nbrofresults: 723 });
    expect(r.data.rows[1].name).toBe("Credit Card");
  });

  it("refuses anything that is not a SELECT before the network", async () => {
    const { f, mcp } = await setup({ "POST /api/1/demo/tools/queries": "query" });
    for (const query of ["DELETE FROM tm.order", "update tm.contact set x=1", "  drop table x"]) {
      const r = await callJson(mcp, "ticketmatic_run_query", { query });
      expect(r.isError, query).toBe(true);
    }
    expect(f.requests).toHaveLength(0);
  });
});

describe("write tools", () => {
  it("adds a contact remark only with writes on", async () => {
    const { f, mcp } = await setup({ "POST /api/1/demo/contacts/9364924/remarks": "remark" }, { allowWrite: true });
    const r = await callJson(mcp, "ticketmatic_add_contact_remark", { id: 9364924, content: "This customer does not pay on time", pinned: true });
    expect(r.isError).toBe(false);
    expect(JSON.parse(f.requests[0].body)).toEqual({ content: "This customer does not pay on time", pinned: true });
    expect(r.data.remark.id).toBe(123423);
  });

  it("sends the delivery e-mail with the template id", async () => {
    const { f, mcp } = await setup({ "POST /api/1/demo/orders/1269434/tickets/emaildelivery": "order" }, { allowWrite: true });
    const r = await callJson(mcp, "ticketmatic_send_order_tickets_email", { id: 1269434, templateid: 15 });
    expect(JSON.parse(f.requests[0].body)).toEqual({ templateid: 15 });
    expect(r.data.sent).toBe(true);
  });

  it("does not offer write tools when writes are off", async () => {
    const { mcp } = await setup({});
    const res: any = await mcp.callTool({ name: "ticketmatic_add_contact_remark", arguments: { id: 1, content: "x" } });
    expect(res.isError).toBe(true);
  });
});
