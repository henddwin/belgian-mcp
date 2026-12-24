import { describe, expect, it } from "vitest";
import { isoWeek, INDICATOR_NAMES, CANCELLATION_REASONS, HANDLING_RESULTS } from "../src/tools.js";
import { OFFER_ID, Recorded, callJson, connect, fixture, makeBol, mockFetch } from "./helpers.js";

const SPEC = fixture("spec-v10-operations");

/** The v10 operation a request belongs to, e.g. "GET /retailer/orders/{order-id}". */
function operationFor(req: Recorded): string {
  const keys = Object.keys(SPEC.operations).filter((k) => k.startsWith(`${req.method} `));
  const exact = keys.find((k) => k === `${req.method} ${req.path}`);
  if (exact) return exact;
  const match = keys.find((k) => new RegExp(`^${k.split(" ")[1].replace(/\{[^}]+\}/g, "[^/]+")}$`).test(req.path));
  if (!match) throw new Error(`No v10 operation for ${req.method} ${req.path}`);
  return match;
}

/** Every query parameter must exist in bol's OpenAPI file, and every required one must be sent. */
function checkAgainstSpec(req: Recorded) {
  const op = SPEC.operations[operationFor(req)];
  const sent = [...new Set(req.url.searchParams.keys())];
  for (const name of sent) expect(op.query, `${req.method} ${req.path} ?${name}`).toContain(name);
  for (const name of op.required) expect(sent, `${req.method} ${req.path} needs ${name}`).toContain(name);
}

async function setup(allowWrite = false, override?: Parameters<typeof mockFetch>[0]) {
  const m = mockFetch(override);
  const client = await connect(makeBol(m.impl, { allowWrite }));
  return { m, client };
}

