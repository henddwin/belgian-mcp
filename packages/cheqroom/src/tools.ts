import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { CheqroomClient, CheqroomError, assertId, configFromEnv } from "./client.js";

export const SERVER_INFO = { name: "belgian-mcp-cheqroom", version: "0.1.0" };

export const INSTRUCTIONS =
  "Access to one Cheqroom workspace: equipment items and kits, who has what checked out or in custody, reservations, " +
  "check-outs and contacts. Cheqroom ids are short strings such as KMoP3xysHcA9iVtbLgNrRH; dates are ISO 8601 in UTC. " +
  "Custom fields are keyed by their display name and are different in every workspace. " +
  "Read-only unless the operator set CHEQROOM_ALLOW_WRITE=1; write tools then exist and their description starts with \"Writes:\". " +
  "Start with cheqroom_list_item_flags if you are unsure the connection works.";

export const READ_TOOL_NAMES = [
  "cheqroom_list_item_flags",
  "cheqroom_search_items",
  "cheqroom_get_item",
  "cheqroom_search_reservations",
  "cheqroom_get_reservation",
  "cheqroom_search_checkouts",
  "cheqroom_get_checkout",
  "cheqroom_search_contacts",
  "cheqroom_get_contact",
] as const;
export const WRITE_TOOL_NAMES = ["cheqroom_set_item_fields"] as const;
export const TOOL_NAMES = [...READ_TOOL_NAMES, ...WRITE_TOOL_NAMES] as const;

// One client per process for stdio and self-hosted HTTP. The hosted adapter never uses this; it builds its own.
let shared: CheqroomClient | null = null;
export function sharedCheqroomClient(): CheqroomClient {
  if (!shared) shared = new CheqroomClient(configFromEnv());
  return shared;
}

export function createServer(client: CheqroomClient = sharedCheqroomClient()): McpServer {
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
const WRITE = { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true } as const;

// Item statuses listed on the Managing Items page ("Search for Items"). maintenance, repair and inspection are marked
// obsolete there but may still appear on legacy items.
export const ITEM_STATUSES = [
  "available",
  "unavailable",
  "await_checkout",
  "checkedout",
  "empty",
  "expired",
  "in_custody",
  "in_custody_with_link",
  "in_transit",
  "incomplete",
  "inspection",
  "maintenance",
  "repair",
  "unknown",
] as const;

// List names on the Basics Requests page ("Reservations and check-outs").
export const RESERVATION_LISTS = ["all", "creating", "open", "closed_manually", "closed", "today", "upcoming", "overdue", "cancelled", "archived"] as const;
export const CHECKOUT_LISTS = ["all", "creating", "open", "closed", "today", "upcoming", "overdue", "archived"] as const;

const id = (what: string) => z.string().regex(/^[A-Za-z0-9_-]{1,64}$/, `${what} is a Cheqroom id: letters, digits, - or _`).describe(`${what} (a Cheqroom id such as KMoP3xysHcA9iVtbLgNrRH)`);

const fieldsArg = z
  .string()
  .max(1000)
  .optional()
  .describe('Cheqroom _fields: which attributes to return, comma separated. "*" is all top-level attributes; add related ones such as "location.name,category.name,order.customer.name,order.due,kit.name,fields".');

const filterValue = z.union([z.string(), z.number(), z.boolean(), z.array(z.string())]);
const filtersArg = z
  .record(z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_. -]{0,99}$/, "Filter names start with a letter or digit (the reserved _ parameters have their own arguments)"), filterValue)
  .optional()
  .describe(
    'Extra filters passed as they are in the search body, using Cheqroom\'s documented operators: a field name, optionally followed by __ and an operator ' +
      '(ne, lt, lte, gt, gte, in, nin, exists, exact, iexact, contains, icontains, startswith, istartswith, endswith, iendswith). ' +
      'Custom fields are "fields__<Field Name>". Examples: {"brand__icontains": "sony"}, {"fields__Department": "Audio"}, {"due__lt": "2026-12-24T00:00:00Z"}.',
  );

const paging = {
  limit: z.number().int().min(1).max(100).optional().describe("Cheqroom _limit: results per page. Default 25; this server caps it at 100 (Cheqroom documents no maximum)."),
  skip: z.number().int().min(0).optional().describe("Cheqroom _skip: how many results to skip, for the next page. Default 0."),
  sort: z.string().max(100).optional().describe('Cheqroom _sort: the field to sort on, e.g. "name", "created", "fromDate". Default as Cheqroom decides.'),
};

function searchBody(a: { fields?: string; limit?: number; skip?: number; sort?: string; filters?: Record<string, unknown> }, defaults: { fields: string }, extra: Record<string, unknown>) {
  const body: Record<string, unknown> = { ...(a.filters ?? {}) };
  body._fields = a.fields ?? defaults.fields;
  body._limit = a.limit ?? 25;
  body._skip = a.skip ?? 0;
  if (a.sort) body._sort = a.sort;
  for (const [k, v] of Object.entries(extra)) if (v !== undefined && v !== "") body[k] = v;
  return body;
}

