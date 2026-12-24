import { describe, expect, it } from "vitest";
import { API_KEY, BASE_PATH, callJson, connect, fixture, makeClient, mockFetch } from "./helpers.js";

const P = (r: string) => `${BASE_PATH}/${r}`;

function expectAuth(headers: Record<string, string>) {
  expect(headers.Authorization).toBe(`Bearer ${API_KEY}`);
  expect(headers["Content-Type"]).toBe("application/json");
}

function expectNoKeyLeak(m: ReturnType<typeof mockFetch>, text: string) {
  for (const r of m.requests) expect(r.url).not.toContain(API_KEY);
  expect(text).not.toContain(API_KEY);
}

describe("cheqroom_list_item_flags", () => {
  it("calls users/call/me with _fields=group.itemFlags and returns the flags", async () => {
    const m = mockFetch({ [`GET ${P("users/call/me")}`]: "me-item-flags" });
    const mcp = await connect(makeClient(m.impl));
    const r = await callJson(mcp, "cheqroom_list_item_flags");
    expect(r.isError).toBe(false);
    expect(m.requests[0].url).toBe(`https://api.cheqroom.com${P("users/call/me")}?_fields=group.itemFlags`);
    expectAuth(m.requests[0].headers);
    expect(r.data.connected).toBe(true);
    expect(r.data.item_flags.map((f: any) => f.name)).toEqual(["Needs Cleaning", "Needs Inspection", "Broken", "Missing"]);
    expect(r.data.item_flags[2].available).toBe(false);
    expect(r.data.writes_enabled).toBe(false);
    expectNoKeyLeak(m, r.text);
  });

  it("passes a 401 through with a hint and never the key", async () => {
    const m = mockFetch({
      [`GET ${P("users/call/me")}`]: () => ({ status: 401, body: JSON.stringify({ status: "401 Unauthorized", message: `bad token ${API_KEY}` }) }),
    });
    const mcp = await connect(makeClient(m.impl));
    const r = await callJson(mcp, "cheqroom_list_item_flags");
    expect(r.isError).toBe(true);
    expect(r.data.error).toMatch(/HTTP 401.*401 Unauthorized.*Check CHEQROOM_API_KEY/);
    expectNoKeyLeak(m, r.text);
  });

  it("says what is missing without calling Cheqroom", async () => {
    const m = mockFetch();
    const mcp = await connect(makeClient(m.impl, { userId: "" }));
    const r = await callJson(mcp, "cheqroom_list_item_flags");
    expect(r.isError).toBe(true);
    expect(r.data.error).toMatch(/CHEQROOM_USER_ID is not set/);
    expect(m.requests).toEqual([]);
  });
});

describe("cheqroom_search_items", () => {
  it("POSTs the documented search body and returns count and docs", async () => {
    const m = mockFetch({ [`POST ${P("items/search")}`]: "items-search" });
    const mcp = await connect(makeClient(m.impl));
    const r = await callJson(mcp, "cheqroom_search_items", {
      status: "checkedout",
      fields: "*,order.customer.name,order.due",
      sort: "name",
      limit: 50,
      filters: { "fields__Custom Field": "Custom Value", brand__icontains: "abr" },
    });
    expect(r.isError).toBe(false);
    const req = m.requests[0];
    expect(req.method).toBe("POST");
    expect(req.url).toBe(`https://api.cheqroom.com${P("items/search")}`);
    expectAuth(req.headers);
    expect(JSON.parse(req.body)).toEqual({
      "fields__Custom Field": "Custom Value",
      brand__icontains: "abr",
      _fields: "*,order.customer.name,order.due",
      _limit: 50,
      _skip: 0,
      _sort: "name",
      status: "checkedout",
    });
    expect(r.data.count).toBe(1);
    expect(r.data.returned).toBe(1);
    expect(r.data.next_skip).toBeNull();
    expect(r.data.docs[0]).toMatchObject({ _id: "KMoP3xysHcA9iVtbLgNrRH", name: "A New Item", kind: "simple" });
    expectNoKeyLeak(m, r.text);
  });

  it("finds items in someone's custody like the documented example", async () => {
    const m = mockFetch({ [`POST ${P("items/search")}`]: "items-in-custody" });
    const mcp = await connect(makeClient(m.impl));
    const r = await callJson(mcp, "cheqroom_search_items", { list_name: "in_custody", custody: "rYCTF6awtvn9DzpFGoDkcJ", limit: 10 });
    expect(JSON.parse(m.requests[0].body)).toEqual({ _fields: "*", _limit: 10, _skip: 0, listName: "in_custody", custody: "rYCTF6awtvn9DzpFGoDkcJ" });
    expect(r.data.docs[0].codes).toEqual(["ABCD1235"]);
  });

  it("reports the next page when more results exist", async () => {
    const m = mockFetch({ [`POST ${P("items/search")}`]: () => ({ body: JSON.stringify({ count: 3, docs: [{ _id: "a" }] }) }) });
    const mcp = await connect(makeClient(m.impl));
    const r = await callJson(mcp, "cheqroom_search_items", { skip: 1, limit: 1 });
    expect(r.data.next_skip).toBe(2);
  });

  it("reports an answer without the documented docs array as an error, never as an empty list", async () => {
    const m = mockFetch({ [`POST ${P("items/search")}`]: () => ({ body: JSON.stringify({ count: 0, items: [] }) }) });
    const mcp = await connect(makeClient(m.impl));
    const r = await callJson(mcp, "cheqroom_search_items", {});
    expect(r.isError).toBe(true);
    expect(r.data.error).toMatch(/without the documented docs array/);
  });

  it("passes a documented 422 error through", async () => {
    const m = mockFetch({ [`POST ${P("items/search")}`]: () => ({ status: 422, fixture: "error-422" }) });
    const mcp = await connect(makeClient(m.impl));
    const r = await callJson(mcp, "cheqroom_search_items", {});
    expect(r.isError).toBe(true);
    expect(r.data.error).toMatch(/HTTP 422.*422 Unprocessable Entity: codes param contains one or more unavailable codes/);
  });

  it("rejects an undocumented status before any request", async () => {
    const m = mockFetch();
    const mcp = await connect(makeClient(m.impl));
    const r = await callJson(mcp, "cheqroom_search_items", { status: "lost" });
    expect(r.isError).toBe(true);
    expect(m.requests).toEqual([]);
  });

  it("returns a 429 with the wait time", async () => {
    const m = mockFetch({ [`POST ${P("items/search")}`]: () => ({ status: 429, body: "", headers: { "Retry-After": "30" } }) });
    const mcp = await connect(makeClient(m.impl));
    const r = await callJson(mcp, "cheqroom_search_items", {});
    expect(r.data.error).toMatch(/HTTP 429.*retry after 30 seconds/);
  });
});