describe("read tools on the Retailer API v10", () => {
  const cases: Array<[string, Record<string, unknown>, string, Record<string, string>]> = [
    ["bol_get_retailer", {}, "/retailer/retailers/current", {}],
    ["bol_list_orders", {}, "/retailer/orders", { page: "1", "fulfilment-method": "FBR", status: "OPEN" }],
    [
      "bol_list_orders",
      { status: "ALL", fulfilment_method: "ALL", latest_change_date: "2026-12-14", page: 2 },
      "/retailer/orders",
      { page: "2", "fulfilment-method": "ALL", status: "ALL", "latest-change-date": "2026-12-14" },
    ],
    ["bol_get_order", { order_id: "A2K8290LP8" }, "/retailer/orders/A2K8290LP8", {}],
    ["bol_list_shipments", { order_id: "4123456789" }, "/retailer/shipments", { page: "1", "order-id": "4123456789" }],
    ["bol_get_shipment", { shipment_id: "541757635" }, "/retailer/shipments/541757635", {}],
    ["bol_list_returns", { fulfilment_method: "FBR" }, "/retailer/returns", { page: "1", handled: "false", "fulfilment-method": "FBR" }],
    ["bol_get_return", { return_id: "1" }, "/retailer/returns/1", {}],
    ["bol_list_inventory", { stock: "INSUFFICIENT", quantity: "0-10" }, "/retailer/inventory", { page: "1", stock: "INSUFFICIENT", quantity: "0-10" }],
    ["bol_list_replenishments", { states: ["ANNOUNCED"] }, "/retailer/replenishments", { page: "1", state: "ANNOUNCED" }],
    [
      "bol_list_invoices",
      { period_start_date: "2026-11-01", period_end_date: "2026-11-30" },
      "/retailer/invoices",
      { "period-start-date": "2026-11-01", "period-end-date": "2026-11-30" },
    ],
    ["bol_get_invoice", { invoice_id: "4500000000001" }, "/retailer/invoices/4500000000001", {}],
    ["bol_get_invoice_specification", { invoice_id: "4500000000001", page: 2 }, "/retailer/invoices/4500000000001/specification", { page: "2" }],
    [
      "bol_get_offer_insights",
      { offer_id: OFFER_ID, name: "BUY_BOX_PERCENTAGE" },
      "/retailer/insights/offer",
      { "offer-id": OFFER_ID, period: "WEEK", "number-of-periods": "8", name: "BUY_BOX_PERCENTAGE" },
    ],
    ["bol_get_sales_forecast", { offer_id: OFFER_ID }, "/retailer/insights/sales-forecast", { "offer-id": OFFER_ID, "weeks-ahead": "4" }],
    [
      "bol_get_search_terms",
      { search_term: "fietslamp", period: "MONTH", number_of_periods: 3 },
      "/retailer/insights/search-terms",
      { "search-term": "fietslamp", period: "MONTH", "number-of-periods": "3", "related-search-terms": "false" },
    ],
    ["bol_get_commission", { ean: "0000007740404", unit_price: 59 }, "/retailer/commission/0000007740404", { "unit-price": "59.00" }],
    [
      "bol_list_competing_offers",
      { ean: "0000007740404", country_code: "BE" },
      "/retailer/products/0000007740404/offers",
      { page: "1", "country-code": "BE", "best-offer-only": "false" },
    ],
    ["bol_get_product_ratings", { ean: "0000007740404" }, "/retailer/products/0000007740404/ratings", {}],
  ];

  it.each(cases)("%s %j", async (tool, args, path, query) => {
    const { m, client } = await setup();
    const r = await callJson(client, tool, args);
    expect(r.isError, r.text).toBe(false);
    expect(m.requests).toHaveLength(1);
    const req = m.requests[0];
    expect(req.method).toBe("GET");
    expect(req.path).toBe(path);
    expect(Object.fromEntries(req.url.searchParams)).toEqual(query);
    expect(req.headers.Accept).toBe("application/vnd.retailer.v10+json");
    checkAgainstSpec(req);
  });

  it("returns bol's documented fields untouched, with paging and rate limit", async () => {
    const { client } = await setup();
    const orders = await callJson(client, "bol_list_orders");
    expect(orders.data).toMatchObject({ page: 1, count: 1, nextPage: null, rateLimit: { limit: 25, remaining: 24, resetSeconds: 38 } });
    expect(orders.data.orders).toEqual(fixture("orders").orders);

    const order = await callJson(client, "bol_get_order", { order_id: "A2K8290LP8" });
    expect(order.data.order.orderItems[0]).toMatchObject({ unitPrice: 12.99, totalPrice: 118.91, commission: 5.18 });
    expect(order.data.order.shipmentDetails.zipCode).toBe("1111ZZ");

    const retailer = await callJson(client, "bol_get_retailer");
    expect(retailer.data).toMatchObject({ demo: false, writeEnabled: false, retailer: { vatNumber: "NL123456789B01" } });

    const invoices = await callJson(client, "bol_list_invoices");
    expect(invoices.data.invoices).toEqual(fixture("synthetic-invoices"));
  });

  it("offers a next page only after a full page of 50, and copes with an empty answer", async () => {
    const full = await setup(false, () => ({ body: { shipments: Array.from({ length: 50 }, (_, i) => ({ shipmentId: String(i) })) } }));
    expect((await callJson(full.client, "bol_list_shipments", { page: 3 })).data).toMatchObject({ page: 3, count: 50, nextPage: 4 });
    const empty = await setup(false, () => ({ body: {} }));
    expect((await callJson(empty.client, "bol_list_returns")).data).toMatchObject({ count: 0, nextPage: null, returns: [] });
  });

  it("adds total and average to product ratings", async () => {
    const { client } = await setup(false, () => ({
      body: { ratings: [{ rating: 5, count: 6 }, { rating: 4, count: 3 }, { rating: 1, count: 1 }] },
    }));
    const r = await callJson(client, "bol_get_product_ratings", { ean: "0000007740404" });
    expect(r.data).toMatchObject({ totalRatings: 10, average: 4.3 });
  });

  it("fetches each performance indicator with name, year and week", async () => {
    const { m, client } = await setup();
    const r = await callJson(client, "bol_get_performance_indicators", { names: ["CANCELLATIONS", "RETURNS"], year: "2026", week: "5" });
    expect(r.isError).toBe(false);
    expect(m.requests.map((q) => Object.fromEntries(q.url.searchParams))).toEqual([
      { name: "CANCELLATIONS", year: "2026", week: "5" },
      { name: "RETURNS", year: "2026", week: "5" },
    ]);
    m.requests.forEach(checkAgainstSpec);
    expect(r.data.performanceIndicators).toHaveLength(2);
    expect(r.data.performanceIndicators[0].details.norm).toEqual({ condition: "<=", value: 0.6 });

    const all = await setup();
    await callJson(all.client, "bol_get_performance_indicators");
    expect(all.m.requests).toHaveLength(INDICATOR_NAMES.length);
    const now = isoWeek(new Date());
    expect(all.m.requests[0].url.searchParams.get("week")).toBe(now.week);
    expect(all.m.requests[0].url.searchParams.get("year")).toBe(now.year);
  });

  it("calculates ISO weeks across year boundaries", () => {
    expect(isoWeek(new Date("2026-12-15T12:00:00Z"))).toEqual({ year: "2026", week: "51" });
    expect(isoWeek(new Date("2027-01-01T12:00:00Z"))).toEqual({ year: "2026", week: "53" });
    expect(isoWeek(new Date("2024-12-30T12:00:00Z"))).toEqual({ year: "2025", week: "01" });
  });

  it("rejects input bol would refuse, without calling bol", async () => {
    const { m, client } = await setup();
    const both = await callJson(client, "bol_list_shipments", { order_id: "4123456789", fulfilment_method: "FBB" });
    expect(both.data.error).toMatch(/either order_id or fulfilment_method/);
    const half = await callJson(client, "bol_list_invoices", { period_start_date: "2026-11-01" });
    expect(half.data.error).toMatch(/together/);
    const tooMany = await callJson(client, "bol_get_offer_insights", { offer_id: OFFER_ID, name: "PRODUCT_VISITS", period: "MONTH", number_of_periods: 25 });
    expect(tooMany.data.error).toMatch(/at most 24 periods for MONTH/);
    const badEan = await callJson(client, "bol_get_commission", { ean: "../orders", unit_price: 10 });
    expect(badEan.isError).toBe(true);
    const badId = await callJson(client, "bol_get_order", { order_id: "1/../../offers" });
    expect(badId.isError).toBe(true);
    expect(m.requests).toHaveLength(0);
  });

  it("enforces the maxima from bol's OpenAPI file before calling bol", async () => {
    const { m, client } = await setup();
    // change-interval-minute maximum 60, weeks-ahead 1 to 12, competing offers page at most 200.
    expect((await callJson(client, "bol_list_orders", { change_interval_minute: 61 })).isError).toBe(true);
    expect((await callJson(client, "bol_get_sales_forecast", { offer_id: OFFER_ID, weeks_ahead: 13 })).isError).toBe(true);
    expect((await callJson(client, "bol_list_competing_offers", { ean: "0000007740404", page: 201 })).isError).toBe(true);
    expect((await callJson(client, "bol_list_replenishments", { states: ["SHIPPED"] })).isError).toBe(true);
    expect(m.requests).toHaveLength(0);
    const ok = await callJson(client, "bol_list_orders", { change_interval_minute: 60 });
    expect(ok.isError, ok.text).toBe(false);
    expect(m.requests[0].url.searchParams.get("change-interval-minute")).toBe("60");
  });

  it("reads a process status from the shared API", async () => {
    const { m, client } = await setup();
    const r = await callJson(client, "bol_get_process_status", { process_status_id: "1234567" });
    expect(m.requests[0].path).toBe("/shared/process-status/1234567");
    expect(m.requests[0].headers.Accept).toBe("application/vnd.retailer.v10+json");
    expect(r.data.processStatus).toMatchObject({ processStatusId: "1234567", status: "SUCCESS", eventType: "CREATE_SHIPMENT" });
  });
});

