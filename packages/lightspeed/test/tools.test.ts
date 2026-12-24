import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { describe, expect, it } from "vitest";
import type { LightspeedClient } from "../src/client.js";
import { createServer, eachDate, num, summarizeSales } from "../src/tools.js";
import { LOC, businessesFixture, daySales, line, makeClient, reply, type Handler } from "./fake.js";

const TODAY = "2026-12-02";

async function connect(client: LightspeedClient, allowWrite = false) {
  const server = createServer(client, { allowWrite, today: () => TODAY });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(a);
  const mcp = new Client({ name: "test", version: "0" });
  await mcp.connect(b);
  return mcp;
}

async function callJson(mcp: Client, name: string, args: Record<string, unknown> = {}) {
  const res: any = await mcp.callTool({ name, arguments: args });
  if (res.isError) throw new Error(res.content[0].text);
  return JSON.parse(res.content[0].text);
}

const DAILY = `GET /f/v2/business-location/${LOC}/sales-daily`;
const base: Record<string, Handler> = { "GET /f/data/businesses": () => businessesFixture };
const daily: Handler = ({ query }) =>
  query.get("date") === "2026-12-01"
    ? { sales: daySales, dataComplete: true, nextStartOfDayAsIso8601: "2026-12-02T05:00:00+01:00" }
    : { sales: [], dataComplete: false };

describe("tool registry", () => {
  it("is read-only by default", async () => {
    const mcp = await connect(makeClient({}).client);
    const { tools } = await mcp.listTools();
    const names = tools.map((t) => t.name);
    expect(names).toContain("lightspeed_get_day_summary");
    expect(names).not.toContain("lightspeed_create_item");
    expect(names).not.toContain("lightspeed_update_item");
    expect(tools.length).toBeGreaterThanOrEqual(8);
    for (const t of tools) {
      expect(t.name).toMatch(/^lightspeed_[a-z]+(_[a-z0-9]+)+$/);
      expect(t.description?.startsWith("Writes:")).toBe(false);
      expect(t.description!.length).toBeGreaterThan(80);
      expect(t.annotations?.readOnlyHint).toBe(true);
    }
  });

  it("exposes write tools only with allowWrite, each starting with 'Writes:'", async () => {
    const mcp = await connect(makeClient({}).client, true);
    const { tools } = await mcp.listTools();
    const writes = tools.filter((t) => t.description?.startsWith("Writes:"));
    expect(writes.map((t) => t.name).sort()).toEqual(["lightspeed_create_item", "lightspeed_update_item"]);
    for (const t of writes) expect(t.annotations?.readOnlyHint).toBe(false);
    expect(writes.find((t) => t.name === "lightspeed_update_item")?.annotations?.destructiveHint).toBe(true);
    for (const t of tools.filter((x) => !x.description?.startsWith("Writes:"))) expect(t.annotations?.readOnlyHint).toBe(true);
  });
});

describe("helpers", () => {
  it("parses decimal strings and lists dates", () => {
    expect(num("11.00")).toBe(11);
    expect(num("")).toBe(0);
    expect(num(undefined)).toBe(0);
    expect(eachDate("2026-11-29", "2026-12-01")).toEqual(["2026-11-29", "2026-11-30", "2026-12-01"]);
  });

  it("sums an empty day to zero", () => {
    const s = summarizeSales([]);
    expect(s.record_count).toBe(0);
    expect(s.total_incl_vat).toBe(0);
  });
});