describe("cheqroom_get_item", () => {
  it("GETs items/<id> with optional _fields", async () => {
    const m = mockFetch({ [`GET ${P("items/KMoP3xysHcA9iVtbLgNrRH")}`]: "item" });
    const mcp = await connect(makeClient(m.impl));
    const r = await callJson(mcp, "cheqroom_get_item", { item_id: "KMoP3xysHcA9iVtbLgNrRH", fields: "*,location.name" });
    expect(m.requests[0].method).toBe("GET");
    expect(m.requests[0].query.get("_fields")).toBe("*,location.name");
    expectAuth(m.requests[0].headers);
    expect(r.data.item).toMatchObject({ _id: "KMoP3xysHcA9iVtbLgNrRH", status: "available", fields: { "Custom Field": "The field value" } });
    expectNoKeyLeak(m, r.text);
  });

  it("refuses an id that would change the path", async () => {
    const m = mockFetch();
    const mcp = await connect(makeClient(m.impl));
    for (const bad of ["../users", "a/b", "x?y"]) {
      const r = await callJson(mcp, "cheqroom_get_item", { item_id: bad });
      expect(r.isError, bad).toBe(true);
    }
    expect(m.requests).toEqual([]);
  });

  it("passes a 404 through", async () => {
    const m = mockFetch();
    const mcp = await connect(makeClient(m.impl));
    const r = await callJson(mcp, "cheqroom_get_item", { item_id: "missing1" });
    expect(r.isError).toBe(true);
    expect(r.data.error).toMatch(/HTTP 404/);
  });
});

describe("reservations and check-outs", () => {
  it("cheqroom_search_reservations POSTs reservations/search with _listName", async () => {
    const m = mockFetch({ [`POST ${P("reservations/search")}`]: "bookings-search" });
    const mcp = await connect(makeClient(m.impl));
    const r = await callJson(mcp, "cheqroom_search_reservations", { list: "upcoming", sort: "fromDate" });
    expect(JSON.parse(m.requests[0].body)).toEqual({ _fields: "*,fields", _limit: 25, _skip: 0, _sort: "fromDate", _listName: "upcoming" });
    expectAuth(m.requests[0].headers);
    expect(r.data.docs[0]).toMatchObject({ name: "Booking Name", fromDate: "2025-02-03T10:00:00.000Z" });
  });

  it("cheqroom_get_reservation GETs reservations/<id>?_fields=fields,*", async () => {
    const m = mockFetch({ [`GET ${P("reservations/KMoP3xysHcA9iVtbLgNrRH")}`]: "booking" });
    const mcp = await connect(makeClient(m.impl));
    const r = await callJson(mcp, "cheqroom_get_reservation", { reservation_id: "KMoP3xysHcA9iVtbLgNrRH" });
    expect(m.requests[0].query.get("_fields")).toBe("fields,*");
    expect(r.data.reservation.label).toBe("3GkNgnoDjVAh5q6NUvbRSi");
  });

  it("cheqroom_search_checkouts POSTs checkouts/search and only accepts check-out lists", async () => {
    const m = mockFetch({ [`POST ${P("checkouts/search")}`]: "bookings-search" });
    const mcp = await connect(makeClient(m.impl));
    const r = await callJson(mcp, "cheqroom_search_checkouts", { list: "overdue" });
    expect(r.isError).toBe(false);
    expect(JSON.parse(m.requests[0].body)._listName).toBe("overdue");
    const bad = await callJson(mcp, "cheqroom_search_checkouts", { list: "cancelled" });
    expect(bad.isError).toBe(true);
    expect(m.requests.length).toBe(1);
  });

  it("cheqroom_get_checkout GETs checkouts/<id>", async () => {
    const m = mockFetch({ [`GET ${P("checkouts/KMoP3xysHcA9iVtbLgNrRH")}`]: "booking" });
    const mcp = await connect(makeClient(m.impl));
    const r = await callJson(mcp, "cheqroom_get_checkout", { checkout_id: "KMoP3xysHcA9iVtbLgNrRH", fields: "*,items.name" });
    expect(m.requests[0].query.get("_fields")).toBe("*,items.name");
    expect(r.data.checkout._id).toBe("KMoP3xysHcA9iVtbLgNrRH");
    expectNoKeyLeak(m, r.text);
  });
});