describe("offers on the Offers API v11", () => {
  it("lists offers with v11 media type, repeated filters and a cursor", async () => {
    const { m, client } = await setup();
    const r = await callJson(client, "bol_list_offers", {
      eans: ["0000007740404", "9789076174082"],
      for_sale: false,
      modified_since: "2026-12-01T00:00:00Z",
      page_size: 25,
      cursor: "abc",
    });
    expect(r.isError, r.text).toBe(false);
    const req = m.requests[0];
    expect(req.path).toBe("/retailer/offers");
    expect(req.headers.Accept).toBe("application/vnd.retailer.v11+json");
    expect(req.url.searchParams.getAll("eans")).toEqual(["0000007740404", "9789076174082"]);
    expect(req.url.searchParams.get("for-sale")).toBe("false");
    expect(req.url.searchParams.get("last-modified-date-time")).toBe("2026-12-01T00:00:00Z");
    expect(req.url.searchParams.get("page-size")).toBe("25");
    expect(req.url.searchParams.get("cursor")).toBe("abc");
    // Parameter names from the Offers API v11 definition.
    const allowed = ["offer-ids", "eans", "reference", "for-sale", "last-modified-date-time", "page-size", "cursor"];
    for (const k of req.url.searchParams.keys()) expect(allowed).toContain(k);
    expect(r.data.count).toBe(1);
    expect(r.data.nextCursor).toBe(fixture("offers").page.nextCursor);
    expect(r.data.offers[0].pricing.bundlePrices).toEqual([{ quantity: 1, unitPrice: 9.99 }]);
  });

  it("gets one offer with the reasons it is not for sale", async () => {
    const { m, client } = await setup();
    const r = await callJson(client, "bol_get_offer", { offer_id: OFFER_ID });
    expect(m.requests.map((q) => q.path)).toEqual([`/retailer/offers/${OFFER_ID}`, `/retailer/offers/${OFFER_ID}/not-for-sale-reasons`]);
    for (const q of m.requests) expect(q.headers.Accept).toBe("application/vnd.retailer.v11+json");
    expect(r.data.offer.offerId).toBe(OFFER_ID);
    expect(r.data.notForSaleReasons[0]).toEqual({ countryCode: "BE", reasons: [{ category: "PRICE", code: "4000-1", description: "Price too high" }] });

    const plain = await setup();
    await callJson(plain.client, "bol_get_offer", { offer_id: OFFER_ID, include_not_for_sale_reasons: false });
    expect(plain.m.requests).toHaveLength(1);
  });

  it("refuses an offer id that is not a UUID", async () => {
    const { m, client } = await setup();
    expect((await callJson(client, "bol_get_offer", { offer_id: "123" })).isError).toBe(true);
    expect(m.requests).toHaveLength(0);
  });
});

