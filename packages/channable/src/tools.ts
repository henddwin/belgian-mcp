import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { ChannableClient, configFromEnv } from "./client.js";

export const SERVER_INFO = { name: "belgian-mcp-channable", version: "0.1.0" };

export const INSTRUCTIONS =
  "Access to one company's Channable order connections: marketplace orders (bol, Amazon, Zalando and others) that " +
  "Channable collects per project, returns, the stock updates sent, order statistics and the transporter codes. " +
  "Ids are numbers; every project tool takes project_id or uses CHANNABLE_PROJECT_ID. Dates are read as UTC. " +
  "Read-only unless the operator set CHANNABLE_ALLOW_WRITE=1; write tools then exist and their description starts with \"Writes:\". " +
  "Start with channable_check_connection if you are unsure the connection works.";

export const READ_TOOL_NAMES = [
  "channable_check_connection",
  "channable_list_orders",
  "channable_get_order",
  "channable_list_returns",
  "channable_get_return",
  "channable_list_stock_updates",
  "channable_get_order_statistics",
  "channable_list_transporters",
] as const;
export const WRITE_TOOL_NAMES = ["channable_ship_order", "channable_cancel_order", "channable_update_stock"] as const;
export const TOOL_NAMES = [...READ_TOOL_NAMES, ...WRITE_TOOL_NAMES] as const;

let shared: ChannableClient | null = null;
export function sharedChannableClient(): ChannableClient {
  if (!shared) shared = new ChannableClient(configFromEnv());
  return shared;
}

export function createServer(client: ChannableClient = sharedChannableClient()): McpServer {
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
const WRITE = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true } as const;
export const WRITE_DESTRUCTIVE = { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: true } as const;

const dateOrTime = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})?)?$/, "Use YYYY-MM-DD or an ISO 8601 date-time")
  .describe("Date YYYY-MM-DD or ISO 8601 date-time; Channable reads it as UTC");

const projectId = z.number().int().positive().optional().describe("Channable project id. Default: CHANNABLE_PROJECT_ID");
const limit = z.number().int().min(1).max(100).optional().describe("Results per page, 1 to 100 (documented maximum). Default 100.");
const offset = z.number().int().min(0).optional().describe("Skip this many results (documented offset paging). Default 0.");

// Enums copied from the OpenAPI document (schemas OrderStatus, ChannableReturnsStatus, ChannelName), 24 December 2026.
const ORDER_STATUSES = [
  "shipped",
  "not_shipped",
  "waiting",
  "cancelled",
  "processing",
  "pending_shipment",
  "pending_cancellation",
  "cancellation_request",
  "awaiting_confirmation",
  "partial",
  "manual",
] as const;
const RETURN_STATUSES = ["new", "accepted", "rejected", "repaired", "keeps", "exchanged", "cancelled", "manual", "processing"] as const;
const CHANNEL_NAMES = [
  "aliexpress", "allegro", "amazon", "arise", "beslist", "bol", "cdiscount", "channable_sandbox", "check24", "ebay", "fnac",
  "fruugo", "galaxus", "google_ucp", "homedeco", "idealo", "kaufland", "manomano", "miinto", "miinto_new", "mirakl_anwb",
  "mirakl_boulanger", "mirakl_but", "mirakl_carrefour", "mirakl_carrefour_fr", "mirakl_castorama", "mirakl_conforama",
  "mirakl_conrad", "mirakl_coolshop", "mirakl_darty", "mirakl_debenhams", "mirakl_decathlon", "mirakl_douglas",
  "mirakl_eprice", "mirakl_fonq", "mirakl_galeries_lafayette", "mirakl_home24", "mirakl_hornbach", "mirakl_inno",
  "mirakl_kruidvat", "mirakl_la_redoute", "mirakl_le_bhv_marais", "mirakl_leen_bakker", "mirakl_leroy_merlin",
  "mirakl_maisons_du_monde", "mirakl_manor", "mirakl_maxeda_brico", "mirakl_maxeda_praxis", "mirakl_mediamarkt",
  "mirakl_mediahuis", "mirakl_nextail", "mirakl_nocibe", "mirakl_obelink", "mirakl_pccomponentes", "mirakl_shop_apotheke",
  "mirakl_shop_apotheke_at", "mirakl_shop_apotheke_farmaline", "mirakl_shop_apotheke_redcare", "mirakl_showroomprive",
  "mirakl_sprinter", "mirakl_teract", "mirakl_vtwonen", "mirakl_worten", "otto", "rakuten", "real", "spartoo", "tiktok",
  "tiktok_us", "tobedressed", "v_and_d", "veepee", "walmart", "wayfair", "wish", "zalando",
] as const;