describe("businesses and location resolution", () => {
  it("lists businesses with their locations", async () => {
    const { client } = makeClient(base);
    const out = await callJson(await connect(client), "lightspeed_list_businesses");
    expect(out.environment).toBe("production");
    expect(out.granted_scopes).toContain("items");
    expect(out.businesses[0]).toMatchObject({ name: "Brasserie Voorbeeld", currency: "EUR" });
    expect(out.businesses[0].locations[0]).toEqual({ business_location_id: LOC, name: "Brasserie Voorbeeld Gent", country: "BE", timezone: "Europe/Brussels" });
  });

  it("uses the only location when none is given, and the configured default before that", async () => {
    const one = makeClient({ ...base, [DAILY]: daily });
    await callJson(await connect(one.client), "lightspeed_get_day_summary", { date: "2026-12-01" });
    expect(one.calls.map((c) => c.path)).toEqual(["/f/data/businesses", `/f/v2/business-location/${LOC}/sales-daily`]);

    const dflt = makeClient({ "GET /f/v2/business-location/777/sales-daily": () => ({ sales: [] }) }, undefined, { defaultBusinessLocationId: "777" });
    await callJson(await connect(dflt.client), "lightspeed_get_day_summary", {});
    expect(dflt.calls).toHaveLength(1);
    expect(dflt.calls[0].query.get("date")).toBe(TODAY);
  });

  it("asks for a location when the login sees several", async () => {
    const two = structuredClone(businessesFixture);
    two._embedded.businessList[0].businessLocations.push({ blName: "Brasserie Voorbeeld Brugge", blID: 999, country: "BE", timezone: "Europe/Brussels" });
    const { client } = makeClient({ "GET /f/data/businesses": () => two });
    await expect(callJson(await connect(client), "lightspeed_get_day_summary", {})).rejects.toThrow(/2 business locations.*999 \(Brasserie Voorbeeld Brugge\)/);
  });
});