describe("contacts", () => {
  it("cheqroom_search_contacts POSTs customers/search with listName active_or_blocked by default", async () => {
    const m = mockFetch({ [`POST ${P("customers/search")}`]: "contacts-search" });
    const mcp = await connect(makeClient(m.impl));
    const r = await callJson(mcp, "cheqroom_search_contacts", { query: "email@domain.com", limit: 10 });
    expect(JSON.parse(m.requests[0].body)).toEqual({ _fields: "*,fields.*", _limit: 10, _skip: 0, query: "email@domain.com", listName: "active_or_blocked" });
    expect(r.data.docs[0]).toMatchObject({ _id: "rYCTF6awtvn9DzpFGoDkcJ", email: "email@domain.com", kind: "contact" });
  });

  it("cheqroom_get_contact GETs customers/<id>?_fields=*,fields.*", async () => {
    const m = mockFetch({ [`GET ${P("customers/rYCTF6awtvn9DzpFGoDkcJ")}`]: "contact" });
    const mcp = await connect(makeClient(m.impl));
    const r = await callJson(mcp, "cheqroom_get_contact", { contact_id: "rYCTF6awtvn9DzpFGoDkcJ" });
    expect(m.requests[0].query.get("_fields")).toBe("*,fields.*");
    expect(r.data.contact.status).toBe("active");
  });
});

describe("write lock", () => {
  it("the client refuses a non-search POST without CHEQROOM_ALLOW_WRITE", async () => {
    const m = mockFetch();
    const client = makeClient(m.impl);
    await expect(client.request("POST", "items/KMoP3xysHcA9iVtbLgNrRH/call/setFields", { json: { fields: {} } })).rejects.toThrow(/CHEQROOM_ALLOW_WRITE/);
    await expect(client.request("POST", "items/create", { json: {} })).rejects.toThrow(/CHEQROOM_ALLOW_WRITE/);
    expect(m.requests).toEqual([]);
  });

  it("cheqroom_set_item_fields sends setFields only when writes are on", async () => {
    const m = mockFetch({ [`POST ${P("items/KMoP3xysHcA9iVtbLgNrRH/call/setFields")}`]: "item" });
    const mcp = await connect(makeClient(m.impl, { allowWrite: true }));
    const r = await callJson(mcp, "cheqroom_set_item_fields", { item_id: "KMoP3xysHcA9iVtbLgNrRH", fields: { "Custom Field": "The field value" } });
    expect(r.isError).toBe(false);
    expect(m.requests[0].method).toBe("POST");
    expect(JSON.parse(m.requests[0].body)).toEqual({ fields: { "Custom Field": "The field value" } });
    expectAuth(m.requests[0].headers);
    expect(r.data.item._id).toBe("KMoP3xysHcA9iVtbLgNrRH");
    expectNoKeyLeak(m, r.text);
  });

  it("cheqroom_set_item_fields refuses the attributes Cheqroom rejects", async () => {
    const m = mockFetch();
    const mcp = await connect(makeClient(m.impl, { allowWrite: true }));
    const r = await callJson(mcp, "cheqroom_set_item_fields", { item_id: "KMoP3xysHcA9iVtbLgNrRH", fields: { location: "x" } });
    expect(r.isError).toBe(true);
    expect(r.data.error).toMatch(/does not accept location/);
    expect(m.requests).toEqual([]);
  });

  it("fixtures parse", () => {
    for (const f of ["item", "items-search", "booking", "contact", "me-item-flags"]) expect(() => JSON.parse(fixture(f))).not.toThrow();
  });
});