function page(body: any, key: string, off: number, lim: number) {
  const items: any[] = Array.isArray(body?.[key]) ? body[key] : [];
  // The reference examples show `total` as the number of results in this answer, not the grand total, so only a full
  // page means there may be more: then next_offset says where to continue.
  return { returned: items.length, total: body?.total ?? null, next_offset: items.length >= lim ? off + items.length : null };
}

export function registerTools(server: McpServer, client: ChannableClient) {
  // ===================== READ TOOLS =====================

  server.registerTool(
    "channable_check_connection",
    {
      title: "Check the Channable connection",
      description:
        "Fetches one order of the project (GET v2 orders with limit 1) to prove the token, company id and project id work, and returns " +
        "the order count and error count Channable reports plus whether write tools are on. Use first, or when a tool reports a 401 or 403.",
      inputSchema: { project_id: projectId },
      annotations: READ_ONLY,
    },
    async (a) => {
      try {
        const res = await client.request("GET", `${client.projectPath("v2", a.project_id)}/orders`, { query: { limit: 1 } });
        return ok({
          connected: true,
          company_id: client.config.companyId,
          project_id: client.project(a.project_id),
          total: res.body?.total ?? null,
          error_count: res.body?.error_count ?? null,
          writesEnabled: client.config.allowWrite,
        });
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    "channable_list_orders",
    {
      title: "List marketplace orders",
      description:
        "Lists the orders Channable collected from the marketplaces of one project, newest first (v2 endpoint), with id, channel_name, " +
        "channel_id (the marketplace order number), status_shipped, status_paid, created, and the order data: customer, billing and " +
        "shipping address, products and price (total, shipping, commission, currency). Filter by status, date, errors or a search term. " +
        "Use it for \"which bol orders are not shipped yet\" or \"what came in this week\".",
      inputSchema: {
        project_id: projectId,
        status: z.array(z.enum(ORDER_STATUSES)).optional().describe("Only orders with one of these statuses"),
        errors: z.boolean().optional().describe("true: only orders that have an error"),
        search: z.string().min(1).optional().describe("Free text search (order number, name, product)"),
        start_date: dateOrTime.optional().describe("Orders created on or after this moment (UTC)"),
        end_date: dateOrTime.optional().describe("Orders created up to this moment (UTC)"),
        last_modified_after: dateOrTime.optional().describe("Orders changed after this moment (UTC)"),
        last_modified_before: dateOrTime.optional().describe("Orders changed before this moment (UTC)"),
        limit,
        offset,
      },
      annotations: READ_ONLY,
    },
    async (a) => {
      try {
        const off = a.offset ?? 0;
        const res = await client.request("GET", `${client.projectPath("v2", a.project_id)}/orders`, {
          query: {
            status: a.status,
            errors: a.errors,
            search: a.search,
            start_date: a.start_date,
            end_date: a.end_date,
            last_modified_after: a.last_modified_after,
            last_modified_before: a.last_modified_before,
            limit: a.limit,
            offset: a.offset,
          },
        });
        return ok({ orders: res.body?.orders ?? [], error_count: res.body?.error_count ?? null, ...page(res.body, "orders", off, a.limit ?? 100) });
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    "channable_get_order",
    {
      title: "Get one order with its events",
      description:
        "Returns one Channable order by its Channable id (v2 endpoint): the full order (addresses, products with their " +
        "channable_order_item_id, " +
        "price, status_shipped, fulfillments) and its events log (for example \"Order sent to Lightspeed\"). Use it before shipping or " +
        "cancelling, to see the order item ids, or to explain why an order has an error.",
      inputSchema: { project_id: projectId, order_id: z.number().int().positive().describe("Channable order id (the id field, not the marketplace number)") },
      annotations: READ_ONLY,
    },
    async (a) => {
      try {
        const res = await client.request("GET", `${client.projectPath("v2", a.project_id)}/orders/${a.order_id}`);
        return ok({ order: res.body?.order ?? null, events: res.body?.events ?? [] });
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    "channable_list_returns",
    {
      title: "List returns",
      description:
        "Lists the returns marketplaces reported for one project, newest first, with id, channel_name, channel_id, status (new, " +
        "accepted, rejected and so on), the returned item (gtin, quantity, reason) and the customer, plus the project's order " +
        "connections. Use it for \"which returns are still new\" or \"why do customers send this product back\".",
      inputSchema: {
        project_id: projectId,
        status: z.enum(RETURN_STATUSES).optional().describe("Only returns with this status"),
        errors: z.boolean().optional().describe("true: only returns that have an error"),
        search: z.string().min(1).optional().describe("Free text search"),
        start_date: dateOrTime.optional().describe("Returns created on or after this moment (UTC)"),
        end_date: dateOrTime.optional().describe("Returns created up to this moment (UTC)"),
        last_modified_after: dateOrTime.optional().describe("Returns changed after this moment (UTC)"),
        last_modified_before: dateOrTime.optional().describe("Returns changed before this moment (UTC)"),
        limit,
        offset,
      },
      annotations: READ_ONLY,
    },
    async (a) => {
      try {
        const off = a.offset ?? 0;
        const res = await client.request("GET", `${client.projectPath("v1", a.project_id)}/returns`, {
          query: {
            status: a.status,
            errors: a.errors,
            search: a.search,
            start_date: a.start_date,
            end_date: a.end_date,
            last_modified_after: a.last_modified_after,
            last_modified_before: a.last_modified_before,
            limit: a.limit,
            offset: a.offset,
          },
        });
        return ok({
          returns: res.body?.returns ?? [],
          channels: res.body?.channels ?? [],
          error_count: res.body?.error_count ?? null,
          ...page(res.body, "returns", off, a.limit ?? 100),
        });
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    "channable_get_return",
    {
      title: "Get one return",
      description:
        "Returns one Channable return by its id: status, marketplace (channel_name, channel_id), the returned item with gtin, quantity " +
        "and the customer's reason and comment, the customer address and the log. Use it when the user asks about a specific return.",
      inputSchema: { project_id: projectId, return_id: z.number().int().positive().describe("Channable return id") },
      annotations: READ_ONLY,
    },
    async (a) => {
      try {
        const res = await client.request("GET", `${client.projectPath("v1", a.project_id)}/returns/${a.return_id}`);
        return ok({ return: res.body?.return ?? null });
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    "channable_list_stock_updates",
    {
      title: "List stock updates sent",
      description:
        "Lists the stock updates (Channable calls them offers) that were posted for one project, newest first, with the item id, gtin, " +
        "title, the stock value sent and when. These are the entries under Orders > Product updates in Channable. Use it to check " +
        "which stock level was last pushed to the marketplaces for a product.",
      inputSchema: {
        project_id: projectId,
        search: z.string().min(1).optional().describe("Free text search (item id, gtin, title)"),
        start_date: dateOrTime.optional().describe("Updates created on or after this moment (UTC)"),
        end_date: dateOrTime.optional().describe("Updates created up to this moment (UTC)"),
        last_modified_after: dateOrTime.optional().describe("Updates changed after this moment (UTC)"),
        last_modified_before: dateOrTime.optional().describe("Updates changed before this moment (UTC)"),
        limit,
        offset,
      },
      annotations: READ_ONLY,
    },
    async (a) => {
      try {
        const off = a.offset ?? 0;
        const res = await client.request("GET", `${client.projectPath("v1", a.project_id)}/offers`, {
          query: {
            search: a.search,
            start_date: a.start_date,
            end_date: a.end_date,
            last_modified_after: a.last_modified_after,
            last_modified_before: a.last_modified_before,
            limit: a.limit,
            offset: a.offset,
          },
        });
        return ok({ stock_updates: res.body?.offers ?? [], ...page(res.body, "offers", off, a.limit ?? 100) });
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    "channable_get_order_statistics",
    {
      title: "Order statistics per marketplace",
      description:
        "Returns order statistics of one project for a period: per order connection the total orders, ordered products, revenue, " +
        "shipping costs and marketplace commission with currency and daily points, plus totals over all connections. Amounts come back " +
        "as decimal strings. Use it for \"how much did we sell on bol this month and what did commission cost\".",
      inputSchema: {
        project_id: projectId,
        start_date: dateOrTime.optional().describe("Start of the period (UTC)"),
        end_date: dateOrTime.optional().describe("End of the period (UTC)"),
      },
      annotations: READ_ONLY,
    },
    async (a) => {
      try {
        const res = await client.request("GET", `${client.projectPath("v1", a.project_id)}/statistics/orders`, {
          query: { start_date: a.start_date, end_date: a.end_date },
        });
        return ok({ order_statistics: res.body?.order_statistics ?? [], total: res.body?.total ?? null });
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    "channable_list_transporters",
    {
      title: "List transporter codes",
      description:
        "Without channel: returns every standard Channable transporter code and label (for example POSTNL, BPOST), the codes a shipment " +
        "update must use. With channel (for example bol): returns the transporter labels and countries that marketplace accepts. Use it " +
        "before channable_ship_order to pick a valid transporter code.",
      inputSchema: { channel: z.enum(CHANNEL_NAMES).optional().describe("Marketplace name, e.g. bol, amazon, zalando") },
      annotations: READ_ONLY,
    },
    async (a) => {
      try {
        if (a.channel) {
          const res = await client.request("GET", `/v1/transporters/channel/${a.channel}`);
          return ok({ channel: a.channel, transporters: res.body?.transporters ?? [] });
        }
        const res = await client.request("GET", "/v1/transporters/all");
        const transporters: any[] = res.body?.transporters ?? [];
        return ok({ transporters, returned: transporters.length });
      } catch (e) {
        return fail(e);
      }
    },
  );

  // ===================== WRITE TOOLS =====================

  if (client.config.allowWrite) {
    server.registerTool(
      "channable_ship_order",
      {
        title: "Mark an order as shipped",
        description:
          "Writes: marks a Channable order (or some of its items) as shipped with a transporter code and track and trace code; Channable " +
          "then sends the shipment to the marketplace, which usually notifies the buyer. It cannot be taken back from here. Only call it " +
          "after the user confirmed the order, the items and the tracking code.",
        inputSchema: {
          project_id: projectId,
          order_id: z.number().int().positive().describe("Channable order id"),
          transporter: z.string().min(1).describe("Standard Channable transporter code from channable_list_transporters, e.g. POSTNL or BPOST"),
          tracking_code: z.string().min(1).describe("Track and trace code"),
          order_item_ids: z
            .array(z.number().int().positive())
            .optional()
            .describe("products[].channable_order_item_id values for a partial shipment. Leave out to ship the whole order."),
          return_tracking_code: z.string().optional().describe("Return label tracking code, when the marketplace wants one"),
          return_transporter: z.string().optional().describe("Transporter code of the return label"),
          delivery_bill_id: z.string().optional().describe("Delivery bill id, when the marketplace asks for one"),
        },
        annotations: WRITE,
      },
      async (a) => {
        try {
          const json: Record<string, unknown> = { tracking_code: a.tracking_code, transporter: a.transporter };
          if (a.order_item_ids) json.order_item_ids = a.order_item_ids;
          if (a.return_tracking_code) json.return_tracking_code = a.return_tracking_code;
          if (a.return_transporter) json.return_transporter = a.return_transporter;
          if (a.delivery_bill_id) json.delivery_bill_id = a.delivery_bill_id;
          const res = await client.request("POST", `${client.projectPath("v1", a.project_id)}/orders/${a.order_id}/shipment`, { json });
          return ok({ result: res.body });
        } catch (e) {
          return fail(e);
        }
      },
    );

    server.registerTool(
      "channable_cancel_order",
      {
        title: "Cancel an order",
        description:
          "Writes: cancels a Channable order (or some of its items) as the seller; Channable sends the cancellation to the marketplace, " +
          "the buyer does not get the goods and is refunded by the marketplace. It cannot be undone. Amazon, Cdiscount and Spartoo do not " +
          "accept partial cancellations. Only call it after the user explicitly confirmed the cancellation.",
        inputSchema: {
          project_id: projectId,
          order_id: z.number().int().positive().describe("Channable order id"),
          order_item_ids: z
            .array(z.number().int().positive())
            .optional()
            .describe("products[].channable_order_item_id values for a partial cancellation. Leave out to cancel the whole order."),
        },
        annotations: WRITE_DESTRUCTIVE,
      },
      async (a) => {
        try {
          const json = a.order_item_ids ? { order_item_ids: a.order_item_ids } : {};
          const res = await client.request("POST", `${client.projectPath("v1", a.project_id)}/orders/${a.order_id}/cancel`, { json });
          return ok({ result: res.body });
        } catch (e) {
          return fail(e);
        }
      },
    );

    server.registerTool(
      "channable_update_stock",
      {
        title: "Push new stock levels",
        description:
          "Writes: sends new absolute stock values (not a difference) for up to 50 items; Channable pushes them to every marketplace of " +
          "the project, so a 0 takes the product offline there. Only call it after the user confirmed the item ids and the new stock.",
        inputSchema: {
          project_id: projectId,
          items: z
            .array(
              z.object({
                id: z.string().min(1).describe("Item id as known in Channable"),
                stock: z.number().int().min(0).describe("The whole new stock value, not a delta"),
                gtin: z.string().optional().describe("GTIN / EAN, for display only"),
                title: z.string().optional().describe("Title, for display only"),
              }),
            )
            .min(1)
            .max(50)
            .describe("1 to 50 items (documented maximum)"),
        },
        annotations: WRITE,
      },
      async (a) => {
        try {
          const res = await client.request("POST", `${client.projectPath("v1", a.project_id)}/stock_updates`, { json: a.items });
          return ok({ status: res.status, result: res.body });
        } catch (e) {
          return fail(e);
        }
      },
    );
  }
}
