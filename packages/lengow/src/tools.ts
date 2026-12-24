import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { LengowClient, configFromEnv } from "./client.js";

export const SERVER_INFO = { name: "belgian-mcp-lengow", version: "0.1.0" };

export const INSTRUCTIONS =
  "Access to one Lengow account (marketplace and feed management): the orders Lengow imported from marketplaces such as " +
  "Amazon, bol, Zalando or Cdiscount, the actions sent on them, what each marketplace allows, and the product catalogues. " +
  "Amounts are in the account currency unless an order says otherwise; dates are ISO 8601 in UTC. " +
  "Read-only unless the operator set LENGOW_ALLOW_WRITE=1; write tools then exist and their description starts with \"Writes:\". " +
  "Start with lengow_get_session if you are unsure the connection works.";

export const READ_TOOL_NAMES = [
  "lengow_get_session",
  "lengow_get_rate_limits",
  "lengow_list_orders",
  "lengow_get_order",
  "lengow_list_order_actions",
  "lengow_list_marketplaces",
  "lengow_list_catalogues",
  "lengow_get_catalogue",
  "lengow_list_catalogue_products",
  "lengow_get_catalogue_product",
] as const;
export const WRITE_TOOL_NAMES = ["lengow_send_order_action"] as const;
export const TOOL_NAMES = [...READ_TOOL_NAMES, ...WRITE_TOOL_NAMES] as const;

let shared: LengowClient | null = null;
export function sharedLengowClient(): LengowClient {
  if (!shared) shared = new LengowClient(configFromEnv());
  return shared;
}

export function createServer(client: LengowClient = sharedLengowClient()): McpServer {
  const server = new McpServer(SERVER_INFO, { instructions: INSTRUCTIONS });
  registerTools(server, client);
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
// Refusing or cancelling an order cannot be undone. An identical pending action is not saved twice (documented).
export const WRITE_DESTRUCTIVE = { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: true } as const;

const dateTime = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?)?$/, "Use ISO 8601, e.g. 2026-12-01 or 2026-12-01T00:00:00Z")
  .describe("ISO 8601 date or date-time, e.g. 2026-12-01T00:00:00Z");

/** The lengow_status values listed in "List of order statuses" in the API reference. */
export const LENGOW_STATUSES = [
  "new",
  "waiting_acceptance",
  "refused",
  "accepted",
  "waiting_shipment",
  "shipped",
  "closed",
  "canceled",
  "refunding",
  "refunded",
  "partial_refunded",
  "pickup_to_prepare",
  "to_pickup",
  "pickup_completed",
  "pickup_canceled",
  "to_refund",
] as const;

const statusList = z.array(z.enum(LENGOW_STATUSES)).min(1).optional();

/** The paged list may come as a flat array or, as in one reference sample, an array of arrays. */
function flatResults(body: any): any[] {
  const r = Array.isArray(body?.results) ? body.results : [];
  return r.flatMap((x: any) => (Array.isArray(x) ? x : [x]));
}

/** A compact order row without names, addresses or contact details. */
function summarizeOrder(o: any) {
  const packages: any[] = Array.isArray(o?.packages) ? o.packages : [];
  const lines = packages.flatMap((p) => (Array.isArray(p?.cart) ? p.cart : []));
  return {
    marketplace: o?.marketplace ?? null,
    marketplace_order_id: o?.marketplace_order_id ?? null,
    merchant_order_id: o?.merchant_order_id ?? null,
    lengow_status: o?.lengow_status ?? null,
    marketplace_status: o?.marketplace_status ?? null,
    marketplace_order_date: o?.marketplace_order_date ?? null,
    imported_at: o?.imported_at ?? null,
    updated_at: o?.updated_at ?? null,
    total_order: o?.total_order ?? null,
    total_tax: o?.total_tax ?? null,
    shipping: o?.shipping ?? null,
    commission: o?.commission ?? null,
    currency: o?.currency?.iso_a3 ?? null,
    delivery_country: packages[0]?.delivery?.common_country_iso_a2 ?? null,
    lines: lines.map((l) => ({
      marketplace_order_line_id: l?.marketplace_order_line_id ?? null,
      marketplace_product_id: l?.marketplace_product_id ?? null,
      // The help centre samples carry merchant_product_id {field, id}; the reference's line schema has product_id_value.
      merchant_product_id: l?.merchant_product_id?.id ?? l?.product_id_value ?? null,
      title: l?.title ?? null,
      quantity: l?.quantity ?? null,
      amount: l?.amount ?? null,
      lengow_status: l?.lengow_status ?? null,
    })),
  };
}

