import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { BolClient, BolResponse, configFromEnv } from "./client.js";

export const SERVER_INFO = { name: "belgian-mcp-bol", version: "0.1.0" };

export const INSTRUCTIONS =
  "Access to one seller account on bol (the marketplace for the Netherlands and Belgium) through the bol Retailer API. " +
  "Read-only unless the operator set BOL_ALLOW_WRITE=1; write tools then exist and their description starts with 'Writes:'. " +
  "Prices are EUR and include VAT. FBR means the seller ships the order, FBB (also called LVB) means bol ships from its own warehouse. " +
  "Lists come 50 per page; a full page means there may be a next page. bol limits calls per endpoint (order and shipment lists 25 per minute), " +
  "so prefer one filtered call over many. Start with bol_get_retailer if you are unsure the connection works.";

// One client per process: keeps the access token warm across requests.
let shared: BolClient | null = null;
export function sharedBolClient(): BolClient {
  if (!shared) shared = new BolClient(configFromEnv());
  return shared;
}

export function createServer(bol: BolClient = sharedBolClient()): McpServer {
  const server = new McpServer(SERVER_INFO, { instructions: INSTRUCTIONS });
  registerTools(server, bol);
  return server;
}

// ---------- helpers ----------

function ok(data: unknown) {
  return { content: [{ type: "text" as const, text: JSON.stringify(data, null, 1) }] };
}
function fail(e: unknown) {
  const message = e instanceof Error ? e.message : String(e);
  return { content: [{ type: "text" as const, text: JSON.stringify({ error: message }) }], isError: true };
}

const READ_ONLY = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true } as const;
const WRITE = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true } as const;
const WRITE_DESTRUCTIVE = { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true } as const;

export const PAGE_SIZE = 50;

/** Shape for bol's page-numbered lists (fixed page size of 50, no total count in the answer). */
function paged<T>(key: string, res: BolResponse<any>, page: number) {
  const items: T[] = Array.isArray(res.data?.[key]) ? res.data[key] : [];
  return {
    page,
    count: items.length,
    nextPage: items.length >= PAGE_SIZE ? page + 1 : null,
    [key]: items,
    rateLimit: res.rateLimit,
  };
}

/** ISO 8601 week and week-year of a date (weeks start on Monday, week 1 holds the first Thursday). */
export function isoWeek(date: Date): { year: string; week: string } {
  const d = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  const day = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - day);
  const yearStart = Date.UTC(d.getUTCFullYear(), 0, 1);
  const week = Math.ceil(((d.getTime() - yearStart) / 86_400_000 + 1) / 7);
  return { year: String(d.getUTCFullYear()), week: String(week).padStart(2, "0") };
}

const enc = encodeURIComponent;

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD");
const page = z.number().int().min(1).default(1).describe("Page number, 50 items per page");
const ean = z.string().regex(/^\d{8,14}$/, "An EAN is 8 to 14 digits").describe("EAN of the product (digits only, keep leading zeros)");
const offerId = z.string().uuid().describe("bol offer id (a UUID), from bol_list_offers or an order item");
const fulfilment = z.enum(["FBR", "FBB"]);

export const INDICATOR_NAMES = [
  "CANCELLATIONS",
  "FULFILMENT",
  "PHONE_AVAILABILITY",
  "RESPONSE_TIME",
  "CASE_ITEM_RATIO",
  "TRACK_AND_TRACE",
  "RETURNS",
  "REVIEWS",
] as const;

export const CANCELLATION_REASONS = [
  "OUT_OF_STOCK",
  "REQUESTED_BY_CUSTOMER",
  "BAD_CONDITION",
  "HIGHER_SHIPCOST",
  "INCORRECT_PRICE",
  "NOT_AVAIL_IN_TIME",
  "NO_BOL_GUARANTEE",
  "ORDERED_TWICE",
  "RETAIN_ITEM",
  "TECH_ISSUE",
  "UNFINDABLE_ITEM",
  "OTHER",
] as const;

/** Replenishment states from the ReplenishmentResponse schema in bol's Retailer API v10 OpenAPI file. */
export const REPLENISHMENT_STATES = ["ANNOUNCED", "IN_TRANSIT", "ARRIVED_AT_WH", "IN_PROGRESS_AT_WH", "CANCELLED", "DONE"] as const;

export const HANDLING_RESULTS = [
  "RETURN_RECEIVED",
  "EXCHANGE_PRODUCT",
  "RETURN_DOES_NOT_MEET_CONDITIONS",
  "REPAIR_PRODUCT",
  "CUSTOMER_KEEPS_PRODUCT_PAID",
  "STILL_APPROVED",
] as const;

const ASYNC_NOTE =
  "bol accepted the request and processes it in the background. Call bol_get_process_status with processStatusId until status is SUCCESS or FAILURE; process statuses are kept for one day.";