describe("sales", () => {
  it("summarises one business day: VAT per rate, groups, payment methods", async () => {
    const { client, calls } = makeClient({ ...base, [DAILY]: daily });
    const out = await callJson(await connect(client), "lightspeed_get_day_summary", { business_location_id: LOC, date: "2026-12-01" });
    expect(calls[0].query.get("date")).toBe("2026-12-01");
    expect(calls[0].query.get("include")).toBe("staff,table,payments,revenue_center,account_profile");
    expect(out).toMatchObject({
      date: "2026-12-01",
      data_complete: true,
      currency: "EUR",
      record_count: 3,
      covers: 3,
      total_incl_vat: 76.43,
      total_excl_vat: 68,
      total_vat: 8.43,
      total_paid: 76.45,
      total_tips: 3,
      total_cash_rounding: 0.02,
    });
    expect(out.vat_breakdown).toEqual([
      { vat_code: "BE12", vat_rate_percentage: 12, excl_vat: 60, vat: 7.2, incl_vat: 67.2 },
      { vat_code: "BE21", vat_rate_percentage: 21, excl_vat: 5, vat: 1.05, incl_vat: 6.05 },
      { vat_code: "BE6", vat_rate_percentage: 6, excl_vat: 3, vat: 0.18, incl_vat: 3.18 },
    ]);
    expect(out.by_accounting_group).toEqual([
      { accounting_group_id: 11, accounting_group: "Food", code: "700", quantity: 3, excl_vat: 60, incl_vat: 67.2 },
      { accounting_group_id: 12, accounting_group: "Drinks", code: "701", quantity: 2, excl_vat: 8, incl_vat: 9.23 },
    ]);
    expect(out.by_payment_method).toEqual([
      { method_code: "BANCONTACT", method: "Bancontact", count: 2, amount: 50.85, tips: 3 },
      { method_code: "CASH", method: "Cash", count: 1, amount: 25.6, tips: 0 },
    ]);
    expect(out.by_type).toEqual([
      { type: "SALE", count: 2, incl_vat: 82.48 },
      { type: "REFUND", count: 1, incl_vat: -6.05 },
    ]);
  });

  it("summarises a period day by day and flags incomplete days", async () => {
    const { client, calls } = makeClient({ ...base, [DAILY]: daily });
    const out = await callJson(await connect(client), "lightspeed_get_sales_summary", { business_location_id: LOC, from: "2026-11-30", to: "2026-12-02" });
    expect(calls.map((c) => c.query.get("date"))).toEqual(["2026-11-30", "2026-12-01", "2026-12-02"]);
    expect(out.total_incl_vat).toBe(76.43);
    expect(out.incomplete_days).toEqual(["2026-11-30", "2026-12-02"]);
    expect(out.per_day[1]).toMatchObject({ date: "2026-12-01", records: 3, total_incl_vat: 76.43, total_vat: 8.43 });
    expect(out.per_day[0].total_incl_vat).toBe(0);
  });

  it("refuses a period longer than 62 days instead of cutting it short", async () => {
    const { client, calls } = makeClient(base);
    await expect(callJson(await connect(client), "lightspeed_get_sales_summary", { business_location_id: LOC, from: "2026-01-01", to: "2026-06-30" })).rejects.toThrow(
      /181 days.*at most 62/,
    );
    expect(calls).toHaveLength(0);
  });

  it("ranks items by turnover or quantity", async () => {
    const { client } = makeClient({ ...base, [DAILY]: daily });
    const mcp = await connect(client);
    const out = await callJson(mcp, "lightspeed_list_top_items", { business_location_id: LOC, from: "2026-12-01" });
    expect(out.items.map((i: any) => [i.name, i.quantity, i.incl_vat])).toEqual([
      ["Stoofvlees", 3, 67.2],
      ["Tripel", 1, 6.05],
      ["Spa rood", 1, 3.18],
    ]);
    const drinks = await callJson(mcp, "lightspeed_list_top_items", { business_location_id: LOC, from: "2026-12-01", accounting_group: "drinks", limit: 1 });
    expect(drinks.items).toHaveLength(1);
    expect(drinks.truncated).toBe(true);
    expect(drinks.items[0].name).toBe("Tripel");
  });

  it("lists the receipts of a day, filtered by type, with lines on request", async () => {
    const { client } = makeClient({ ...base, [DAILY]: daily });
    const mcp = await connect(client);
    const all = await callJson(mcp, "lightspeed_list_sales", { business_location_id: LOC, date: "2026-12-01" });
    expect(all.count).toBe(3);
    expect(all.sales[0]).toMatchObject({ account_id: "A100.1", receipt_id: "R100.1", type: "SALE", table: "Zaal, Tafel 4", staff: "Ann", total_incl_vat: 56.9, line_count: 2 });
    expect(all.sales[0].payments[0]).toMatchObject({ method: "Bancontact", amount: 56.9, tip: 3 });
    expect(all.sales[0].lines).toBeUndefined();
    const refunds = await callJson(mcp, "lightspeed_list_sales", { business_location_id: LOC, date: "2026-12-01", type: "REFUND", include_lines: true });
    expect(refunds.count).toBe(1);
    expect(refunds.sales[0].initial_account_id).toBe("A100.1");
    expect(refunds.sales[0].lines[0]).toMatchObject({ name: "Tripel", quantity: -1, amount_incl_vat: -6.05, vat_rate_percentage: 21 });
  });

  it("pages a time range with nextPageToken and hands the token back when the limit is reached", async () => {
    const pages: Record<string, any> = {
      "": { sales: [daySales[0]], nextPageToken: "tok-2" },
      "tok-2": { sales: [daySales[1]], nextPageToken: "tok-3" },
      "tok-3": { sales: [daySales[2]] },
    };
    const { client, calls } = makeClient({ [`GET /f/v2/business-location/${LOC}/sales`]: ({ query }) => pages[query.get("nextPageToken") ?? ""] });
    const mcp = await connect(client);
    const args = { business_location_id: LOC, from: "2026-12-01T05:00:00+01:00", to: "2026-12-02T05:00:00+01:00" };
    const all = await callJson(mcp, "lightspeed_list_sales", args);
    expect(all.count).toBe(3);
    expect(all.next_page_token).toBeUndefined();
    expect(calls[0].query.get("from")).toBe("2026-12-01T05:00:00+01:00");
    expect(calls[0].query.get("pageSize")).toBe("100");
    expect(calls[0].url).toContain("from=2026-12-01T05%3A00%3A00%2B01%3A00");
    const first = await callJson(mcp, "lightspeed_list_sales", { ...args, limit: 1 });
    expect(first.count).toBe(1);
    expect(first.next_page_token).toBe("tok-2");
  });

  it("rejects date together with from", async () => {
    const { client } = makeClient(base);
    await expect(
      callJson(await connect(client), "lightspeed_list_sales", { business_location_id: LOC, date: "2026-12-01", from: "2026-12-01T05:00:00+01:00" }),
    ).rejects.toThrow(/either date or from/);
  });

  it("gets one receipt by id on a day, or by external reference", async () => {
    const { client, calls } = makeClient({
      [DAILY]: daily,
      [`GET /f/finance/${LOC}/saleByExternalReference`]: () => ({
        accountFiscId: "A200.1",
        receiptId: "R200.1",
        type: "SALE",
        timeofOpening: "2026-12-01T12:00:00.000Z",
        timeofCloseAndPaid: "2026-12-01T12:30:00.000Z",
        salesLines: [line({ name: "Frieten", totalNetAmountWithTax: "4.50", totalNetAmountWithoutTax: "4.02", taxAmount: "0.48", timeOfSale: undefined, timeofSale: "2026-12-01T12:05:00.000Z" })],
        payments: [],
      }),
    });
    const mcp = await connect(client);
    const byId = await callJson(mcp, "lightspeed_get_sale", { business_location_id: LOC, date: "2026-12-01", receipt_id: "R100.2" });
    expect(byId.account_id).toBe("A100.2");
    expect(byId.lines).toHaveLength(2);
    expect(byId.payments[0].cash_rounding).toBe(0.02);
    const ext = await callJson(mcp, "lightspeed_get_sale", { business_location_id: LOC, external_reference: "TASK:OO-1-abc" });
    expect(calls.at(-1)!.query.get("externalReferenceId")).toBe("TASK:OO-1-abc");
    expect(ext).toMatchObject({ receipt_id: "R200.1", opened_at: "2026-12-01T12:00:00.000Z", closed_at: "2026-12-01T12:30:00.000Z", total_incl_vat: 4.5 });
    expect(ext.lines[0].time_of_sale).toBe("2026-12-01T12:05:00.000Z");
    await expect(callJson(mcp, "lightspeed_get_sale", { business_location_id: LOC, date: "2026-12-01", receipt_id: "R999" })).rejects.toThrow(/No record with receipt R999.*3 records/);
    await expect(callJson(mcp, "lightspeed_get_sale", { business_location_id: LOC })).rejects.toThrow(/receipt_id, account_id or external_reference/);
  });

  it("passes groupBy as a comma-separated list to aggregatedSales", async () => {
    const { client, calls } = makeClient({
      [`GET /f/finance/${LOC}/aggregatedSales`]: () => ({ groupByKey: "staff", children: [{ groupByValue: "Ann", totalAmount: "50.85", numberOfSales: 3 }] }),
    });
    const mcp = await connect(client);
    const out = await callJson(mcp, "lightspeed_get_aggregated_sales", { business_location_id: LOC, group_by: ["staff", "device"], date: "2026-12-01" });
    expect(calls[0].query.get("groupBy")).toBe("staff,device");
    expect(calls[0].query.get("date")).toBe("2026-12-01");
    expect(out.aggregated.children[0].groupByValue).toBe("Ann");
    await expect(
      callJson(mcp, "lightspeed_get_aggregated_sales", { business_location_id: LOC, group_by: ["staff"], from: "2026-12-01T00:00:00Z" }),
    ).rejects.toThrow(/from and to must be given together/);
  });

  it("surfaces an upstream error with status and message", async () => {
    const { client } = makeClient({
      [DAILY]: () => reply(400, { error: "Invalid 'from' date query parameter. The requested business location was not operational on the provided date." }),
    });
    await expect(callJson(await connect(client), "lightspeed_get_day_summary", { business_location_id: LOC, date: "2019-01-01" })).rejects.toThrow(
      /sales-daily failed \(400\): Invalid 'from' date query parameter/,
    );
  });
});

