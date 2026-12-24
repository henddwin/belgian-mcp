import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { ExampleClient, configFromEnv } from "./client.js";

// TEMPLATE: belgian-mcp-<slug>, same version as package.json.
export const SERVER_INFO = { name: "belgian-mcp-example", version: "0.1.0" };

// TEMPLATE: what the account holds, units (EUR, dates), the read-only rule and the first tool to call.
export const INSTRUCTIONS =
  "Access to one company's Example account: its status and its items. " +
  "Read-only unless the operator set EXAMPLE_ALLOW_WRITE=1; write tools then exist and their description starts with \"Writes:\". " +
  "Start with example_get_status if you are unsure the connection works.";

// TEMPLATE: list every tool name here. The conventions test checks these lists against mcp.json, README.md and the
// tools the server really registers. Names are <slug>_<verb>_<thing>.
export const READ_TOOL_NAMES = ["example_get_status", "example_list_items"] as const;
// TEMPLATE: write tools, or an empty list `[] as const` when you build none. Writes come after the read tools work.
export const WRITE_TOOL_NAMES = ["example_create_item"] as const;
export const TOOL_NAMES = [...READ_TOOL_NAMES, ...WRITE_TOOL_NAMES] as const;

// One client per process for stdio and self-hosted HTTP. The hosted adapter never uses this; it builds its own.
let shared: ExampleClient | null = null;
export function sharedExampleClient(): ExampleClient {
  if (!shared) shared = new ExampleClient(configFromEnv());
  return shared;
}

export function createServer(client: ExampleClient = sharedExampleClient()): McpServer {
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
// TEMPLATE: use this for deletes, cancels and anything that cannot be undone.
export const WRITE_DESTRUCTIVE = { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: true } as const;

const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD")
  .describe("Date as YYYY-MM-DD");

// TEMPLATE: the documented item states. Never guess an enum: if the docs do not list the values, use z.string().
const ITEM_STATES = ["open", "paid", "cancelled"] as const;

export function registerTools(server: McpServer, client: ExampleClient) {
  // ===================== READ TOOLS =====================
  // TEMPLATE: build every read tool first. Each description says what comes back and when to use it (min. 80 chars).

  server.registerTool(
    "example_get_status",
    {
      title: "Check the Example connection",
      description:
        "Calls the Example status endpoint with the API key and returns the account name, the API host and whether write tools are enabled. " +
        "Use first to test the setup, or when another tool reports an authentication problem.",
      inputSchema: {},
      annotations: READ_ONLY,
    },
    async () => {
      try {
        // TEMPLATE: the cheapest documented call that proves the key works (often "me", "company" or "status").
        const res = await client.request("GET", "/v1/status");
        return ok({
          connected: true,
          account: res.body?.account ?? null,
          apiUrl: client.config.apiUrl,
          writesEnabled: client.config.allowWrite,
        });
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    "example_list_items",
    {
      title: "List items",
      description:
        "Lists items in the Example account, newest first, with id, title, state, amount in EUR and creation date, up to 100 per page. " +
        "Filter by state or by creation date. Use it to answer \"which items are still open\". Pass the returned next_page to read further.",
      inputSchema: {
        state: z.enum(ITEM_STATES).optional().describe("Only items in this state"),
        created_from: isoDate.optional().describe("Only items created on or after this date"),
        page: z.number().int().min(1).optional().describe("Page number, starting at 1"),
        limit: z.number().int().min(1).max(100).optional().describe("Items per page, max 100 (documented maximum). Default 25."),
      },
      annotations: READ_ONLY,
    },
    async (a) => {
      try {
        // TEMPLATE: map tool arguments (snake_case) to the documented query parameter names.
        const res = await client.request("GET", "/v1/items", {
          query: { state: a.state, created_from: a.created_from, page: a.page, per_page: a.limit ?? 25 },
        });
        const items: any[] = Array.isArray(res.body?.data) ? res.body.data : [];
        return ok({ items, returned: items.length, next_page: res.body?.meta?.next_page ?? null });
      } catch (e) {
        return fail(e);
      }
    },
  );

  // ===================== WRITE TOOLS =====================
  // Registered only with EXAMPLE_ALLOW_WRITE=1. Every description starts with "Writes:" and says what changes for the
  // customer (money, a mail sent, something that cannot be undone). TEMPLATE: delete this block if you build no writes.

  if (client.config.allowWrite) {
    server.registerTool(
      "example_create_item",
      {
        title: "Create an item",
        description:
          "Writes: creates a new open item in the Example account and returns it with its id. " +
          "Only call this after the user confirmed the title and the amount.",
        inputSchema: {
          title: z.string().min(1).max(200).describe("Item title"),
          amount: z.number().positive().describe("Amount in EUR with a decimal point, e.g. 49.95"),
        },
        annotations: WRITE,
      },
      async (a) => {
        try {
          const res = await client.request("POST", "/v1/items", { json: { title: a.title, amount: a.amount } });
          return ok({ item: res.body?.data ?? res.body });
        } catch (e) {
          return fail(e);
        }
      },
    );
  }
}
