import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { TicketmaticClient, TicketmaticError, configFromEnv } from "./client.js";

export const SERVER_INFO = { name: "belgian-mcp-ticketmatic", version: "0.1.0" };

export const INSTRUCTIONS =
  "Access to one Ticketmatic account (a venue, festival or cultural organisation selling tickets): its events with " +
  "availability, orders, contacts (ticket buyers), sales channels, ticket statistics, and read-only SQL on Ticketmatic's " +
  "public data model. Amounts are in the account currency (EUR in Belgium) with a decimal point. Timestamps are " +
  "\"YYYY-MM-DD hh:mm:ss\". Read-only unless the operator set TICKETMATIC_ALLOW_WRITE=1; write tools then exist and " +
  "their description starts with \"Writes:\". Start with ticketmatic_get_account if you are unsure the connection works.";

export const READ_TOOL_NAMES = [
  "ticketmatic_get_account",
  "ticketmatic_list_events",
  "ticketmatic_get_event",
  "ticketmatic_list_event_tickets",
  "ticketmatic_list_orders",
  "ticketmatic_get_order",
  "ticketmatic_get_order_logs",
  "ticketmatic_list_contacts",
  "ticketmatic_get_contact",
  "ticketmatic_list_sales_channels",
  "ticketmatic_get_ticket_statistics",
  "ticketmatic_run_query",
] as const;
export const WRITE_TOOL_NAMES = ["ticketmatic_add_contact_remark", "ticketmatic_send_order_tickets_email"] as const;
export const TOOL_NAMES = [...READ_TOOL_NAMES, ...WRITE_TOOL_NAMES] as const;

// One client per process for stdio and self-hosted HTTP. The hosted adapter never uses this; it builds its own.
let shared: TicketmaticClient | null = null;
export function sharedTicketmaticClient(): TicketmaticClient {
  if (!shared) shared = new TicketmaticClient(configFromEnv());
  return shared;
}

export function createServer(client: TicketmaticClient = sharedTicketmaticClient()): McpServer {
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

/** The documented timestamp format for lastupdatesince and similar parameters. */
const tmTimestamp = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}( \d{2}:\d{2}:\d{2})?$/, 'Use "YYYY-MM-DD" or "YYYY-MM-DD hh:mm:ss"')
  .transform((v) => (v.length === 10 ? `${v} 00:00:00` : v));
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD");
const id = z.number().int().positive();
const limit = z.number().int().min(1).max(1000).optional();
const offset = z.number().int().min(0).optional();
const sqlFilter = z
  .string()
  .min(1)
  .max(2000)
  .optional();

// Documented values: Event type page (currentstatus), OrderFilter / Order (status, paymentstatus, deliverystatus).
const EVENT_STATUS = { draft: 19001, active: 19002, closed: 19003 } as const;
const ORDER_STATUS = { unconfirmed: 21001, confirmed: 21002, archived: 21003 } as const;
const EVENT_STATUS_NAMES: Record<number, string> = { 19001: "draft", 19002: "active", 19003: "closed" };
const PAYMENT_STATUS_NAMES: Record<number, string> = { 0: "incomplete", 1: "fully paid", 2: "overpaid" };
const DELIVERY_STATUS_NAMES: Record<number, string> = { 2601: "not delivered", 2602: "delivered", 2603: "changed after delivery" };