export function registerTools(server: McpServer, client: LengowClient) {
  // ===================== READ TOOLS =====================

  server.registerTool(
    "lengow_get_session",
    {
      title: "Check the Lengow connection",
      description:
        "Logs in with the Lengow API keys and calls GET /me. Returns the account_id the keys belong to, when the session token expires, " +
        "the API host and whether write tools are enabled. Use first to test the setup, or when another tool reports an authentication problem.",
      inputSchema: {},
      annotations: READ_ONLY,
    },
    async () => {
      try {
        const res = await client.request("GET", "/me");
        return ok({
          connected: true,
          account_id: res.body?.account_id ?? (await client.accountId()),
          expire_at: res.body?.expire_at ?? null,
          apiUrl: client.config.apiUrl,
          writesEnabled: client.config.allowWrite,
        });
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    "lengow_get_rate_limits",
    {
      title: "Lengow rate limits",
      description:
        "Returns Lengow's rate limits for this login and what is left of them (GET /rate-limits): account and login quotas with remaining " +
        "requests and retry_after seconds, and per-route limits such as GET /orders. Use when a tool reported HTTP 429 or before a large sweep.",
      inputSchema: {},
      annotations: READ_ONLY,
    },
    async () => {
      try {
        const res = await client.request("GET", "/rate-limits");
        return ok(res.body);
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    "lengow_list_orders",
    {
      title: "List marketplace orders",
      description:
        "Lists the marketplace orders Lengow imported for this account (GET /v3.0/orders/), up to 100 per page, as compact rows: marketplace, " +
        "marketplace and merchant order ids, Lengow and marketplace status, order date, totals, currency, delivery country and the order lines. " +
        "Names and addresses are left out; use lengow_get_order for the full order. Filter by Lengow status, marketplace or date range, e.g. " +
        "\"which orders still wait for shipment\" is lengow_status [waiting_shipment]. Pass the returned next_page to read further.",
      inputSchema: {
        lengow_status: statusList.describe("Only orders in one of these Lengow statuses"),
        marketplace: z.string().min(1).optional().describe("Marketplace code, e.g. amazon_fr or bol (codes come from lengow_list_marketplaces)"),
        order_date_from: dateTime.optional().describe("Only orders placed on the marketplace at or after this moment"),
        order_date_to: dateTime.optional().describe("Only orders placed on the marketplace at or before this moment"),
        updated_from: dateTime.optional().describe("Only orders updated at or after this moment"),
        updated_to: dateTime.optional().describe("Only orders updated at or before this moment"),
        imported_from: dateTime.optional().describe("Only orders imported into Lengow at or after this moment"),
        imported_to: dateTime.optional().describe("Only orders imported into Lengow at or before this moment"),
        search: z.string().min(1).optional().describe("Free search term, passed to Lengow as search"),
        set_currency: z.string().regex(/^[A-Z]{3}$/).optional().describe("Convert amounts to this ISO 4217 currency, e.g. EUR"),
        page: z.number().int().min(1).optional().describe("Page number, starting at 1"),
        page_size: z.number().int().min(1).max(100).optional().describe("Orders per page, max 100 (documented maximum). Default 50."),
      },
      annotations: READ_ONLY,
    },
    async (a) => {
      try {
        const account_id = await client.accountId();
        const page = a.page ?? 1;
        const res = await client.request("GET", "/v3.0/orders/", {
          query: {
            account_id,
            lengow_status: a.lengow_status?.join(","),
            marketplace: a.marketplace,
            marketplace_order_date_from: a.order_date_from,
            marketplace_order_date_to: a.order_date_to,
            updated_from: a.updated_from,
            updated_to: a.updated_to,
            imported_from: a.imported_from,
            imported_to: a.imported_to,
            search: a.search,
            set_currency: a.set_currency,
            page,
            page_size: a.page_size ?? 50,
          },
        });
        const orders = flatResults(res.body).map(summarizeOrder);
        return ok({
          account_id,
          count: res.body?.count ?? null,
          returned: orders.length,
          next_page: res.body?.next ? page + 1 : null,
          orders,
        });
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    "lengow_get_order",
    {
      title: "Get one order in full",
      description:
        "Returns the full Lengow record of one order by its marketplace order id (GET /v3.0/orders/?marketplace_order_id=...): packages and " +
        "lines, delivery and billing address, trackings, payments, documents and order_meta. Pass the marketplace code too when the same id " +
        "could exist on two marketplaces. Contains customer personal data: show only what the user needs.",
      inputSchema: {
        marketplace_order_id: z.string().min(1).describe("The order id on the marketplace, e.g. 2020.111.123456789"),
        marketplace: z.string().min(1).optional().describe("Marketplace code, e.g. laredoute"),
      },
      annotations: READ_ONLY,
    },
    async (a) => {
      try {
        const account_id = await client.accountId();
        const res = await client.request("GET", "/v3.0/orders/", {
          query: { account_id, marketplace_order_id: a.marketplace_order_id, marketplace: a.marketplace },
        });
        const orders = flatResults(res.body);
        if (orders.length === 0) {
          return fail(new Error(`Lengow has no order ${a.marketplace_order_id}${a.marketplace ? ` on ${a.marketplace}` : ""} in account ${account_id}.`));
        }
        return ok({ account_id, found: orders.length, orders });
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    "lengow_list_order_actions",
    {
      title: "List actions sent on orders",
      description:
        "Lists the actions sent on orders (accept, refuse, ship, cancel, refund and others) with GET /v3.0/orders/actions/, newest first, up to " +
        "100 per page. Each has queued, processed and errors: processed true means the marketplace accepted it; queued false with processed " +
        "false means it failed and errors says why. Use to answer \"did my shipment confirmation reach Amazon\".",
      inputSchema: {
        marketplace_order_id: z.string().min(1).optional().describe("Only actions on this marketplace order id"),
        marketplace: z.string().min(1).optional().describe("Marketplace code, e.g. amazon_fr"),
        action_type: z.string().min(1).optional().describe("Action type, e.g. ship, accept, refuse, cancel, refund"),
        id: z.number().int().positive().optional().describe("One action by its Lengow id (returned when it was sent)"),
        processed: z.boolean().optional().describe("true: accepted by the marketplace; false: not (yet) accepted"),
        queued: z.boolean().optional().describe("true: Lengow still tries to send it; false: final"),
        tracking_number: z.string().min(1).optional().describe("Only actions with this tracking number"),
        created_from: dateTime.optional().describe("Only actions created at or after this moment"),
        created_to: dateTime.optional().describe("Only actions created at or before this moment"),
        updated_from: dateTime.optional().describe("Only actions updated at or after this moment"),
        updated_to: dateTime.optional().describe("Only actions updated at or before this moment"),
        page: z.number().int().min(1).optional().describe("Page number, starting at 1"),
        page_size: z.number().int().min(1).max(100).optional().describe("Actions per page, max 100 (documented maximum). Default 50."),
      },
      annotations: READ_ONLY,
    },
    async (a) => {
      try {
        const account_id = await client.accountId();
        const page = a.page ?? 1;
        const res = await client.request("GET", "/v3.0/orders/actions/", {
          query: {
            account_id,
            marketplace_order_id: a.marketplace_order_id,
            marketplace: a.marketplace,
            action_type: a.action_type,
            id: a.id,
            processed: a.processed,
            queued: a.queued,
            tracking_number: a.tracking_number,
            created_from: a.created_from,
            created_to: a.created_to,
            updated_from: a.updated_from,
            updated_to: a.updated_to,
            page,
            page_size: a.page_size ?? 50,
          },
        });
        const actions = flatResults(res.body);
        return ok({ account_id, count: res.body?.count ?? null, returned: actions.length, next_page: res.body?.next ? page + 1 : null, actions });
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    "lengow_list_marketplaces",
    {
      title: "Marketplaces and their order rules",
      description:
        "Returns what Lengow knows about each marketplace (GET /v3.1/marketplaces/): name, country, the order statuses, the allowed order " +
        "actions with their required and optional arguments and valid carriers, and feed_ids, the active feeds this account has there. " +
        "Without a marketplace code it returns a short row per marketplace; pass one code for the full rules before sending an action.",
      inputSchema: {
        marketplace: z.string().min(1).optional().describe("One marketplace code, e.g. bol or amazon_fr, for its full rules"),
        only_with_feeds: z
          .boolean()
          .optional()
          .describe("Short list only: keep the marketplaces where this account has at least one active feed. Default false."),
      },
      annotations: READ_ONLY,
    },
    async (a) => {
      try {
        const account_id = await client.accountId();
        const res = await client.request("GET", "/v3.1/marketplaces/", { query: { account_id, marketplace: a.marketplace } });
        const body = res.body && typeof res.body === "object" ? res.body : {};
        if (a.marketplace) {
          if (!(a.marketplace in body)) return fail(new Error(`Lengow does not know the marketplace code ${a.marketplace}.`));
          return ok({ account_id, code: a.marketplace, marketplace: body[a.marketplace] });
        }
        let rows = Object.entries(body).map(([code, m]: [string, any]) => ({
          code,
          name: m?.name ?? null,
          country_iso_a2: m?.country_iso_a2 ?? null,
          feed_ids: Array.isArray(m?.feed_ids) ? m.feed_ids : [],
          actions: m?.orders?.actions && typeof m.orders.actions === "object" ? Object.keys(m.orders.actions) : [],
        }));
        if (a.only_with_feeds) rows = rows.filter((r) => r.feed_ids.length > 0);
        return ok({ account_id, returned: rows.length, marketplaces: rows });
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    "lengow_list_catalogues",
    {
      title: "List product catalogues",
      description:
        "Lists the product catalogues of the account (GET /v1.0/catalogues), with catalogue_id, name, status, role (main_source or " +
        "additional_source), product_id_key and how many channels use it, up to 100 per page. Use to find the catalogue_id for the product tools.",
      inputSchema: {
        page: z.number().int().min(1).optional().describe("Page number, starting at 1"),
        limit: z.number().int().min(1).max(100).optional().describe("Catalogues per page, max 100 (documented maximum). Default 20."),
      },
      annotations: READ_ONLY,
    },
    async (a) => {
      try {
        const account_id = await client.accountId();
        const res = await client.request("GET", "/v1.0/catalogues", { query: { account_id, page: a.page, limit: a.limit } });
        const page = res.body?.page ?? a.page ?? 1;
        return ok({ account_id, total: res.body?.total ?? null, page, next_page: res.body?.next ? page + 1 : null, catalogues: res.body?.data ?? [] });
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    "lengow_get_catalogue",
    {
      title: "Get one catalogue",
      description:
        "Returns one catalogue's metadata (GET /v1.0/catalogues/{catalogue_id}): name, status, source, product_id_key, products_count, " +
        "additional sources, and when it was created, updated and last indexed. Use to check how many products Lengow holds and how fresh they are.",
      inputSchema: { catalogue_id: z.number().int().positive().describe("Catalogue id from lengow_list_catalogues") },
      annotations: READ_ONLY,
    },
    async (a) => {
      try {
        const account_id = await client.accountId();
        const res = await client.request("GET", `/v1.0/catalogues/${a.catalogue_id}`, { query: { account_id } });
        return ok({ account_id, catalogue: res.body });
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    "lengow_list_catalogue_products",
    {
      title: "List products in a catalogue",
      description:
        "Lists the products of one catalogue (GET /v1.0/catalogues/{catalogue_id}/products), up to 100 per page, each with its " +
        "product_id_value and all its attributes (title, price, stock and whatever the source sends). Use to check what Lengow sends to channels.",
      inputSchema: {
        catalogue_id: z.number().int().positive().describe("Catalogue id from lengow_list_catalogues"),
        page: z.number().int().min(1).optional().describe("Page number, starting at 1"),
        limit: z.number().int().min(1).max(100).optional().describe("Products per page, max 100 (documented maximum). Default 20."),
      },
      annotations: READ_ONLY,
    },
    async (a) => {
      try {
        const account_id = await client.accountId();
        const res = await client.request("GET", `/v1.0/catalogues/${a.catalogue_id}/products`, { query: { account_id, page: a.page, limit: a.limit } });
        const page = res.body?.page ?? a.page ?? 1;
        const products: any[] = Array.isArray(res.body?.data) ? res.body.data : [];
        const total = typeof res.body?.total === "number" ? res.body.total : null;
        const limit = res.body?.limit ?? a.limit ?? 20;
        const more = res.body?.next ? true : total !== null ? page * limit < total : false;
        return ok({ account_id, catalogue_id: a.catalogue_id, total, page, next_page: more ? page + 1 : null, returned: products.length, products });
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    "lengow_get_catalogue_product",
    {
      title: "Get one product",
      description:
        "Returns all attributes of one product in a catalogue (GET /v1.0/catalogues/{catalogue_id}/products/{product_id_value}). The id is " +
        "the value of the catalogue's product_id_key, e.g. the SKU. Use to check one product's price, stock or title as Lengow holds it.",
      inputSchema: {
        catalogue_id: z.number().int().positive().describe("Catalogue id from lengow_list_catalogues"),
        product_id_value: z.string().min(1).describe("The product identifier value, e.g. the SKU ABC123"),
      },
      annotations: READ_ONLY,
    },
    async (a) => {
      try {
        const account_id = await client.accountId();
        const res = await client.request("GET", `/v1.0/catalogues/${a.catalogue_id}/products/${encodeURIComponent(a.product_id_value)}`, {
          query: { account_id },
        });
        return ok({ account_id, catalogue_id: a.catalogue_id, product_id_value: a.product_id_value, product: res.body });
      } catch (e) {
        return fail(e);
      }
    },
  );

  // ===================== WRITE TOOLS =====================
  // Registered only with LENGOW_ALLOW_WRITE=1.

  if (client.config.allowWrite) {
    const CORE = new Set([
      "account_id",
      "marketplace",
      "marketplace_order_id",
      "action_type",
      "line",
      "carrier",
      "carrier_name",
      "custom_carrier",
      "tracking_number",
      "tracking_url",
      "shipping_date",
      "reason",
      "comment",
    ]);
    server.registerTool(
      "lengow_send_order_action",
      {
        title: "Send an action on an order",
        description:
          "Writes: sends accept, refuse, ship or cancel on one order or one order line to the marketplace through Lengow " +
          "(POST /v3.0/orders/actions/). The marketplace acts on it: ship passes the carrier and tracking number on, refuse and cancel cannot " +
          "be undone, and a cancelled order can then be refunded. Check the marketplace's required arguments with lengow_list_marketplaces " +
          "first, confirm with the user, then follow the returned action id with lengow_list_order_actions. Refunds are not offered here.",
        inputSchema: {
          marketplace: z.string().min(1).describe("Marketplace code of the order, e.g. bol"),
          marketplace_order_id: z.string().min(1).describe("The order id on the marketplace"),
          action_type: z.enum(["accept", "refuse", "ship", "cancel"]).describe("The action. Refund and label purchase are left out on purpose."),
          line: z.string().min(1).optional().describe("Marketplace order line id, to act on one line only"),
          carrier: z.string().min(1).optional().describe("Carrier code, from the marketplace's valid carriers"),
          carrier_name: z.string().min(1).optional().describe("Carrier name"),
          custom_carrier: z.string().min(1).optional().describe("Carrier not in the marketplace's list"),
          tracking_number: z.string().min(1).optional().describe("Tracking number of the shipment"),
          tracking_url: z.string().url().optional().describe("Tracking URL of the shipment"),
          shipping_date: dateTime.optional().describe("When the order was shipped"),
          reason: z.string().min(1).optional().describe("Reason code; the marketplace defines the allowed values"),
          comment: z.string().min(1).optional().describe("Free comment for the marketplace"),
          extra: z
            .record(z.string())
            .optional()
            .describe("Other documented action arguments the marketplace requires (see lengow_list_marketplaces), as strings, e.g. {\"weight\": \"1.2\"}"),
        },
        annotations: WRITE_DESTRUCTIVE,
      },
      async (a) => {
        try {
          const extra = a.extra ?? {};
          for (const k of Object.keys(extra)) {
            if (CORE.has(k)) return fail(new Error(`Pass ${k} as its own argument, not in extra.`));
            if (/^refund|^pickup_|^proof_/.test(k)) return fail(new Error(`Refused: ${k} belongs to an action this server does not send.`));
          }
          const account_id = await client.accountId();
          const body: Record<string, unknown> = {
            account_id,
            marketplace: a.marketplace,
            marketplace_order_id: a.marketplace_order_id,
            action_type: a.action_type,
          };
          for (const k of ["line", "carrier", "carrier_name", "custom_carrier", "tracking_number", "tracking_url", "shipping_date", "reason", "comment"] as const) {
            if (a[k] !== undefined) body[k] = a[k];
          }
          Object.assign(body, extra);
          const res = await client.request("POST", "/v3.0/orders/actions/", { json: body });
          return ok({
            action: res.body,
            note: "Lengow sends the action to the marketplace in the background. Poll lengow_list_order_actions with this id until queued is false.",
          });
        } catch (e) {
          return fail(e);
        }
      },
    );
  }
}