describe("write tools", () => {
  it("do not exist without BOL_ALLOW_WRITE=1", async () => {
    const { m, client } = await setup(false);
    const r: any = await client.callTool({ name: "bol_update_offer_stock", arguments: { offer_id: OFFER_ID, amount: 3 } });
    expect(r.isError).toBe(true);
    expect(JSON.stringify(r.content)).toMatch(/not found/i);
    expect(m.requests).toHaveLength(0);
  });

  it("updates stock with a v11 PATCH and reads the offer back", async () => {
    const { m, client } = await setup(true);
    const r = await callJson(client, "bol_update_offer_stock", { offer_id: OFFER_ID, amount: 3 });
    expect(r.isError, r.text).toBe(false);
    expect(m.requests.map((q) => `${q.method} ${q.path}`)).toEqual([`PATCH /retailer/offers/${OFFER_ID}`, `GET /retailer/offers/${OFFER_ID}`]);
    expect(m.requests[0].headers["Content-Type"]).toBe("application/vnd.retailer.v11+json");
    expect(JSON.parse(m.requests[0].body!)).toEqual({ stock: { amount: 3 } });
    expect(r.data).toMatchObject({ updated: true, offer: { offerId: OFFER_ID } });

    const managed = await setup(true);
    await callJson(managed.client, "bol_update_offer_stock", { offer_id: OFFER_ID, amount: 0, managed_by_retailer: true });
    expect(JSON.parse(managed.m.requests[0].body!)).toEqual({ stock: { amount: 0, managedByRetailer: true } });
  });

  it("updates price tiers, sorted, and refuses tiers bol would reject", async () => {
    const { m, client } = await setup(true);
    const r = await callJson(client, "bol_update_offer_price", {
      offer_id: OFFER_ID,
      bundle_prices: [
        { quantity: 3, unit_price: 8.5 },
        { quantity: 1, unit_price: 9.99 },
      ],
    });
    expect(r.isError, r.text).toBe(false);
    expect(JSON.parse(m.requests[0].body!)).toEqual({
      pricing: { bundlePrices: [{ quantity: 1, unitPrice: 9.99 }, { quantity: 3, unitPrice: 8.5 }] },
    });
    const before = m.requests.length;
    const noOne = await callJson(client, "bol_update_offer_price", { offer_id: OFFER_ID, bundle_prices: [{ quantity: 2, unit_price: 9 }] });
    expect(noOne.data.error).toMatch(/quantity 1/);
    const rising = await callJson(client, "bol_update_offer_price", {
      offer_id: OFFER_ID,
      bundle_prices: [{ quantity: 1, unit_price: 9 }, { quantity: 2, unit_price: 9.5 }],
    });
    expect(rising.data.error).toMatch(/go down/);
    expect(m.requests).toHaveLength(before);
  });

  it("pauses an offer", async () => {
    const { m, client } = await setup(true);
    await callJson(client, "bol_set_offer_on_hold", { offer_id: OFFER_ID, on_hold: true });
    expect(m.requests[0].method).toBe("PATCH");
    expect(JSON.parse(m.requests[0].body!)).toEqual({ onHoldByRetailer: true });
  });

  it("reports a failed PATCH with bol's violations and does not read back", async () => {
    const { m, client } = await setup(true, (req) => (req.method === "PATCH" ? { status: 400, body: fixture("problem-400") } : undefined));
    const r = await callJson(client, "bol_update_offer_stock", { offer_id: OFFER_ID, amount: 3 });
    expect(r.isError).toBe(true);
    expect(r.data.error).toMatch(/HTTP 400 for PATCH/);
    expect(m.requests).toHaveLength(1);
  });

  it("creates a shipment with own carrier, in the documented body shape", async () => {
    const { m, client } = await setup(true);
    const r = await callJson(client, "bol_create_shipment", {
      order_items: [{ order_item_id: "2012345678", quantity: 1 }, { order_item_id: "2012345679" }],
      transporter_code: "BPOST_BE",
      track_and_trace: "3SBOL0987654321",
      shipment_reference: "B321SR",
    });
    expect(r.isError, r.text).toBe(false);
    const req = m.requests[0];
    expect(`${req.method} ${req.path}`).toBe("POST /retailer/shipments");
    expect(req.headers["Content-Type"]).toBe("application/vnd.retailer.v10+json");
    const body = JSON.parse(req.body!);
    expect(body).toEqual({
      orderItems: [{ orderItemId: "2012345678", quantity: 1 }, { orderItemId: "2012345679" }],
      shipmentReference: "B321SR",
      transport: { transporterCode: "BPOST_BE", trackAndTrace: "3SBOL0987654321" },
    });
    const spec = SPEC.requestBodies["create-shipment"];
    for (const k of Object.keys(body)) expect(spec.properties).toContain(k);
    for (const k of spec.required) expect(body).toHaveProperty(k);
    expect(r.data.processStatus.processStatusId).toBe("1234567");
    expect(r.data.note).toMatch(/bol_get_process_status/);
  });

  it("creates a shipment with a bol label, and refuses both or neither", async () => {
    const { m, client } = await setup(true);
    await callJson(client, "bol_create_shipment", {
      order_items: [{ order_item_id: "2012345678" }],
      shipping_label_id: "d4c50077-0c19-435f-9bee-1b30b9f4ba1a",
    });
    expect(JSON.parse(m.requests[0].body!)).toEqual({
      orderItems: [{ orderItemId: "2012345678" }],
      shippingLabelId: "d4c50077-0c19-435f-9bee-1b30b9f4ba1a",
    });
    const neither = await callJson(client, "bol_create_shipment", { order_items: [{ order_item_id: "2012345678" }] });
    expect(neither.data.error).toMatch(/exactly one/);
    const both = await callJson(client, "bol_create_shipment", {
      order_items: [{ order_item_id: "2012345678" }],
      shipping_label_id: "d4c50077-0c19-435f-9bee-1b30b9f4ba1a",
      transporter_code: "TNT",
    });
    expect(both.data.error).toMatch(/exactly one/);
    expect(m.requests).toHaveLength(1);
  });

  it("cancels one order item with a documented reason code", async () => {
    const { m, client } = await setup(true);
    const r = await callJson(client, "bol_cancel_order_item", { order_item_id: "2012345678", reason_code: "OUT_OF_STOCK" });
    expect(r.isError, r.text).toBe(false);
    const req = m.requests[0];
    expect(`${req.method} ${req.path}`).toBe("PUT /retailer/orders/cancellation");
    const body = JSON.parse(req.body!);
    expect(body).toEqual({ orderItems: [{ orderItemId: "2012345678", reasonCode: "OUT_OF_STOCK" }] });
    expect(Object.keys(body)).toEqual(SPEC.requestBodies["cancel-order-item"].required);
    expect(CANCELLATION_REASONS).toContain("REQUESTED_BY_CUSTOMER");
    expect((await callJson(client, "bol_cancel_order_item", { order_item_id: "2012345678", reason_code: "BORED" })).isError).toBe(true);
    expect(m.requests).toHaveLength(1);
  });

  it("handles a return by RMA id", async () => {
    const { m, client } = await setup(true);
    const r = await callJson(client, "bol_handle_return", { rma_id: "31234567", handling_result: "RETURN_RECEIVED", quantity_returned: 1 });
    expect(r.isError, r.text).toBe(false);
    const req = m.requests[0];
    expect(`${req.method} ${req.path}`).toBe("PUT /retailer/returns/31234567");
    const body = JSON.parse(req.body!);
    expect(body).toEqual({ handlingResult: "RETURN_RECEIVED", quantityReturned: 1 });
    expect(Object.keys(body).sort()).toEqual([...SPEC.requestBodies["handle-return"].required].sort());
    expect(HANDLING_RESULTS).toHaveLength(6);
  });
});
