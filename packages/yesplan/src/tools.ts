import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { YesplanClient, configFromEnv, encodeQuerySegment, type Query } from "./client.js";

export const SERVER_INFO = { name: "belgian-mcp-yesplan", version: "0.1.0" };

export const INSTRUCTIONS =
  "Access to one venue's Yesplan installation: events, event groups, locations, contacts, resources, bookings, custom data, " +
  "costings and dataview results. Searches use the Yesplan query language (dates as dd-mm-yyyy, e.g. date:28-03-2013, or " +
  "dynamic words such as date:#thisweek). Custom data keywords differ per installation. " +
  "Read-only unless the operator set YESPLAN_ALLOW_WRITE=1; write tools then exist and their description starts with \"Writes:\". " +
  "Start with yesplan_check_connection if you are unsure the connection works.";

export const READ_TOOL_NAMES = [
  "yesplan_check_connection",
  "yesplan_search_events",
  "yesplan_get_event",
  "yesplan_search_entities",
  "yesplan_get_entity",
  "yesplan_get_custom_data",
  "yesplan_get_costings",
  "yesplan_request_dataview",
  "yesplan_get_dataview_status",
  "yesplan_get_dataview_result",
] as const;
export const WRITE_TOOL_NAMES = ["yesplan_update_custom_data"] as const;
export const TOOL_NAMES = [...READ_TOOL_NAMES, ...WRITE_TOOL_NAMES] as const;

let shared: YesplanClient | null = null;
export function sharedYesplanClient(): YesplanClient {
  if (!shared) shared = new YesplanClient(configFromEnv());
  return shared;
}

export function createServer(client: YesplanClient = sharedYesplanClient()): McpServer {
  const server = new McpServer(SERVER_INFO, { instructions: INSTRUCTIONS });
  registerTools(server, client);
  return server;
}

// ---------- helpers ----------

function okWith(client: YesplanClient) {
  // Results are redacted too, in case Yesplan ever echoes a URL with the key in it.
  return (data: unknown) => ({ content: [{ type: "text" as const, text: client.redact(JSON.stringify(data, null, 1)) }] });
}
function failWith(client: YesplanClient) {
  return (e: unknown) => {
    const message = client.redact(e instanceof Error ? e.message : String(e));
    return { content: [{ type: "text" as const, text: JSON.stringify({ error: message }) }], isError: true };
  };
}

const READ_ONLY = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true } as const;
/** Requesting a dataview result starts a computation but changes no data in the installation. */
const READ_COMPUTE = { readOnlyHint: true, destructiveHint: false, idempotentHint: false, openWorldHint: true } as const;
const WRITE = { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true } as const;

/** Single-entity words from the manual's "Variation Resources" section. */
const SINGULARS = ["event", "group", "contact", "resource", "resourceplaceholder", "location", "resourcebooking", "contactbooking"] as const;
/** Collection words from the same section. */
const PLURALS = ["events", "groups", "contacts", "resources", "resourceplaceholders", "locations", "resourcebookings", "contactbookings"] as const;
/** Entities whose custom data the manual lists under "Making Modifications" (PUT /api/{singular}/{id}/customdata). */
const CUSTOMDATA_WRITABLE = ["event", "contact", "group", "location", "resource", "resourcebooking", "resourceplaceholder"] as const;

const yesplanId = z
  .string()
  .regex(/^[A-Za-z0-9-]+$/, "A Yesplan id looks like 2677668865-1351067918")
  .describe("Yesplan id, e.g. 2677668865-1351067918");
const keywordList = z
  .array(z.string().regex(/^[A-Za-z0-9_]+$/, "Custom data keywords are letters, digits and underscores"))
  .min(1)
  .max(50);
const yesplanQuery = z
  .string()
  .min(1)
  .max(500)
  .describe(
    "Query in the Yesplan query language, without scope, e.g. date:28-03-2013, date:15-03-2013 TO 30-03-2013, date:#thisweek, " +
      'name:othello, location:theater, name:"The Film Festival", id:2677668865-1351067918. Dates are always dd-mm-yyyy.',
  );