export const READ_TOOL_NAMES = [
  "bol_get_retailer",
  "bol_list_orders",
  "bol_get_order",
  "bol_list_shipments",
  "bol_get_shipment",
  "bol_list_returns",
  "bol_get_return",
  "bol_list_offers",
  "bol_get_offer",
  "bol_list_inventory",
  "bol_list_replenishments",
  "bol_list_invoices",
  "bol_get_invoice",
  "bol_get_invoice_specification",
  "bol_get_performance_indicators",
  "bol_get_offer_insights",
  "bol_get_sales_forecast",
  "bol_get_search_terms",
  "bol_get_commission",
  "bol_list_competing_offers",
  "bol_get_product_ratings",
  "bol_get_process_status",
];

export const WRITE_TOOL_NAMES = [
  "bol_update_offer_stock",
  "bol_update_offer_price",
  "bol_set_offer_on_hold",
  "bol_create_shipment",
  "bol_cancel_order_item",
  "bol_handle_return",
];

/** Every tool this package can register; the write tools only exist with BOL_ALLOW_WRITE=1. */
export const TOOL_NAMES = [...READ_TOOL_NAMES, ...WRITE_TOOL_NAMES];

export function registerTools(server: McpServer, bol: BolClient) {
  // ===================== ACCOUNT =====================

  server.registerTool(
    "bol_get_retailer",
    {
      title: "Seller account",
      description:
        "The bol seller account these credentials belong to: retailer id, display name, company name, VAT number, KVK number, registration date, rating and review counts. Use first to test the connection, or pass another retailer id to look up a competitor's public shop information.",
      inputSchema: {
        retailer_id: z.string().regex(/^\w+$/).default("current").describe("Retailer id, or 'current' for your own account"),
      },
      annotations: READ_ONLY,
    },
    async ({ retailer_id }) => {
      try {
        const res = await bol.get(`/retailer/retailers/${enc(retailer_id)}`);
        return ok({ retailer: res.data, demo: bol.config.demo, writeEnabled: bol.allowWrite });
      } catch (e) {
        return fail(e);
      }
    },
  );

  // ===================== ORDERS =====================

  server.registerTool(
    "bol_list_orders",
    {
      title: "Orders",
      description:
        "Orders with their items in short form: order id, date placed, and per item the EAN, fulfilment method (FBR or FBB), fulfilment status and quantities ordered, shipped and cancelled. Defaults to open orders the seller must ship (FBR). Use for 'what do I still have to ship' or 'what came in since yesterday'; call bol_get_order for prices and the delivery address.",
      inputSchema: {
        status: z.enum(["OPEN", "SHIPPED", "ALL"]).default("OPEN").describe("OPEN = not yet shipped or cancelled"),
        fulfilment_method: z.enum(["FBR", "FBB", "ALL"]).default("FBR").describe("FBR = shipped by the seller, FBB = shipped by bol"),
        latest_change_date: isoDate.optional().describe("Only items last changed on this date (YYYY-MM-DD). bol keeps 3 months of history."),
        change_interval_minute: z.number().int().min(1).max(60).optional().describe("Only items changed in the last N minutes (1 to 60, bol's maximum)"),
        vvb_only: z.boolean().optional().describe("Only orders shipped through 'Verzenden via bol' labels"),
        page,
      },
      annotations: READ_ONLY,
    },
    async (a) => {
      try {
        const res = await bol.get("/retailer/orders", {
          query: {
            page: a.page,
            "fulfilment-method": a.fulfilment_method,
            status: a.status,
            "latest-change-date": a.latest_change_date,
            "change-interval-minute": a.change_interval_minute,
            "vvb-only": a.vvb_only,
          },
        });
        return ok(paged("orders", res, a.page));
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    "bol_get_order",
    {
      title: "One order",
      description:
        "Full detail of one order: delivery and billing address, and per item the product title, EAN, offer reference, quantities, unit price and total price including VAT, bol's commission, discounts, latest delivery date and whether the customer asked to cancel. Contains personal data of the buyer; share only what the question needs.",
      inputSchema: { order_id: z.string().regex(/^[A-Za-z0-9-]+$/).describe("bol order id") },
      annotations: READ_ONLY,
    },
    async ({ order_id }) => {
      try {
        const res = await bol.get(`/retailer/orders/${enc(order_id)}`);
        return ok({ order: res.data, rateLimit: res.rateLimit });
      } catch (e) {
        return fail(e);
      }
    },
  );

  // ===================== SHIPMENTS =====================

  server.registerTool(
    "bol_list_shipments",
    {
      title: "Shipments",
      description:
        "Shipments of the last 3 months, newest first: shipment id, date, the seller's own reference, order id, shipped order items with EAN, and the transport id. Use to check what was shipped, or pass order_id to find the shipments of one order.",
      inputSchema: {
        order_id: z.string().regex(/^[A-Za-z0-9-]+$/).optional().describe("Only shipments of this order. Cannot be combined with fulfilment_method."),
        fulfilment_method: fulfilment.optional().describe("FBR or FBB. bol uses FBR when neither this nor order_id is given."),
        page,
      },
      annotations: READ_ONLY,
    },
    async (a) => {
      try {
        if (a.order_id && a.fulfilment_method) {
          return fail(new Error("Pass either order_id or fulfilment_method, not both: bol only accepts order-id without fulfilment-method."));
        }
        const res = await bol.get("/retailer/shipments", {
          query: { page: a.page, "fulfilment-method": a.fulfilment_method, "order-id": a.order_id },
        });
        return ok(paged("shipments", res, a.page));
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    "bol_get_shipment",
    {
      title: "One shipment",
      description:
        "Full detail of one shipment: order, delivery address, shipped items with price and commission, and the transport with transporter code, track and trace code and transport events. Use to answer 'where is this parcel' for a shipment id from bol_list_shipments.",
      inputSchema: { shipment_id: z.string().regex(/^[A-Za-z0-9-]+$/).describe("bol shipment id") },
      annotations: READ_ONLY,
    },
    async ({ shipment_id }) => {
      try {
        const res = await bol.get(`/retailer/shipments/${enc(shipment_id)}`);
        return ok({ shipment: res.data, rateLimit: res.rateLimit });
      } catch (e) {
        return fail(e);
      }
    },
  );

  // ===================== RETURNS =====================

  server.registerTool(
    "bol_list_returns",
    {
      title: "Returns",
      description:
        "Returns registered by customers: return id, registration date, fulfilment method, and per item the RMA id, order id, EAN, expected quantity, return reason with the customer's comment, and how it was processed. Unhandled returns come oldest first, handled returns newest first. Use for 'which returns are waiting for me'.",
      inputSchema: {
        handled: z.boolean().default(false).describe("false = still to handle by the seller, true = already handled"),
        fulfilment_method: fulfilment.optional().describe("FBR or FBB"),
        page,
      },
      annotations: READ_ONLY,
    },
    async (a) => {
      try {
        const res = await bol.get("/retailer/returns", {
          query: { page: a.page, handled: a.handled, "fulfilment-method": a.fulfilment_method },
        });
        return ok(paged("returns", res, a.page));
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    "bol_get_return",
    {
      title: "One return",
      description:
        "Full detail of one return: per item the RMA id, order id, EAN, product title, expected quantity, return reason, track and trace code, transporter, processing results and the customer's contact details. Use before handling a return.",
      inputSchema: { return_id: z.string().regex(/^[A-Za-z0-9-]+$/).describe("bol return id (not the RMA id)") },
      annotations: READ_ONLY,
    },
    async ({ return_id }) => {
      try {
        const res = await bol.get(`/retailer/returns/${enc(return_id)}`);
        return ok({ return: res.data, rateLimit: res.rateLimit });
      } catch (e) {
        return fail(e);
      }
    },
  );

  // ===================== OFFERS (Offers API v11) =====================

  server.registerTool(
    "bol_list_offers",
    {
      title: "Offers",
      description:
        "The seller's offers (what is listed for sale on bol): offer id, EAN, own reference, on-hold flag, condition, price tiers including VAT, stock amount and corrected stock, fulfilment method and delivery promise, and per country (NL, BE) whether the offer is for sale. Filter by EANs, offer ids, reference, for-sale state or last change. The answer carries nextCursor; pass it as cursor for the next page.",
      inputSchema: {
        eans: z.array(ean).max(100).optional().describe("Only offers for these EANs"),
        offer_ids: z.array(offerId).max(100).optional().describe("Only these offer ids"),
        reference: z.string().max(100).optional().describe("Only offers with this seller reference (often the SKU)"),
        for_sale: z.boolean().optional().describe("true = only offers that are for sale, false = only offers that are not"),
        modified_since: z.string().datetime().optional().describe("Only offers changed since this UTC time, e.g. 2026-12-01T00:00:00Z"),
        page_size: z.number().int().min(25).max(100).optional().describe("Offers per page, 25 to 100"),
        cursor: z.string().optional().describe("nextCursor from the previous answer"),
      },
      annotations: READ_ONLY,
    },
    async (a) => {
      try {
        const res = await bol.get("/retailer/offers", {
          version: 11,
          query: {
            eans: a.eans,
            "offer-ids": a.offer_ids,
            reference: a.reference,
            "for-sale": a.for_sale,
            "last-modified-date-time": a.modified_since,
            "page-size": a.page_size,
            cursor: a.cursor,
          },
        });
        const offers: unknown[] = Array.isArray(res.data?.offers) ? res.data.offers : [];
        return ok({ count: offers.length, nextCursor: res.data?.page?.nextCursor ?? null, offers, rateLimit: res.rateLimit });
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    "bol_get_offer",
    {
      title: "One offer",
      description:
        "One offer with price tiers, stock, condition, fulfilment and per-country sale state, plus bol's reasons when it is not for sale (price too high, out of stock, missing product information, seller on holiday, missing economic operator, ...). Use to answer 'why is this product offline'.",
      inputSchema: {
        offer_id: offerId,
        include_not_for_sale_reasons: z.boolean().default(true).describe("Also fetch the reasons the offer is not for sale, per country"),
      },
      annotations: READ_ONLY,
    },
    async ({ offer_id, include_not_for_sale_reasons }) => {
      try {
        const offer = await bol.get(`/retailer/offers/${enc(offer_id)}`, { version: 11 });
        if (!include_not_for_sale_reasons) return ok({ offer: offer.data, rateLimit: offer.rateLimit });
        const reasons = await bol.get(`/retailer/offers/${enc(offer_id)}/not-for-sale-reasons`, { version: 11 });
        return ok({ offer: offer.data, notForSaleReasons: reasons.data?.countries ?? [], rateLimit: reasons.rateLimit });
      } catch (e) {
        return fail(e);
      }
    },
  );

  // ===================== FBB / LVB STOCK =====================

  server.registerTool(
    "bol_list_inventory",
    {
      title: "Stock in bol's warehouse (FBB / LVB)",
      description:
        "Stock that lies in bol's own warehouse for FBB (Logistiek via bol) offers: EAN, BSKU, product title, regular stock (sellable) and graded stock (no longer sellable as new). It does not show the seller's own stock; that is on the offer (bol_list_offers). Use for 'what is running low at bol'.",
      inputSchema: {
        query: z.string().max(200).optional().describe("EAN or part of the product title"),
        stock: z.enum(["SUFFICIENT", "INSUFFICIENT"]).optional().describe("Filter by stock level as bol judges it"),
        state: z.enum(["REGULAR", "GRADED"]).optional().describe("Filter by stock type"),
        quantity: z
          .string()
          .regex(/^\d+-\d+$/, "Use min-max, e.g. 0-10")
          .optional()
          .describe("Quantity range as min-max, e.g. 0-10. Applies to regular stock unless state is given."),
        page,
      },
      annotations: READ_ONLY,
    },
    async (a) => {
      try {
        const res = await bol.get("/retailer/inventory", {
          query: { page: a.page, quantity: a.quantity, stock: a.stock, state: a.state, query: a.query },
        });
        return ok(paged("inventory", res, a.page));
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    "bol_list_replenishments",
    {
      title: "Replenishments to bol's warehouse",
      description:
        "Replenishments (stock sent or announced to bol's warehouse for FBB): replenishment id, own reference, creation time, and the lines with EAN. Filter by reference, EAN, creation period or state. Use for 'what is on its way to bol'.",
      inputSchema: {
        reference: z.string().max(100).optional().describe("The seller's own reference of the replenishment"),
        ean: ean.optional(),
        start_date: isoDate.optional().describe("Created on or after this date"),
        end_date: isoDate.optional().describe("Created on or before this date"),
        states: z.array(z.enum(REPLENISHMENT_STATES)).optional().describe("Only replenishments in these states"),
        page,
      },
      annotations: READ_ONLY,
    },
    async (a) => {
      try {
        const res = await bol.get("/retailer/replenishments", {
          query: { reference: a.reference, ean: a.ean, "start-date": a.start_date, "end-date": a.end_date, state: a.states, page: a.page },
        });
        return ok(paged("replenishments", res, a.page));
      } catch (e) {
        return fail(e);
      }
    },
  );

  // ===================== INVOICES =====================

  server.registerTool(
    "bol_list_invoices",
    {
      title: "Invoices from bol",
      description:
        "Invoices bol issued to the seller, by default for the past 4 weeks. Returned as bol sends them, including per invoice the id, period and available formats. A period may span at most 31 days. Use for bookkeeping questions such as 'what did bol charge us last month'.",
      inputSchema: {
        period_start_date: isoDate.optional().describe("Start of the period (YYYY-MM-DD). Use together with period_end_date."),
        period_end_date: isoDate.optional().describe("End of the period (YYYY-MM-DD), at most 31 days after the start."),
      },
      annotations: READ_ONLY,
    },
    async (a) => {
      try {
        if (Boolean(a.period_start_date) !== Boolean(a.period_end_date)) {
          return fail(new Error("Pass period_start_date and period_end_date together, or neither for the past 4 weeks."));
        }
        const res = await bol.get("/retailer/invoices", {
          query: { "period-start-date": a.period_start_date, "period-end-date": a.period_end_date },
        });
        return ok({ invoices: res.data, rateLimit: res.rateLimit });
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    "bol_get_invoice",
    {
      title: "One invoice from bol",
      description:
        "One bol invoice in JSON as bol sends it. Use an invoice id from bol_list_invoices. The PDF version is not fetched by this tool.",
      inputSchema: { invoice_id: z.string().regex(/^[A-Za-z0-9-]+$/).describe("Invoice id from bol_list_invoices") },
      annotations: READ_ONLY,
    },
    async ({ invoice_id }) => {
      try {
        const res = await bol.get(`/retailer/invoices/${enc(invoice_id)}`);
        return ok({ invoice: res.data, rateLimit: res.rateLimit });
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    "bol_get_invoice_specification",
    {
      title: "Invoice specification",
      description:
        "The specification behind one bol invoice in JSON: the paginated list of transactions that add up to the invoice. Pages hold up to 25,000 lines. Use to reconcile bol payouts with orders in the bookkeeping.",
      inputSchema: {
        invoice_id: z.string().regex(/^[A-Za-z0-9-]+$/).describe("Invoice id from bol_list_invoices"),
        page: z.number().int().min(1).optional().describe("Page number, up to 25,000 lines per page"),
      },
      annotations: READ_ONLY,
    },
    async ({ invoice_id, page }) => {
      try {
        const res = await bol.get(`/retailer/invoices/${enc(invoice_id)}/specification`, { query: { page } });
        return ok({ specification: res.data, rateLimit: res.rateLimit });
      } catch (e) {
        return fail(e);
      }
    },
  );

  // ===================== INSIGHTS =====================

  server.registerTool(
    "bol_get_performance_indicators",
    {
      title: "Performance indicators",
      description:
        "bol's service scores for the seller in one ISO week: per indicator (cancellations, on-time fulfilment, phone availability, response time, case ratio, track and trace, returns, reviews) the score, the norm bol requires and whether the seller conforms. Defaults to the current week, whose scores still move. Use for 'am I at risk with bol' checks. One API call per indicator.",
      inputSchema: {
        names: z.array(z.enum(INDICATOR_NAMES)).min(1).default([...INDICATOR_NAMES]).describe("Indicators to fetch; all by default"),
        year: z.string().regex(/^\d{4}$/).optional().describe("ISO week-year, e.g. 2026. Defaults to the current one."),
        week: z.string().regex(/^\d{1,2}$/).optional().describe("ISO week number 1 to 53. Defaults to the current week."),
      },
      annotations: READ_ONLY,
    },
    async (a) => {
      try {
        if (Boolean(a.year) !== Boolean(a.week)) return fail(new Error("Pass year and week together, or neither for the current week."));
        const now = isoWeek(new Date());
        const year = a.year ?? now.year;
        const week = a.week ?? now.week;
        const indicators: unknown[] = [];
        for (const name of a.names) {
          const res = await bol.get("/retailer/insights/performance/indicator", { query: { name, year, week } });
          const list = Array.isArray(res.data?.performanceIndicators) ? res.data.performanceIndicators : [];
          indicators.push(...list);
        }
        return ok({ year, week, performanceIndicators: indicators });
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    "bol_get_offer_insights",
    {
      title: "Offer insights",
      description:
        "Product page visits or buy box percentage for one offer, per day, week or month going back in time, in total and per country (NL, BE). Use for 'how often do I have the buy box' or 'is traffic on this product dropping'.",
      inputSchema: {
        offer_id: offerId,
        name: z.enum(["PRODUCT_VISITS", "BUY_BOX_PERCENTAGE"]).describe("Which measurement"),
        period: z.enum(["DAY", "WEEK", "MONTH"]).default("WEEK"),
        number_of_periods: z.number().int().min(1).max(730).default(8).describe("How many periods back. Maximum 730 for DAY, 104 for WEEK, 24 for MONTH."),
      },
      annotations: READ_ONLY,
    },
    async (a) => {
      try {
        const max = { DAY: 730, WEEK: 104, MONTH: 24 }[a.period];
        if (a.number_of_periods > max) return fail(new Error(`bol keeps at most ${max} periods for ${a.period}.`));
        const res = await bol.get("/retailer/insights/offer", {
          query: { "offer-id": a.offer_id, period: a.period, "number-of-periods": a.number_of_periods, name: a.name },
        });
        return ok({ offerInsights: res.data?.offerInsights ?? [], rateLimit: res.rateLimit });
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    "bol_get_sales_forecast",
    {
      title: "Sales forecast",
      description:
        "bol's forecast of how many units of one offer will sell on the whole bol platform in the coming weeks: minimum and maximum, in total, per country and per week ahead. It is a platform-wide estimate, not the seller's own share. Use for stock planning.",
      inputSchema: {
        offer_id: offerId,
        weeks_ahead: z.number().int().min(1).max(12).default(4).describe("Number of weeks into the future, 1 to 12"),
      },
      annotations: READ_ONLY,
    },
    async (a) => {
      try {
        const res = await bol.get("/retailer/insights/sales-forecast", { query: { "offer-id": a.offer_id, "weeks-ahead": a.weeks_ahead } });
        return ok({ forecast: res.data, rateLimit: res.rateLimit });
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    "bol_get_search_terms",
    {
      title: "Search volume",
      description:
        "How often bol customers searched for a term, per day, week or month going back in time, in total and per country (NL, BE), optionally with related search terms. Use to improve product titles or to judge demand before adding a product.",
      inputSchema: {
        search_term: z.string().min(1).max(200).describe("The search term as a customer would type it"),
        period: z.enum(["DAY", "WEEK", "MONTH"]).default("WEEK"),
        number_of_periods: z.number().int().min(1).default(8).describe("How many periods back"),
        related_search_terms: z.boolean().default(false).describe("Also return related search terms"),
      },
      annotations: READ_ONLY,
    },
    async (a) => {
      try {
        const res = await bol.get("/retailer/insights/search-terms", {
          query: {
            "search-term": a.search_term,
            period: a.period,
            "number-of-periods": a.number_of_periods,
            "related-search-terms": a.related_search_terms,
          },
        });
        return ok({ searchTerms: res.data?.searchTerms ?? null, rateLimit: res.rateLimit });
      } catch (e) {
        return fail(e);
      }
    },
  );

  // ===================== PRICING AND MARKET =====================

  server.registerTool(
    "bol_get_commission",
    {
      title: "Commission for a price",
      description:
        "What bol charges for selling one unit of a product at a given price: fixed amount, percentage, total cost, and any temporary reductions with their maximum price and dates. Use to calculate margin before changing a price.",
      inputSchema: {
        ean,
        unit_price: z.number().min(0).max(9999).describe("Intended selling price per unit including VAT, in EUR"),
        condition: z.enum(["NEW", "AS_NEW", "GOOD", "REASONABLE", "MODERATE"]).optional().describe("Condition of the product; bol assumes NEW"),
      },
      annotations: READ_ONLY,
    },
    async (a) => {
      try {
        const res = await bol.get(`/retailer/commission/${enc(a.ean)}`, {
          query: { condition: a.condition, "unit-price": a.unit_price.toFixed(2) },
        });
        return ok({ commission: res.data, rateLimit: res.rateLimit });
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    "bol_list_competing_offers",
    {
      title: "Competing offers",
      description:
        "All offers on bol for one EAN, from every seller: offer id, retailer id, country, price including VAT, fulfilment method, condition, delivery dates and which one is the best offer (buy box). Use to compare the seller's price with competitors, per country.",
      inputSchema: {
        ean,
        country_code: z.enum(["NL", "BE"]).optional().describe("Only offers on sale in this country"),
        best_offer_only: z.boolean().default(false).describe("Only the best offer per country"),
        condition: z
          .enum(["ALL", "BAD", "MODERATE", "REASONABLE", "GOOD", "AS_NEW", "NEW", "REFURBISHED_A", "REFURBISHED_B", "REFURBISHED_C"])
          .optional()
          .describe("Condition filter; bol assumes NEW"),
        page: z.number().int().min(1).max(200).default(1).describe("Page number, 50 offers per page, at most page 200"),
      },
      annotations: READ_ONLY,
    },
    async (a) => {
      try {
        const refurbished = a.condition?.startsWith("REFURBISHED_") ? true : undefined;
        const res = await bol.get(`/retailer/products/${enc(a.ean)}/offers`, {
          query: {
            page: a.page,
            "country-code": a.country_code,
            "best-offer-only": a.best_offer_only,
            condition: a.condition,
            "include-refurbished-conditions": refurbished,
          },
        });
        return ok(paged("offers", res, a.page));
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    "bol_get_product_ratings",
    {
      title: "Product ratings",
      description:
        "How customers rated a product on bol: the number of ratings per star value, plus the calculated total and average. Use for 'how is this product reviewed'.",
      inputSchema: { ean },
      annotations: READ_ONLY,
    },
    async (a) => {
      try {
        const res = await bol.get(`/retailer/products/${enc(a.ean)}/ratings`);
        const ratings: Array<{ rating: number; count?: number }> = Array.isArray(res.data?.ratings) ? res.data.ratings : [];
        const total = ratings.reduce((s, r) => s + (r.count ?? 0), 0);
        const sum = ratings.reduce((s, r) => s + r.rating * (r.count ?? 0), 0);
        return ok({ ean: a.ean, ratings, totalRatings: total, average: total ? Math.round((sum / total) * 100) / 100 : null });
      } catch (e) {
        return fail(e);
      }
    },
  );

  // ===================== PROCESS STATUS =====================

  server.registerTool(
    "bol_get_process_status",
    {
      title: "Process status",
      description:
        "The state of a change bol processes in the background (shipment, cancellation, return handling): PENDING, SUCCESS, FAILURE or TIMEOUT, the entity id once it succeeded and the error message when it failed. Use after a write tool returned a processStatusId. bol keeps process statuses for one day.",
      inputSchema: { process_status_id: z.string().regex(/^[A-Za-z0-9-]+$/).describe("processStatusId from a write tool") },
      annotations: READ_ONLY,
    },
    async ({ process_status_id }) => {
      try {
        const res = await bol.get(`/shared/process-status/${enc(process_status_id)}`);
        return ok({ processStatus: res.data });
      } catch (e) {
        return fail(e);
      }
    },
  );

  // ===================== WRITE TOOLS (BOL_ALLOW_WRITE=1) =====================
  if (!bol.allowWrite) return;

  /** PATCH an offer (Offers API v11 answers 204 without a body), then read it back so the caller sees the result. */
  async function patchOffer(id: string, body: Record<string, unknown>) {
    await bol.request("PATCH", `/retailer/offers/${enc(id)}`, { version: 11, body });
    const after = await bol.get(`/retailer/offers/${enc(id)}`, { version: 11 });
    return ok({ updated: true, offer: after.data });
  }

  server.registerTool(
    "bol_update_offer_stock",
    {
      title: "Update offer stock",
      description:
        "Writes: sets the seller's own stock amount on one offer (FBR stock, not the stock in bol's warehouse). Takes effect on the live shop at once: at corrected stock 0 the offer goes offline. Returns the offer as it is after the change.",
      inputSchema: {
        offer_id: offerId,
        amount: z.number().int().min(0).describe("Units available in the seller's own warehouse"),
        managed_by_retailer: z
          .boolean()
          .optional()
          .describe("false = bol subtracts all open orders from the amount to get the corrected stock; true = bol only subtracts orders placed after this update. Leave out to keep the current setting."),
      },
      annotations: WRITE,
    },
    async (a) => {
      try {
        const stock: Record<string, unknown> = { amount: a.amount };
        if (a.managed_by_retailer !== undefined) stock.managedByRetailer = a.managed_by_retailer;
        return await patchOffer(a.offer_id, { stock });
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    "bol_update_offer_price",
    {
      title: "Update offer price",
      description:
        "Writes: replaces the price tiers of one offer. Prices are EUR including VAT and go live on bol at once, for the Netherlands and Belgium alike. Pass one tier with quantity 1 for a single price; add tiers with higher quantities and lower prices for volume discounts. Returns the offer as it is after the change.",
      inputSchema: {
        offer_id: offerId,
        bundle_prices: z
          .array(
            z.object({
              quantity: z.number().int().min(1).describe("Minimum quantity for this price; one tier must have quantity 1"),
              unit_price: z.number().min(1).max(9999).describe("Price per unit including VAT, in EUR"),
            }),
          )
          .min(1)
          .describe("Price tiers, in increasing quantity and decreasing price"),
      },
      annotations: WRITE,
    },
    async (a) => {
      try {
        const tiers = [...a.bundle_prices].sort((x, y) => x.quantity - y.quantity);
        if (tiers[0].quantity !== 1) return fail(new Error("One price tier must have quantity 1."));
        for (let i = 1; i < tiers.length; i++) {
          if (tiers[i].quantity === tiers[i - 1].quantity) return fail(new Error("Each price tier needs a different quantity."));
          if (tiers[i].unit_price >= tiers[i - 1].unit_price) {
            return fail(new Error("Prices must go down as the quantity goes up."));
          }
        }
        return await patchOffer(a.offer_id, {
          pricing: { bundlePrices: tiers.map((t) => ({ quantity: t.quantity, unitPrice: Math.round(t.unit_price * 100) / 100 })) },
        });
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    "bol_set_offer_on_hold",
    {
      title: "Pause or resume an offer",
      description:
        "Writes: puts one offer on hold (taken off the live shop without deleting it) or takes it off hold again. Returns the offer as it is after the change.",
      inputSchema: {
        offer_id: offerId,
        on_hold: z.boolean().describe("true = pause the offer, false = offer it for sale again"),
      },
      annotations: WRITE,
    },
    async (a) => {
      try {
        return await patchOffer(a.offer_id, { onHoldByRetailer: a.on_hold });
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    "bol_create_shipment",
    {
      title: "Confirm shipment of order items",
      description:
        "Writes: tells bol that order items were shipped. bol then informs the customer and marks the items as shipped; this cannot be undone through this server. Pass either the transporter code with the track and trace code of your own carrier, or the id of a shipping label bought through bol. All items must belong to the same order. Returns a processStatusId to follow with bol_get_process_status.",
      inputSchema: {
        order_items: z
          .array(
            z.object({
              order_item_id: z.string().regex(/^[A-Za-z0-9-]+$/).describe("Order item id from bol_get_order"),
              quantity: z.number().int().min(1).optional().describe("Units shipped; leave out to ship everything still open"),
            }),
          )
          .min(1)
          .max(100),
        transporter_code: z.string().regex(/^[A-Z0-9_-]+$/).optional().describe("bol transporter code of your carrier, e.g. TNT, BPOST_BE, DHL"),
        track_and_trace: z.string().max(100).optional().describe("Track and trace code of the parcel"),
        shipping_label_id: z.string().regex(/^[A-Za-z0-9-]+$/).optional().describe("Id of a shipping label bought through bol; do not combine with transporter_code"),
        shipment_reference: z.string().max(90).optional().describe("Your own reference for this shipment"),
      },
      annotations: WRITE_DESTRUCTIVE,
    },
    async (a) => {
      try {
        if (Boolean(a.shipping_label_id) === Boolean(a.transporter_code)) {
          return fail(new Error("Pass exactly one of transporter_code (own carrier) or shipping_label_id (label bought through bol)."));
        }
        if (a.shipping_label_id && a.track_and_trace) {
          return fail(new Error("track_and_trace belongs with transporter_code; a bol shipping label already carries its own code."));
        }
        const body: Record<string, unknown> = {
          orderItems: a.order_items.map((i) => (i.quantity === undefined ? { orderItemId: i.order_item_id } : { orderItemId: i.order_item_id, quantity: i.quantity })),
        };
        if (a.shipment_reference) body.shipmentReference = a.shipment_reference;
        if (a.shipping_label_id) body.shippingLabelId = a.shipping_label_id;
        if (a.transporter_code) {
          body.transport = a.track_and_trace
            ? { transporterCode: a.transporter_code, trackAndTrace: a.track_and_trace }
            : { transporterCode: a.transporter_code };
        }
        const res = await bol.request("POST", "/retailer/shipments", { body });
        return ok({ processStatus: res.data, note: ASYNC_NOTE });
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    "bol_cancel_order_item",
    {
      title: "Cancel an order item",
      description:
        "Writes: cancels one order item, either to confirm the customer's cancellation request or because the seller cannot deliver. The cancellation reaches the customer through bol and cannot be undone; cancellations by the seller are measured in the CANCELLATIONS performance indicator. Returns a processStatusId to follow with bol_get_process_status.",
      inputSchema: {
        order_item_id: z.string().regex(/^[A-Za-z0-9-]+$/).describe("Order item id from bol_get_order"),
        reason_code: z.enum(CANCELLATION_REASONS).describe("Why the item is cancelled; REQUESTED_BY_CUSTOMER when the customer asked for it"),
      },
      annotations: WRITE_DESTRUCTIVE,
    },
    async (a) => {
      try {
        const res = await bol.request("PUT", "/retailer/orders/cancellation", {
          body: { orderItems: [{ orderItemId: a.order_item_id, reasonCode: a.reason_code }] },
        });
        return ok({ processStatus: res.data, note: ASYNC_NOTE });
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    "bol_handle_return",
    {
      title: "Handle a return",
      description:
        "Writes: records how the seller handled one returned item (by RMA id): received, exchanged, repaired, refused because it does not meet the conditions, or customer keeps the product. The result decides what happens next for the customer, including a possible refund by bol, so treat it as a money-moving action. Returns a processStatusId to follow with bol_get_process_status.",
      inputSchema: {
        rma_id: z.string().regex(/^\d+$/).describe("RMA id of the return item, from bol_list_returns or bol_get_return"),
        handling_result: z.enum(HANDLING_RESULTS).describe("How the return was handled"),
        quantity_returned: z.number().int().min(1).max(9999).describe("Number of units this applies to"),
      },
      annotations: WRITE_DESTRUCTIVE,
    },
    async (a) => {
      try {
        const res = await bol.request("PUT", `/retailer/returns/${enc(a.rma_id)}`, {
          body: { handlingResult: a.handling_result, quantityReturned: a.quantity_returned },
        });
        return ok({ processStatus: res.data, note: ASYNC_NOTE });
      } catch (e) {
        return fail(e);
      }
    },
  );
}