function page(res: { body: any }, skip: number, label: string) {
  // A changed answer must never look like "no results".
  if (!Array.isArray(res.body?.docs)) throw new CheqroomError(`Cheqroom answered ${label} without the documented docs array.`);
  const docs: any[] = res.body.docs;
  const count = typeof res.body?.count === "number" ? res.body.count : null;
  const next = count !== null && skip + docs.length < count && docs.length > 0 ? skip + docs.length : null;
  return { count, returned: docs.length, next_skip: next, docs };
}

export function registerTools(server: McpServer, client: CheqroomClient) {
  // ===================== READ TOOLS =====================

  server.registerTool(
    "cheqroom_list_item_flags",
    {
      title: "List item flags (and check the connection)",
      description:
        "Returns the item flags defined in this Cheqroom workspace (id, name, whether a flagged item stays available, colour, description), " +
        "read from the API user's own profile. It is also the cheapest call that proves CHEQROOM_API_KEY and CHEQROOM_USER_ID work, so use it first.",
      inputSchema: {},
      annotations: READ_ONLY,
    },
    async () => {
      try {
        const res = await client.request("GET", "users/call/me", { query: { _fields: "group.itemFlags" } });
        return ok({
          connected: true,
          user_id: res.body?._id ?? null,
          // Said out loud rather than shown as an empty list: the Flags feature may be off in this workspace.
          item_flags: Array.isArray(res.body?.group?.itemFlags) ? res.body.group.itemFlags : null,
          ...(Array.isArray(res.body?.group?.itemFlags)
            ? {}
            : { note: "Cheqroom's answer had no group.itemFlags list, so the flags are unknown (the Flags feature may be off in this workspace)." }),
          writes_enabled: client.config.allowWrite,
        });
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    "cheqroom_search_items",
    {
      title: "Search equipment items",
      description:
        "Searches the workspace's equipment items and returns {count, returned, next_skip, docs}, each doc with the attributes asked in fields " +
        "(id, name, status, brand, model, codes, barcodes, location, category, custom fields...). Filter by status (e.g. checkedout, in_custody), " +
        "by list name, by free-text query, by the contact holding custody, or by any field. Use it for \"which cameras are checked out\" or \"what does Jan have\". " +
        "Ask for order.customer.name,order.due in fields to see who has an item and until when.",
      inputSchema: {
        query: z.string().max(200).optional().describe("Free-text search (Cheqroom query)"),
        status: z.enum(ITEM_STATUSES).optional().describe("Only items with this status"),
        list_name: z.string().max(50).optional().describe('Cheqroom listName, e.g. "active" or "in_custody" (the values shown in the docs; no full list is documented)'),
        custody: id("Contact id").optional().describe("Only items in the custody of this contact (customer id)"),
        fields: fieldsArg,
        filters: filtersArg,
        ...paging,
      },
      annotations: READ_ONLY,
    },
    async (a) => {
      try {
        const body = searchBody(a, { fields: "*" }, { query: a.query, status: a.status, listName: a.list_name, custody: a.custody });
        const res = await client.request("POST", "items/search", { json: body });
        return ok(page(res, a.skip ?? 0, "POST items/search"));
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    "cheqroom_get_item",
    {
      title: "Get one item",
      description:
        "Returns one equipment item by its Cheqroom id: name, status, brand, model, category, location, codes, barcodes, kind, quantity, custom fields, " +
        "and with the right fields the current check-out (order.*), kit and comments. Use it after a search to see the full record.",
      inputSchema: { item_id: id("Item id"), fields: fieldsArg },
      annotations: READ_ONLY,
    },
    async (a) => {
      try {
        const res = await client.request("GET", `items/${assertId(a.item_id, "item_id")}`, { query: { _fields: a.fields } });
        return ok({ item: res.body });
      } catch (e) {
        return fail(e);
      }
    },
  );

  for (const kind of ["reservation", "checkout"] as const) {
    const plural = kind === "reservation" ? "reservations" : "checkouts";
    const lists = kind === "reservation" ? RESERVATION_LISTS : CHECKOUT_LISTS;
    const word = kind === "reservation" ? "reservations" : "check-outs";
    server.registerTool(
      `cheqroom_search_${plural}`,
      {
        title: `Search ${word}`,
        description:
          `Searches ${word} in the workspace and returns {count, returned, next_skip, docs}, each with the attributes asked in fields ` +
          `(name, status, number, ${kind === "reservation" ? "fromDate, toDate" : "started, due, finished"}, customer, location, items, custom fields). ` +
          `Filter by list (${lists.join(", ")}) or by any field. Use it for "what is ${kind === "reservation" ? "reserved next week" : "overdue"}". ` +
          `Ask for items.name,customer.name in fields to see the equipment and the person.`,
        inputSchema: {
          list: z.enum(lists).optional().describe(`Cheqroom _listName for ${word}`),
          fields: fieldsArg,
          filters: filtersArg,
          ...paging,
        },
        annotations: READ_ONLY,
      },
      async (a) => {
        try {
          const body = searchBody(a, { fields: "*,fields" }, { _listName: a.list });
          const res = await client.request("POST", `${plural}/search`, { json: body });
          return ok(page(res, a.skip ?? 0, `POST ${plural}/search`));
        } catch (e) {
          return fail(e);
        }
      },
    );

    server.registerTool(
      `cheqroom_get_${kind}`,
      {
        title: `Get one ${kind === "reservation" ? "reservation" : "check-out"}`,
        description:
          `Returns one ${kind === "reservation" ? "reservation" : "check-out"} by its Cheqroom id with its status, label, ` +
          `${kind === "reservation" ? "fromDate and toDate" : "start and due dates"}, location, contact, custom fields and, with the right fields, its items and comments. ` +
          `Default fields are "fields,*" as in Cheqroom's documented example.`,
        inputSchema: { [`${kind}_id`]: id(`${kind === "reservation" ? "Reservation" : "Check-out"} id`), fields: fieldsArg },
        annotations: READ_ONLY,
      },
      async (a: Record<string, any>) => {
        try {
          const bookingId = assertId(String(a[`${kind}_id`]), `${kind}_id`);
          const res = await client.request("GET", `${plural}/${bookingId}`, { query: { _fields: a.fields ?? "fields,*" } });
          return ok({ [kind]: res.body });
        } catch (e) {
          return fail(e);
        }
      },
    );
  }

  server.registerTool(
    "cheqroom_search_contacts",
    {
      title: "Search contacts",
      description:
        "Searches the workspace's contacts (Cheqroom calls them customers: the people and teams equipment is checked out to) and returns " +
        "{count, returned, next_skip, docs} with name, email, kind, status, barcodes and custom fields. Search by free text such as an email address. " +
        "Use the returned _id as custody in cheqroom_search_items to see what someone holds.",
      inputSchema: {
        query: z.string().max(200).optional().describe("Free-text search, e.g. an email address or a name"),
        list_name: z.enum(["active_or_blocked", "archived"]).optional().describe('Cheqroom listName. Default "active_or_blocked".'),
        fields: fieldsArg,
        filters: filtersArg,
        ...paging,
      },
      annotations: READ_ONLY,
    },
    async (a) => {
      try {
        const body = searchBody(a, { fields: "*,fields.*" }, { query: a.query, listName: a.list_name ?? "active_or_blocked" });
        const res = await client.request("POST", "customers/search", { json: body });
        return ok(page(res, a.skip ?? 0, "POST customers/search"));
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    "cheqroom_get_contact",
    {
      title: "Get one contact",
      description:
        "Returns one contact (Cheqroom customer) by id with name, email, kind, status, barcodes, linked user and custom fields. " +
        "Default fields are \"*,fields.*\" as in Cheqroom's documented example. Use it to see the full record behind a check-out or custody.",
      inputSchema: { contact_id: id("Contact id"), fields: fieldsArg },
      annotations: READ_ONLY,
    },
    async (a) => {
      try {
        const res = await client.request("GET", `customers/${assertId(a.contact_id, "contact_id")}`, { query: { _fields: a.fields ?? "*,fields.*" } });
        return ok({ contact: res.body });
      } catch (e) {
        return fail(e);
      }
    },
  );

  // ===================== WRITE TOOLS =====================
  // Registered only with CHEQROOM_ALLOW_WRITE=1.

  if (client.config.allowWrite) {
    server.registerTool(
      "cheqroom_set_item_fields",
      {
        title: "Set custom fields on an item",
        description:
          "Writes: sets one or more custom fields on an equipment item in Cheqroom (the change is visible to everyone in the workspace) and returns the updated item. " +
          "Field names are the display names, case-sensitive. Cheqroom rejects category, location, allowOrder, allowReserve and allowCustody here. " +
          "Only call this after the user confirmed the item and the exact values.",
        inputSchema: {
          item_id: id("Item id"),
          fields: z
            .record(z.string().min(1).max(100), z.union([z.string(), z.number(), z.boolean(), z.null()]))
            .refine((f) => Object.keys(f).length > 0, "Give at least one field")
            .describe('Custom fields to set, by display name, e.g. {"Serial checked": "yes"}'),
        },
        annotations: WRITE,
      },
      async (a) => {
        try {
          const blocked = Object.keys(a.fields).filter((k) => ["category", "location", "allowOrder", "allowReserve", "allowCustody"].includes(k));
          if (blocked.length) {
            return fail(new Error(`Cheqroom does not accept ${blocked.join(", ")} through setFields; leave them out.`));
          }
          const res = await client.request("POST", `items/${assertId(a.item_id, "item_id")}/call/setFields`, { json: { fields: a.fields } });
          return ok({ item: res.body });
        } catch (e) {
          return fail(e);
        }
      },
    );
  }
}