describe("reference data", () => {
  it("lists tax rates with the percentage worked out from the multiplier", async () => {
    const { client } = makeClient({
      [`GET /f/finance/${LOC}/tax-rates`]: () => ({
        _embedded: {
          taxRateList: [
            { code: "BE21", description: "BTW 21%", rate: 1.21, taxIncluded: true, accountingReference: "451021" },
            { code: "BE6", description: "BTW 6%", rate: 1.06, taxIncluded: true },
          ],
        },
      }),
    });
    const out = await callJson(await connect(client), "lightspeed_list_tax_rates", { business_location_id: LOC });
    expect(out.tax_rates).toEqual([
      { code: "BE21", description: "BTW 21%", rate_multiplier: 1.21, rate_percentage: 21, tax_included: true, accounting_reference: "451021" },
      { code: "BE6", description: "BTW 6%", rate_multiplier: 1.06, rate_percentage: 6, tax_included: true },
    ]);
  });

  it("lists payment methods and accounting groups", async () => {
    const { client } = makeClient({
      [`GET /f/finance/${LOC}/paymentMethods`]: () => ({ _embedded: { paymentMethodList: [{ name: "Cash", code: "CASH", accountingReference: "570000", pmId: 31 }] } }),
      [`GET /f/finance/${LOC}/accountingGroups`]: () => ({ _embedded: { accountingGroupList: [{ accountingGroupId: 11, name: "Food", code: "700", statisticGroup: "Food" }] } }),
    });
    const mcp = await connect(client);
    expect((await callJson(mcp, "lightspeed_list_payment_methods", { business_location_id: LOC })).payment_methods).toEqual([
      { payment_method_id: 31, code: "CASH", name: "Cash", accounting_reference: "570000" },
    ]);
    expect((await callJson(mcp, "lightspeed_list_accounting_groups", { business_location_id: LOC })).accounting_groups).toEqual([
      { accounting_group_id: 11, name: "Food", code: "700", statistic_group: "Food" },
    ]);
  });

  it("pages Lightspeed Payments by offset and totals the fees", async () => {
    const pay = (id: string, fee: string) => ({
      lightspeedPaymentId: id,
      accountFiscId: "A100.1",
      status: "CAPTURED",
      createdDate: "2026-12-01T19:40:00Z",
      fees: { value: fee, currency: "EUR" },
      interchangeFees: { value: "0.05", currency: "EUR" },
      schemeFees: { value: "0.02", currency: "EUR" },
      surcharge: { value: "0.00", currency: "EUR" },
    });
    const { client, calls } = makeClient({
      [`GET /f/v2/business-location/${LOC}/lightspeed-payments`]: ({ query }) =>
        query.get("offset") === "0" ? { payments: [pay("ad-1", "0.35")], pageSize: 100, offset: 0, nextOffset: 100 } : { payments: [pay("ad-2", "0.40")], pageSize: 100, offset: 100 },
    });
    const out = await callJson(await connect(client), "lightspeed_list_payment_fees", {
      business_location_id: LOC,
      from: "2026-12-01",
      to: "2026-12-01",
      status: ["CAPTURED", "REFUNDED"],
      date_type: "CREATED",
    });
    expect(calls[0].query.get("from")).toBe("2026-12-01T00:00:00Z");
    expect(calls[0].query.get("to")).toBe("2026-12-01T23:59:59Z");
    expect(calls[0].query.getAll("status")).toEqual(["CAPTURED", "REFUNDED"]);
    expect(calls[0].query.get("dateType")).toBe("CREATED");
    expect(calls[1].query.get("offset")).toBe("100");
    expect(out.count).toBe(2);
    expect(out.truncated).toBe(false);
    expect(out.totals_per_currency).toEqual({ EUR: { fees: 0.75, interchange_fees: 0.1, scheme_fees: 0.04, surcharge: 0 } });
  });

  it("lists aborted orders with a total", async () => {
    const { client, calls } = makeClient({
      [`GET /f/v2/beta/business-location/${LOC}/aborted-orders`]: () => [
        {
          staffName: "Bram",
          timeOfAbortedOrder: "2026-12-01T19:58:48.224Z",
          totalAmountAborted: "33.32",
          abortedLineItems: [{ itemName: "Soda", itemSku: "9", itemQuantity: "4.000", itemAmount: "33.32", itemPrice: "8.33" }],
        },
      ],
    });
    const out = await callJson(await connect(client), "lightspeed_list_aborted_orders", { business_location_id: LOC });
    expect(calls[0].query.get("date")).toBe(TODAY);
    expect(out.total_amount_aborted).toBe(33.32);
    expect(out.aborted_orders[0].items[0]).toEqual({ name: "Soda", sku: "9", quantity: 4, unit_price: 8.33, amount: 33.32 });
  });
});