const nextPage = z
  .string()
  .url()
  .describe("The next_page value from an earlier call, to read the following page. Other arguments are then ignored.");

function pageOf(client: YesplanClient, body: any) {
  const data: any[] = Array.isArray(body?.data) ? body.data : [];
  return {
    data,
    returned: data.length,
    next_page: client.publicUrl(body?.pagination?.next),
    next_page_expires: body?.pagination?.expires ?? null,
  };
}

export function registerTools(server: McpServer, client: YesplanClient) {
  const ok = okWith(client);
  const fail = failWith(client);

  async function listPage(plural: string, a: { query?: string; next_page?: string; customdata_keywords?: string[] }) {
    let path: string;
    let query: Query;
    if (a.next_page) {
      ({ path, query } = client.pageUrlToPath(a.next_page));
      if (!path.startsWith(`/api/${plural}`)) throw new Error(`Refused: next_page is not a page of /api/${plural}.`);
    } else {
      path = a.query ? `/api/${plural}/${encodeQuerySegment(a.query)}` : `/api/${plural}`;
      query = { customdata_keywords: a.customdata_keywords?.join(",") };
    }
    const res = await client.request("GET", path, { query });
    return pageOf(client, res.body);
  }

  // ===================== READ TOOLS =====================

  server.registerTool(
    "yesplan_check_connection",
    {
      title: "Check the Yesplan connection",
      description:
        "Calls GET /api/locations with the API key and returns how many locations came back on the first page, the installation " +
        "address and whether write tools are on. Use first to test the setup, or when another tool reports a 401 or 403.",
      inputSchema: {},
      annotations: READ_ONLY,
    },
    async () => {
      try {
        const res = await client.request("GET", "/api/locations");
        const page = pageOf(client, res.body);
        return ok({
          connected: true,
          installation: client.config.baseUrl,
          locations_on_first_page: page.returned,
          more_pages: Boolean(page.next_page),
          writesEnabled: client.config.allowWrite,
        });
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    "yesplan_search_events",
    {
      title: "Search events",
      description:
        "Lists events that match a Yesplan query (GET /api/events/{query}), or all events without a query, with id, name, start and end " +
        "time (ISO 8601 with offset) and locations, one page at a time. Use it for \"what is planned this week in the theatre\". " +
        "Optionally adds custom data fields by keyword. Pass next_page to read further.",
      inputSchema: {
        query: yesplanQuery.optional(),
        customdata_keywords: keywordList.optional().describe("Custom data keywords to include on every event, e.g. [\"xls_prognose\"]"),
        next_page: nextPage.optional(),
      },
      annotations: READ_ONLY,
    },
    async (a) => {
      try {
        return ok(await listPage("events", a));
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    "yesplan_get_event",
    {
      title: "Get one event",
      description:
        "Returns the full JSON of one event by Yesplan id (GET /api/event/{id}): name, start and end time, status, profile, locations, " +
        "group and links to related objects. Optionally includes custom data fields by keyword. Use after yesplan_search_events.",
      inputSchema: {
        id: yesplanId,
        customdata_keywords: keywordList.optional().describe("Custom data keywords to include, e.g. [\"xls_prognose\", \"xls_opkomst\"]"),
      },
      annotations: READ_ONLY,
    },
    async (a) => {
      try {
        const res = await client.request("GET", `/api/event/${a.id}`, { query: { customdata_keywords: a.customdata_keywords?.join(",") } });
        return ok({ event: res.body });
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    "yesplan_search_entities",
    {
      title: "Search other Yesplan objects",
      description:
        "Lists event groups, contacts, resources, placeholders, locations or bookings that match a Yesplan query " +
        "(GET /api/{collection}/{query}), or all of them without a query, one page at a time. Use it for \"which contacts are called " +
        "Peeters\" or \"which resources have the role sound engineer\". Pass next_page to read further.",
      inputSchema: {
        collection: z.enum(PLURALS).describe("Which kind of object to list"),
        query: yesplanQuery.optional(),
        customdata_keywords: keywordList.optional().describe("Custom data keywords to include on every result"),
        next_page: nextPage.optional(),
      },
      annotations: READ_ONLY,
    },
    async (a) => {
      try {
        return ok({ collection: a.collection, ...(await listPage(a.collection, a)) });
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    "yesplan_get_entity",
    {
      title: "Get one Yesplan object",
      description:
        "Returns the full JSON of one object by kind and Yesplan id (GET /api/{kind}/{id}): an event group, contact, resource, " +
        "placeholder, location or booking. Use it to follow a url or id found in another result, e.g. an event's location.",
      inputSchema: {
        kind: z.enum(SINGULARS).describe("Kind of object"),
        id: yesplanId,
        customdata_keywords: keywordList.optional().describe("Custom data keywords to include"),
      },
      annotations: READ_ONLY,
    },
    async (a) => {
      try {
        const res = await client.request("GET", `/api/${a.kind}/${a.id}`, { query: { customdata_keywords: a.customdata_keywords?.join(",") } });
        return ok({ kind: a.kind, object: res.body });
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    "yesplan_get_custom_data",
    {
      title: "Get custom data of an object",
      description:
        "Returns the custom data fields of one object (GET /api/{kind}/{id}/customdata) as items with name, keyword, type and value, " +
        "or only keyword-to-value pairs with values_only. Limit to some keywords if you know them. Use it for venue-specific fields " +
        "such as expected attendance, capacity or the external contact.",
      inputSchema: {
        kind: z.enum(SINGULARS).describe("Kind of object"),
        id: yesplanId,
        keywords: keywordList.optional().describe("Only these custom data keywords"),
        values_only: z.boolean().optional().describe("Return only keyword -> value pairs, without names and types"),
      },
      annotations: READ_ONLY,
    },
    async (a) => {
      try {
        if (a.keywords && a.values_only) throw new Error("Use keywords or values_only, not both: the manual documents them as separate variations.");
        const res = await client.request("GET", `/api/${a.kind}/${a.id}/customdata`, {
          query: { keywords: a.keywords?.join(","), valuesonly: a.values_only ? true : undefined },
        });
        return ok(res.body);
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    "yesplan_get_costings",
    {
      title: "Get costings of an event or group",
      description:
        "Returns the cost and price data of one event or event group (GET /api/{event|group}/{id}/costings). With summarized, the " +
        "totals per resource group only, without every resource booking. Use it for \"what does this production cost\".",
      inputSchema: {
        kind: z.enum(["event", "group"]).describe("event or group"),
        id: yesplanId,
        summarized: z.boolean().optional().describe("Only totals per resource group (recommended)"),
      },
      annotations: READ_ONLY,
    },
    async (a) => {
      try {
        const res = await client.request("GET", `/api/${a.kind}/${a.id}/costings`, { query: { summarized: a.summarized ? true : undefined } });
        return ok(res.body);
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    "yesplan_request_dataview",
    {
      title: "Request a dataview result",
      description:
        "Asks Yesplan to compute the result of a dataview that a user defined in Yesplan (POST /api/dataviewresult/{id}/json) and " +
        "returns its result id and status (running or success). This only reads data. Then poll yesplan_get_dataview_status and read " +
        "rows with yesplan_get_dataview_result. The dataview id is shown in Yesplan's dataview info popover.",
      inputSchema: {
        dataview_id: yesplanId.describe("Dataview id, e.g. 289503489-1510822734"),
        parameters: z
          .record(z.unknown())
          .optional()
          .describe('Dataview parameters by their exact (case-sensitive) name, e.g. {"start": "2017-01-01", "end": "2018-01-01"}. Dates as YYYY-MM-DD.'),
      },
      annotations: READ_COMPUTE,
    },
    async (a) => {
      try {
        const res = await client.request("POST", `/api/dataviewresult/${a.dataview_id}/json`, { json: a.parameters ?? {} });
        const c = res.body?.contents ?? {};
        return ok({
          result_id: c.id ?? null,
          status: c.status ?? null,
          newly_started: res.status === 201,
          number_of_results: c.numberofresults ?? null,
          max_page_size: c.maxpagesize ?? null,
          message: res.body?.message ?? null,
          contents: { ...c, url: client.publicUrl(c.url) },
        });
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    "yesplan_get_dataview_status",
    {
      title: "Get dataview result status",
      description:
        "Returns the status of a requested dataview result (GET /api/dataviewresult/{id}/json/{result}/status): running, success or " +
        "failed, and when ready the number of results, the maximum page size and until when it can be read. Poll this before reading rows.",
      inputSchema: {
        dataview_id: yesplanId.describe("Dataview id"),
        result_id: z.string().regex(/^[0-9]+$/, "A dataview result id is a number, e.g. 199122177").describe("Result id from yesplan_request_dataview"),
      },
      annotations: READ_ONLY,
    },
    async (a) => {
      try {
        const res = await client.request("GET", `/api/dataviewresult/${a.dataview_id}/json/${a.result_id}/status`);
        const c = res.body?.contents ?? {};
        return ok({ ...c, url: client.publicUrl(c.url), message: res.body?.message ?? null });
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    "yesplan_get_dataview_result",
    {
      title: "Read dataview result rows",
      description:
        "Returns rows from a ready dataview result (GET /api/dataviewresult/{id}/json/{result}?from=&to=), numbered from 1. At most 750 " +
        "rows per call here; Yesplan rejects pages above the result's own max_page_size, so check yesplan_get_dataview_status first. " +
        "Results expire about 15 minutes after their cache time (404).",
      inputSchema: {
        dataview_id: yesplanId.describe("Dataview id"),
        result_id: z.string().regex(/^[0-9]+$/).describe("Result id from yesplan_request_dataview"),
        from: z.number().int().min(1).describe("First row number, starting at 1"),
        to: z.number().int().min(1).describe("Last row number (inclusive)"),
      },
      annotations: READ_ONLY,
    },
    async (a) => {
      try {
        if (a.to < a.from) throw new Error("to must be greater than or equal to from.");
        if (a.to - a.from + 1 > 750) throw new Error("Ask for at most 750 rows per call (from..to), and not more than the result's max_page_size.");
        const res = await client.request("GET", `/api/dataviewresult/${a.dataview_id}/json/${a.result_id}`, { query: { from: a.from, to: a.to } });
        return ok({ from: a.from, to: a.to, result: res.body });
      } catch (e) {
        return fail(e);
      }
    },
  );

  // ===================== WRITE TOOLS =====================
  // Registered only with YESPLAN_ALLOW_WRITE=1.

  if (client.config.allowWrite) {
    server.registerTool(
      "yesplan_update_custom_data",
      {
        title: "Update custom data fields",
        description:
          "Writes: changes custom data field values of one event, event group, contact, location, resource, resource booking or " +
          "placeholder in Yesplan (PUT /api/{kind}/{id}/customdata). The old values are overwritten and every planner sees the change. " +
          "Only call after the user confirmed the object, the keywords and the new values.",
        inputSchema: {
          kind: z.enum(CUSTOMDATA_WRITABLE).describe("Kind of object"),
          id: yesplanId,
          fields: z
            .array(
              z.object({
                keyword: z.string().regex(/^[A-Za-z0-9_]+$/).describe("Custom data keyword"),
                value: z
                  .unknown()
                  .describe('Value in the documented form for the field type: string, number, "Yes"/"No", option string, array of options, ISO date "2013-12-01", time "14:08"'),
              }),
            )
            .min(1)
            .max(50)
            .describe("Fields to change"),
        },
        annotations: WRITE,
      },
      async (a) => {
        try {
          const res = await client.request("PUT", `/api/${a.kind}/${a.id}/customdata`, { json: a.fields.map((f) => ({ keyword: f.keyword, value: f.value })) });
          return ok({ updated: true, status: res.status, kind: a.kind, id: a.id, keywords: a.fields.map((f) => f.keyword) });
        } catch (e) {
          return fail(e);
        }
      },
    );
  }
}