/** A short view of an event: who, when, where and how full. The full event stays available via ticketmatic_get_event. */
export function summarizeEvent(e: any) {
  const availability: any[] = Array.isArray(e?.availability) ? e.availability : [];
  const sum = (k: string) => availability.reduce((n, a) => n + (typeof a?.[k] === "number" ? a[k] : 0), 0);
  return {
    id: e?.id,
    name: e?.name,
    subtitle: e?.subtitle || undefined,
    startts: e?.startts,
    endts: e?.endts,
    locationname: e?.locationname,
    productionid: e?.productionid,
    currentstatus: e?.currentstatus,
    status: EVENT_STATUS_NAMES[e?.currentstatus] ?? "unknown",
    salestartts: e?.salestartts,
    saleendts: e?.saleendts,
    availability: availability.length
      ? {
          total: sum("total"),
          free: sum("free"),
          sold_paid: sum("sold_paid"),
          sold_unpaid: sum("sold_unpaid"),
          reserved: sum("reserved"),
          complimentary: sum("complimentary"),
          locked_hard: sum("locked_hard"),
          locked_soft: sum("locked_soft"),
        }
      : undefined,
    lastupdatets: e?.lastupdatets,
  };
}

function describeOrder(o: any) {
  if (!o || typeof o !== "object") return o;
  return {
    ...o,
    paymentstatus_label: PAYMENT_STATUS_NAMES[o.paymentstatus] ?? undefined,
    deliverystatus_label: DELIVERY_STATUS_NAMES[o.deliverystatus] ?? undefined,
  };
}

function page(body: any, offsetValue: number | undefined) {
  const data: any[] = Array.isArray(body?.data) ? body.data : [];
  const total = typeof body?.nbrofresults === "number" ? body.nbrofresults : null;
  const start = offsetValue ?? 0;
  const nextOffset = total !== null && start + data.length < total ? start + data.length : null;
  return { data, total, nextOffset };
}