const item = (id: number, name: string, extra: Record<string, unknown> = {}) => ({
  id,
  name,
  sku: `SKU-${id}`,
  active: true,
  accountingGroup: { id: 11, name: "Food" },
  costPrice: 5,
  prices: [{ amount: 10, name: "Default" }],
  itemType: "ITEM",
  ...extra,
});

describe("items", () => {
  it("searches items with the documented query parameters", async () => {
    const { client, calls } = makeClient({ "GET /items/v1/items": () => [item(1, "Burger"), item(2, "Burger oud", { active: false })] });
    const out = await callJson(await connect(client), "lightspeed_search_items", { business_location_id: LOC, name: "Burger", accounting_group_id: "11", active_only: true });
    expect(Object.fromEntries(calls[0].query)).toEqual({ businessLocationId: LOC, name: "Burger", accountingGroupId: "11", offset: "0", amount: "100" });
    expect(out.count).toBe(1);
    expect(out.items[0]).toMatchObject({ id: 1, name: "Burger", sku: "SKU-1", accounting_group: "Food", cost_price: 5, prices: [{ amount: 10, name: "Default" }] });
  });

  it("sends item ids as repeated parameters without paging", async () => {
    const { client, calls } = makeClient({ "GET /items/v1/items": () => [item(1, "Burger"), item(3, "Soep")] });
    await callJson(await connect(client), "lightspeed_search_items", { business_location_id: LOC, item_ids: ["1", "3"] });
    expect(calls).toHaveLength(1);
    expect(calls[0].query.getAll("itemIds")).toEqual(["1", "3"]);
    expect(calls[0].query.has("offset")).toBe(false);
  });

  it("gets one item", async () => {
    const { client, calls } = makeClient({ "GET /items/v1/items/42": () => item(42, "Soep", { contentValue: 1, contentUom: "l", contentDimension: "VOLUME" }) });
    const out = await callJson(await connect(client), "lightspeed_get_item", { business_location_id: LOC, item_id: "42" });
    expect(calls[0].query.get("businessLocationId")).toBe(LOC);
    expect(out).toMatchObject({ id: 42, name: "Soep", content: { value: 1, unit: "l", dimension: "VOLUME" } });
  });

  it("creates and updates an item with the documented body", async () => {
    const { client, calls } = makeClient({
      "POST /items/v1/items": ({ body }) => reply(201, item(77, body.name)),
      "PUT /items/v1/items/77": ({ body }) => item(77, body.name, { sku: body.sku }),
    });
    const mcp = await connect(client, true);
    const created = await callJson(mcp, "lightspeed_create_item", { business_location_id: LOC, name: "Dagsoep", accounting_group_id: "11", default_price: 6.5, cost_price: 1.2 });
    expect(calls[0].body).toEqual({ name: "Dagsoep", businessLocationId: Number(LOC), accountingGroupId: 11, costPrice: 1.2, defaultPrice: 6.5 });
    expect(created.id).toBe(77);
    const updated = await callJson(mcp, "lightspeed_update_item", {
      business_location_id: LOC,
      item_id: "77",
      name: "Dagsoep groot",
      sku: "SOEP-1",
      accounting_group_id: "11",
      default_price: 7.5,
      active: false,
    });
    expect(calls[1].method).toBe("PUT");
    expect(calls[1].body).toEqual({ name: "Dagsoep groot", businessLocationId: Number(LOC), sku: "SOEP-1", active: false, accountingGroupId: 11, defaultPrice: 7.5 });
    expect(updated.name).toBe("Dagsoep groot");
  });

  it("does not offer the write tools without allowWrite", async () => {
    const mcp = await connect(makeClient({}).client);
    const res: any = await mcp.callTool({ name: "lightspeed_create_item", arguments: { name: "x", accounting_group_id: "1", default_price: 1 } });
    expect(res.isError).toBe(true);
  });
});

describe("staff", () => {
  it("lists shifts with hours worked per staff id", async () => {
    const shift = (uuid: string, staffId: number, events: [string, string][], tips = "0.00") => ({
      uuid,
      staffId,
      declaredCashTips: tips,
      dateInUTC: events.at(-1)![1],
      events: events.map(([eventType, timestamp], i) => ({ uuid: `${uuid}-${i}`, eventType, timestamp })),
    });
    const { client, calls } = makeClient({
      [`GET /staff/v1/businessLocations/${LOC}/shift`]: ({ query }) =>
        query.get("page") === "1"
          ? {
              data: { shifts: [shift("s1", 5, [["CLOCK_IN", "2026-12-01T16:00:00Z"], ["CLOCK_OUT", "2026-12-01T23:30:00Z"]], "12.50")] },
              page: { page: 1, size: 200, totalElements: 2, totalPages: 2 },
            }
          : {
              data: { shifts: [shift("s2", 5, [["CLOCK_IN", "2026-12-02T09:00:00Z"]])] },
              page: { page: 2, size: 200, totalElements: 2, totalPages: 2 },
            },
    });
    const out = await callJson(await connect(client), "lightspeed_list_shifts", { business_location_id: LOC, from: "2026-12-01", to: "2026-12-02", staff_id: "5" });
    expect(calls).toHaveLength(2);
    expect(calls[0].query.get("startTime")).toBe("2026-12-01T00:00:00Z");
    expect(calls[0].query.get("endTime")).toBe("2026-12-02T23:59:59Z");
    expect(calls[0].query.get("staffId")).toBe("5");
    expect(out.shifts[0]).toEqual({ shift_id: "s1", staff_id: 5, clock_in: "2026-12-01T16:00:00Z", clock_out: "2026-12-01T23:30:00Z", hours: 7.5, declared_cash_tips: 12.5 });
    expect(out.shifts[1]).toMatchObject({ shift_id: "s2", hours: 0, still_clocked_in: true });
    expect(out.hours_per_staff_id).toEqual({ "5": 7.5 });
  });

  it("lists POS users, and explains a 403 for a missing scope", async () => {
    const ok = makeClient({
      [`GET /staff/v1/businessLocations/${LOC}/userTypes/POS`]: () => ({
        data: { staff: [{ staffId: 5, username: "ann", firstName: "Ann", lastName: "Peeters", active: true, groups: [{ id: 1, name: "Zaal" }] }] },
        page: { page: 1, size: 200, totalElements: 1, totalPages: 1 },
      }),
    });
    const out = await callJson(await connect(ok.client), "lightspeed_list_staff", { business_location_id: LOC, active_only: true });
    expect(ok.calls[0].query.get("isActive")).toBe("true");
    expect(out.staff).toEqual([{ staff_id: 5, username: "ann", first_name: "Ann", last_name: "Peeters", active: true, groups: ["Zaal"] }]);

    const denied = makeClient({ [`GET /staff/v1/businessLocations/${LOC}/userTypes/POS`]: () => reply(403, { message: "Access Denied" }) });
    await expect(callJson(await connect(denied.client), "lightspeed_list_staff", { business_location_id: LOC })).rejects.toThrow(/\(403\): Access Denied.*staff-api/);
  });
});