export function registerTools(server: McpServer, client: TicketmaticClient) {
  // ===================== READ TOOLS =====================

  server.registerTool(
    "ticketmatic_get_account",
    {
      title: "Check the Ticketmatic connection",
      description:
        "Calls GET /tools/account with the signed API key and returns the account id, name, short name, address, website, " +
        "plus whether write tools are on. Use first to test the setup, or when another tool reports an authentication problem.",
      inputSchema: {},
      annotations: READ_ONLY,
    },
    async () => {
      try {
        const body = await client.json("GET", "/tools/account");
        return ok({ connected: true, account: body, writesEnabled: client.config.allowWrite });
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    "ticketmatic_list_events",
    {
      title: "List events",
      description:
        "Lists events with name, start and end time, location, status (draft, active, closed) and seat availability " +
        "(total, free, sold paid and unpaid, reserved, locked), up to 1000 per page. By default Ticketmatic returns active " +
        "and closed events. Search by the start of the name, filter by status, production, sales channel or last update, " +
        "or pass a SQL filter that returns event ids. Set full=true for every field. Pass next_offset as offset to read on.",
      inputSchema: {
        searchterm: z.string().min(1).max(200).optional().describe("Matches the start of the event name, the production name or the subtitle"),
        status: z
          .array(z.enum(["draft", "active", "closed"]))
          .optional()
          .describe("Only events with these statuses. Default (Ticketmatic): active and closed"),
        productionid: id.optional().describe("Only events of this production"),
        saleschannelid: id.optional().describe("Restrict events and their prices to one sales channel (context)"),
        lastupdatesince: tmTimestamp.optional().describe('Only events updated since, "YYYY-MM-DD" or "YYYY-MM-DD hh:mm:ss"'),
        filter: sqlFilter.describe('SQL on the public data model that returns event ids, e.g. "select id from tm.event where locationid=1"'),
        orderby: z.enum(["name", "startts"]).optional().describe("Sort field (documented values: name, startts)"),
        limit: limit.describe("Events per page, default 50"),
        offset: offset.describe("Skip this many events"),
        full: z.boolean().optional().describe("Return the complete event objects instead of the short view"),
      },
      annotations: READ_ONLY,
    },
    async (a) => {
      try {
        const simplefilter: Record<string, unknown> = {};
        if (a.status?.length) simplefilter.status = a.status.map((s) => EVENT_STATUS[s]);
        if (a.productionid) simplefilter.productionid = a.productionid;
        const body = await client.json("GET", "/events", {
          query: {
            searchterm: a.searchterm,
            simplefilter,
            context: a.saleschannelid ? { saleschannelid: a.saleschannelid } : undefined,
            lastupdatesince: a.lastupdatesince,
            filter: a.filter,
            orderby: a.orderby,
            limit: a.limit ?? 50,
            offset: a.offset,
          },
        });
        const p = page(body, a.offset);
        return ok({
          events: a.full ? p.data : p.data.map(summarizeEvent),
          returned: p.data.length,
          total: p.total,
          next_offset: p.nextOffset,
        });
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    "ticketmatic_get_event",
    {
      title: "Get one event",
      description:
        "Returns one event by id with every field: description, schedule, location, contingents, availability per " +
        "ticket type, prices per price type and sales channel, sales start and end, seating plan ids and translations. " +
        "Use after ticketmatic_list_events when you need prices or the detailed availability.",
      inputSchema: { id: id.describe("Event id") },
      annotations: READ_ONLY,
    },
    async (a) => {
      try {
        const body = await client.json("GET", `/events/${a.id}`);
        return ok({ event: body, summary: summarizeEvent(body) });
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    "ticketmatic_list_event_tickets",
    {
      title: "List the tickets of an event",
      description:
        "Returns the tickets of one event (Ticketmatic streams them one per line): ticket id, order id, ticket type, price " +
        "and fee, seat (zone, row, number), barcode, ticket holder and access control status (0 not scanned, 1 entered, " +
        "2 exited). Use for scan counts or who sits where. Returns at most max_tickets and says when it stopped early.",
      inputSchema: {
        id: id.describe("Event id"),
        tickettypeid: id.optional().describe("Only tickets of this ticket type (contingent)"),
        max_tickets: z.number().int().min(1).max(5000).optional().describe("Return at most this many tickets, default 500"),
      },
      annotations: READ_ONLY,
    },
    async (a) => {
      try {
        const res = await client.request("GET", `/events/${a.id}/tickets`, {
          query: { simplefilter: a.tickettypeid ? { tickettypeid: a.tickettypeid } : undefined },
        });
        const lines = res.text.split("\n").map((l) => l.trim()).filter(Boolean);
        const tickets: any[] = [];
        for (const [i, line] of lines.entries()) {
          try {
            tickets.push(JSON.parse(line));
          } catch {
            throw new TicketmaticError(`Ticketmatic returned a ticket stream line that is not JSON (line ${i + 1}) for event ${a.id}.`);
          }
        }
        const max = a.max_tickets ?? 500;
        const scanned = tickets.filter((t) => t?.accesscontrolstatus === 1).length;
        return ok({
          tickets: tickets.slice(0, max),
          returned: Math.min(max, tickets.length),
          total_in_stream: tickets.length,
          truncated: tickets.length > max,
          entered_now: scanned,
        });
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    "ticketmatic_list_orders",
    {
      title: "List orders",
      description:
        "Lists orders with order id, customer, totalamount, amountpaid, payment and delivery status, tickets, products and " +
        "payments, up to 1000 per page. Filter by status (unconfirmed, confirmed, archived), customer, sales channel, " +
        "creation date, last update or a SQL filter returning order ids; search on order id or customer details. " +
        "Use it for \"which orders are not fully paid\" (paymentstatus 0). Pass next_offset as offset to read on.",
      inputSchema: {
        searchterm: z.string().min(1).max(200).optional().describe("Matches the order id or the customer details"),
        status: z.enum(["unconfirmed", "confirmed", "archived"]).optional().describe("Only orders with this status"),
        customerid: id.optional().describe("Only orders of this contact id"),
        saleschannelid: id.optional().describe("Only orders from this sales channel"),
        createdsince: tmTimestamp
          .optional()
          .describe('Ticketmatic simplefilter createdsince, "YYYY-MM-DD[ hh:mm:ss]". The reference text says "older than"; check results'),
        lastupdatesince: tmTimestamp.optional().describe('Only orders updated since, "YYYY-MM-DD" or "YYYY-MM-DD hh:mm:ss"'),
        filter: sqlFilter.describe('SQL on the public data model that returns order ids, e.g. "select id from tm.order where totalamount > 100"'),
        includearchived: z.boolean().optional().describe("Also return archived orders"),
        orderby: z.enum(["createdts", "lastupdatets"]).optional().describe("Sort field (documented: createdts, lastupdatets)"),
        orderby_asc: z.boolean().optional().describe("Ascending instead of the default descending order"),
        output: z
          .enum(["ids", "minimal", "default", "withlookup"])
          .optional()
          .describe("Ticketmatic output format, default \"default\"; withlookup adds a lookup object with related contacts"),
        limit: limit.describe("Orders per page, default 50"),
        offset: offset.describe("Skip this many orders"),
      },
      annotations: READ_ONLY,
    },
    async (a) => {
      try {
        const simplefilter: Record<string, unknown> = {};
        if (a.status) simplefilter.status = ORDER_STATUS[a.status];
        if (a.customerid) simplefilter.customerid = a.customerid;
        if (a.saleschannelid) simplefilter.saleschannelid = a.saleschannelid;
        if (a.createdsince) simplefilter.createdsince = a.createdsince;
        const body = await client.json("GET", "/orders", {
          query: {
            searchterm: a.searchterm,
            simplefilter,
            lastupdatesince: a.lastupdatesince,
            filter: a.filter,
            includearchived: a.includearchived,
            orderby: a.orderby,
            orderby_asc: a.orderby_asc,
            output: a.output,
            limit: a.limit ?? 50,
            offset: a.offset,
          },
        });
        const p = page(body, a.offset);
        return ok({
          orders: p.data.map(describeOrder),
          lookup: body?.lookup ?? undefined,
          returned: p.data.length,
          total: p.total,
          next_offset: p.nextOffset,
        });
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    "ticketmatic_get_order",
    {
      title: "Get one order",
      description:
        "Returns one order by id: customer, tickets with price and service charge, products, order costs, payments, " +
        "totalamount and amountpaid, payment status (incomplete, fully paid, overpaid), delivery status and, for a bank " +
        "transfer, the structured reference. Use to answer \"has order X been paid and delivered\".",
      inputSchema: { id: id.describe("Order id") },
      annotations: READ_ONLY,
    },
    async (a) => {
      try {
        return ok({ order: describeOrder(await client.json("GET", `/orders/${a.id}`)) });
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    "ticketmatic_get_order_logs",
    {
      title: "Get the history of an order",
      description:
        "Returns the log history of one order: each item with its timestamp, type id, the user who did it and the details. " +
        "Use to answer \"who changed or cancelled this order, and when\" or to see when tickets were sent.",
      inputSchema: { id: id.describe("Order id") },
      annotations: READ_ONLY,
    },
    async (a) => {
      try {
        const body = await client.json("GET", `/orders/${a.id}/logs`);
        if (!Array.isArray(body)) throw new TicketmaticError(`Ticketmatic returned an unexpected body for the logs of order ${a.id}; expected a list.`);
        return ok({ logs: body, returned: body.length });
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    "ticketmatic_list_contacts",
    {
      title: "List contacts",
      description:
        "Lists contacts (ticket buyers and relations) with name, e-mail, company, VAT number, addresses, phone numbers, " +
        "language, opt-ins and creation date, up to 1000 per page. Search on name and contact details, or filter with SQL " +
        "returning contact ids or by last update. Pass next_offset as offset to read on.",
      inputSchema: {
        searchterm: z.string().min(1).max(200).optional().describe("Matches the contact name and contact details"),
        lastupdatesince: tmTimestamp.optional().describe('Only contacts updated since, "YYYY-MM-DD" or "YYYY-MM-DD hh:mm:ss"'),
        filter: sqlFilter.describe("SQL on the public data model that returns contact ids, e.g. \"select id from tm.contact where firstname = 'Ruben'\""),
        includearchived: z.boolean().optional().describe("Also return archived contacts"),
        orderby: z.enum(["name", "lastupdatets", "createdts"]).optional().describe("Sort field (documented: name, lastupdatets, createdts)"),
        output: z.enum(["ids", "minimal", "default"]).optional().describe("Ticketmatic output format, default \"default\""),
        limit: limit.describe("Contacts per page, default 50"),
        offset: offset.describe("Skip this many contacts"),
      },
      annotations: READ_ONLY,
    },
    async (a) => {
      try {
        const body = await client.json("GET", "/contacts", {
          query: {
            searchterm: a.searchterm,
            lastupdatesince: a.lastupdatesince,
            filter: a.filter,
            includearchived: a.includearchived,
            orderby: a.orderby,
            output: a.output,
            limit: a.limit ?? 50,
            offset: a.offset,
          },
        });
        const p = page(body, a.offset);
        return ok({ contacts: p.data, returned: p.data.length, total: p.total, next_offset: p.nextOffset });
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    "ticketmatic_get_contact",
    {
      title: "Get one contact",
      description:
        "Returns one contact by id, or by e-mail address (Ticketmatic's documented lookup: id 0 plus an email parameter): " +
        "names, company, VAT number, addresses, phone numbers, language, opt-ins, relationships. Use to answer \"who is this " +
        "buyer\" before reading their orders with ticketmatic_list_orders customerid.",
      inputSchema: {
        id: id.optional().describe("Contact id"),
        email: z.string().email().optional().describe("E-mail address, when the id is unknown"),
      },
      annotations: READ_ONLY,
    },
    async (a) => {
      try {
        if (!a.id && !a.email) throw new TicketmaticError("Pass a contact id or an email.");
        if (a.id && a.email) throw new TicketmaticError("Pass either a contact id or an email, not both.");
        const body = await client.json("GET", `/contacts/${a.id ?? 0}`, { query: { email: a.email } });
        return ok({ contact: body });
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    "ticketmatic_list_sales_channels",
    {
      title: "List sales channels",
      description:
        "Lists the account's sales channels (box office, website, external resellers) with id, type id, name and archive " +
        "flag. Use to turn a saleschannelid on an order or event price into a name, or to pick the channel for a filter.",
      inputSchema: {
        includearchived: z.boolean().optional().describe("Also return archived sales channels"),
      },
      annotations: READ_ONLY,
    },
    async (a) => {
      try {
        const body = await client.json("GET", "/settings/ticketsales/saleschannels", { query: { includearchived: a.includearchived } });
        const data: any[] = Array.isArray(body?.data) ? body.data : [];
        return ok({ saleschannels: data, returned: data.length });
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    "ticketmatic_get_ticket_statistics",
    {
      title: "Tickets processed per day or month",
      description:
        "Returns, per day or per month in a period, the number of tickets processed and the number sold online, from " +
        "GET /tools/ticketsprocessedstatistics. Ticketmatic notes these figures are often the basis for invoicing and " +
        "reporting. Use for \"how many tickets did we process last quarter\".",
      inputSchema: {
        startts: isoDate.describe("Start date of the period, YYYY-MM-DD"),
        endts: isoDate.describe("End date of the period, YYYY-MM-DD"),
        groupby: z.enum(["day", "month"]).describe("Group the counts per day or per month"),
      },
      annotations: READ_ONLY,
    },
    async (a) => {
      try {
        if (a.endts < a.startts) throw new TicketmaticError("endts must be on or after startts.");
        const body = await client.json("GET", "/tools/ticketsprocessedstatistics", {
          query: { startts: a.startts, endts: a.endts, groupby: a.groupby },
        });
        if (!Array.isArray(body)) throw new TicketmaticError("Ticketmatic returned an unexpected body for the ticket statistics; expected a list.");
        const totals = body.reduce(
          (t: { processed: number; soldonline: number }, r: any) => ({
            processed: t.processed + (typeof r?.processed === "number" ? r.processed : 0),
            soldonline: t.soldonline + (typeof r?.soldonline === "number" ? r.soldonline : 0),
          }),
          { processed: 0, soldonline: 0 },
        );
        return ok({ periods: body, totals });
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    "ticketmatic_run_query",
    {
      title: "Run a read-only SQL query",
      description:
        "Runs a read-only SELECT on Ticketmatic's public data model (schema tm, e.g. tm.event, tm.order, tm.contact, " +
        "tm.saleschannel, tm.paymentscenario) via POST /tools/queries and returns the rows and the row count. Use for " +
        "totals and groupings no list tool gives, such as revenue per event. Not meant for long or large queries: " +
        "Ticketmatic stops a query that runs too long.",
      inputSchema: {
        query: z.string().min(1).max(5000).describe('SQL starting with SELECT or WITH, e.g. "SELECT id, name FROM tm.saleschannel"'),
        limit: z.number().int().min(1).max(1000).optional().describe("Rows to return, default 100 (Ticketmatic's default)"),
        offset: offset.describe("Skip this many rows, default 0"),
      },
      annotations: READ_ONLY,
    },
    async (a) => {
      try {
        const q = a.query.trim();
        if (!/^(select|with)\b/i.test(q)) {
          throw new TicketmaticError("Only read-only queries are allowed: the query must start with SELECT or WITH.");
        }
        const body = await client.json("POST", "/tools/queries", { json: { query: q, limit: a.limit ?? 100, offset: a.offset ?? 0 } });
        const rows: any[] = Array.isArray(body?.results) ? body.results : [];
        return ok({ rows, returned: rows.length, nbrofresults: body?.nbrofresults ?? null });
      } catch (e) {
        return fail(e);
      }
    },
  );

  // ===================== WRITE TOOLS =====================
  // Registered only with TICKETMATIC_ALLOW_WRITE=1.

  if (client.config.allowWrite) {
    server.registerTool(
      "ticketmatic_add_contact_remark",
      {
        title: "Add a remark to a contact",
        description:
          "Writes: adds a remark (an internal note) to one contact in Ticketmatic. A pinned remark is marked as relevant " +
          "for sales, so box office staff see it. Box office and other users can read it. Only call after the user confirmed the text.",
        inputSchema: {
          id: id.describe("Contact id"),
          content: z.string().min(1).max(2000).describe("The remark text"),
          pinned: z.boolean().optional().describe("Mark as relevant for sales. Default false"),
        },
        annotations: WRITE,
      },
      async (a) => {
        try {
          const body = await client.json("POST", `/contacts/${a.id}/remarks`, { json: { content: a.content, pinned: a.pinned ?? false } });
          return ok({ remark: body });
        } catch (e) {
          return fail(e);
        }
      },
    );

    server.registerTool(
      "ticketmatic_send_order_tickets_email",
      {
        title: "E-mail the tickets of an order",
        description:
          "Writes: sends the delivery e-mail of one order (the tickets) to the customer's e-mail address, using an order " +
          "mail template, via POST /orders/{id}/tickets/emaildelivery. The customer receives a mail; it cannot be unsent. " +
          "Only call after the user confirmed the order and the template.",
        inputSchema: {
          id: id.describe("Order id"),
          templateid: id.describe("Order mail template id (Ticketmatic settings: order mail templates)"),
        },
        annotations: WRITE,
      },
      async (a) => {
        try {
          const body = await client.json("POST", `/orders/${a.id}/tickets/emaildelivery`, { json: { templateid: a.templateid } });
          return ok({ sent: true, order: describeOrder(body) });
        } catch (e) {
          return fail(e);
        }
      },
    );
  }
}
