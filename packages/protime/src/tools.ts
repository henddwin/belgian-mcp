import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { API_PREFIX, ProtimeClient, buildFilter, buildQuery, configFromEnv } from "./client.js";

export const SERVER_INFO = { name: "belgian-mcp-protime", version: "0.1.0" };

export const INSTRUCTIONS =
  "Access to one Protime tenant (time registration, absences and planning): people, departments, clockings, absences, " +
  "calculated daily totals, planned assignments, hours-to-validate requests, contracts, absence and shift definitions. " +
  "Times are minutes since midnight and durations are minutes, never hours. Most lists need a date range (at most one year). " +
  "Lists come in pages: pass next_link back to read further, and an empty page with a next_link is not the end. " +
  "Read-only: this server has no write tools. Start with protime_get_status if you are unsure the connection works.";

export const READ_TOOL_NAMES = [
  "protime_get_status",
  "protime_list_people",
  "protime_get_person",
  "protime_list_departments",
  "protime_list_clockings",
  "protime_list_absences",
  "protime_list_absence_definitions",
  "protime_list_calculated_totals",
  "protime_list_assignments",
  "protime_list_validation_requests",
  "protime_list_contracts",
  "protime_list_shift_definitions",
] as const;
export const WRITE_TOOL_NAMES = [] as const;
export const TOOL_NAMES = [...READ_TOOL_NAMES, ...WRITE_TOOL_NAMES] as const;

// One client per process for stdio and self-hosted HTTP. The hosted adapter never uses this; it builds its own.
let shared: ProtimeClient | null = null;
export function sharedProtimeClient(): ProtimeClient {
  if (!shared) shared = new ProtimeClient(configFromEnv());
  return shared;
}

export function createServer(client: ProtimeClient = sharedProtimeClient()): McpServer {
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

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD");
const personIds = z
  .array(z.number().int().positive())
  .min(1)
  .max(100)
  .optional()
  .describe("Only these Protime person ids (internal ids from protime_list_people). Leave out for everybody.");
const nextLink = z
  .string()
  .min(1)
  .max(4096)
  .optional()
  .describe("The next_link from the previous page of this same tool. When set, the other arguments are ignored.");

/** Documented clocking kinds that can be filtered on (Reference > Collections > Clockings > Retrieve a list). */
const CLOCKING_KINDS = ["InOut", "Reason", "Activity", "ActivityEnd"] as const;

const DAY = 86_400_000;
/** Checks a from/to pair; maxDays is the documented maximum range where one exists ("max of 1 year range"). */
function checkRange(from: string, to: string, maxDays?: number) {
  const a = Date.parse(`${from}T00:00:00Z`);
  const b = Date.parse(`${to}T00:00:00Z`);
  if (Number.isNaN(a) || Number.isNaN(b)) throw new Error(`Not a valid date range: ${from} to ${to}.`);
  if (b < a) throw new Error(`date_to (${to}) is before date_from (${from}).`);
  if (maxDays && (b - a) / DAY > maxDays) throw new Error(`Protime allows at most one year per request; ${from} to ${to} is longer. Split the range.`);
}

/** A next_link must be a relative link to the same collection, as Protime returns it. */
function checkedNextLink(link: string, collection: string): string {
  const value = link.trim();
  const base = `${API_PREFIX}${collection}`;
  if (!(value === base || value.startsWith(`${base}?`))) {
    throw new Error(`next_link must be the relative link Protime returned for ${collection} (starting with ${base}?).`);
  }
  return value;
}

/** The documented list answer is {value: [...], nextLink?, deltaLink?}. Anything else is an error, never an empty list. */
function page(body: any, what: string) {
  if (!Array.isArray(body?.value)) throw new Error(`Protime answered the ${what} request without a value list.`);
  return { items: body.value as any[], next_link: typeof body.nextLink === "string" ? body.nextLink : null };
}

/**
 * The person fields this server passes on. Protime also returns social security number, national register number,
 * passport number, bank account, PIN code, badge number, birth date and place, sex, marital status, home address and
 * hourly rate; they are left out on purpose, because time and absence questions never need them.
 */
const PERSON_FIELDS = [
  "id",
  "externalReferences",
  "firstName",
  "lastName",
  "initials",
  "email",
  "telephone",
  "employeeNumber",
  "inServiceDate",
  "outOfServiceDate",
  "wtdStartDate",
  "periodClosingDate",
  "payGroup",
  "terminalLanguageISOCode",
] as const;

function personView(p: any) {
  const out: Record<string, unknown> = {};
  for (const k of PERSON_FIELDS) if (p?.[k] !== undefined) out[k] = p[k];
  return out;
}

/** Clocking GPS coordinates are personal data and never answer a time question; they are left out. */
function clockingView(c: any) {
  const { geolocation: _geo, ...rest } = c ?? {};
  return rest;
}

/** Runs one list call: either the given next_link, or the collection with a filter built from the arguments. */
async function list(client: ProtimeClient, collection: string, filter: string | undefined, link: string | undefined) {
  const pathAndQuery = link ? checkedNextLink(link, collection) : `${API_PREFIX}${collection}${buildQuery({ filter })}`;
  const res = await client.request("GET", pathAndQuery);
  return page(res.body, collection);
}

const dateRangeInput = {
  date_from: isoDate.optional().describe("First date (YYYY-MM-DD). Required unless next_link is set."),
  date_to: isoDate.optional().describe("Last date (YYYY-MM-DD). Required unless next_link is set."),
};

function requireRange(a: { date_from?: string; date_to?: string; next_link?: string }, maxDays?: number) {
  if (a.next_link) return;
  if (!a.date_from || !a.date_to) throw new Error("date_from and date_to are both required (YYYY-MM-DD).");
  checkRange(a.date_from, a.date_to, maxDays);
}

export function registerTools(server: McpServer, client: ProtimeClient) {
  server.registerTool(
    "protime_get_status",
    {
      title: "Check the Protime connection",
      description:
        "Requests an access token for the tenant with the client credentials and returns the tenant, the environment (production or sandbox), " +
        "the scopes Protime granted and how long the token lives. Reads no personal data. Use first to test the setup, or when another tool reports 401 or 403.",
      inputSchema: {},
      annotations: READ_ONLY,
    },
    async () => {
      try {
        const token = await client.getToken();
        return ok({
          connected: true,
          tenant: client.config.tenant,
          environment: client.config.environment,
          apiOrigin: client.apiOrigin,
          requestedScope: client.config.scope,
          grantedScopes: token.scope ? token.scope.split(" ") : [],
          tokenExpiresInSeconds: token.expiresIn,
          writesEnabled: false,
        });
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    "protime_list_people",
    {
      title: "List people",
      description:
        "Lists the people (employees) of the tenant with Protime id, name, e-mail, phone, employee number, in-service and out-of-service date " +
        "and pay group. Sensitive fields (national register and social security number, bank account, PIN, badge, birth date, address) are left out. One page per call.",
      inputSchema: { person_ids: personIds, next_link: nextLink },
      annotations: READ_ONLY,
    },
    async (a) => {
      try {
        const r = await list(client, "people", buildFilter({ personIds: a.person_ids }), a.next_link);
        const people = r.items.map(personView);
        return ok({ people, returned: people.length, next_link: r.next_link });
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    "protime_get_person",
    {
      title: "Get one person",
      description:
        "Returns one person by Protime person id: name, e-mail, phone, employee number, in-service and out-of-service date and pay group, " +
        "without sensitive HR fields. Use it to put a name on the person.id that clockings, absences and totals refer to.",
      inputSchema: { person_id: z.number().int().positive().describe("The Protime person id") },
      annotations: READ_ONLY,
    },
    async (a) => {
      try {
        const res = await client.request("GET", `${API_PREFIX}people/${a.person_id}`);
        if (!res.body || typeof res.body !== "object" || res.body.id === undefined) throw new Error("Protime answered without a person.");
        return ok({ person: personView(res.body) });
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    "protime_list_departments",
    {
      title: "List departments",
      description:
        "Lists all departments of the tenant with id, name (with translations) and external code. The endpoint takes no filter. " +
        "Use it to name the departments people belong to. Needs the departments read scope (or the general read scope).",
      inputSchema: { next_link: nextLink },
      annotations: READ_ONLY,
    },
    async (a) => {
      try {
        const r = await list(client, "departments", undefined, a.next_link);
        return ok({ departments: r.items, returned: r.items.length, next_link: r.next_link });
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    "protime_list_clockings",
    {
      title: "List clockings",
      description:
        "Lists the clockings (badge or app registrations) between two dates, at most one year: person id, date, time of day in minutes since midnight, " +
        "corrected time, kind (InOut, Reason, Activity, ActivityEnd), status (Active, Deleted or Unknown) and terminal. Soft-deleted clockings are included. GPS is left out.",
      inputSchema: {
        ...dateRangeInput,
        person_ids: personIds,
        kinds: z.array(z.enum(CLOCKING_KINDS)).min(1).max(4).optional().describe("Only these clocking kinds"),
        next_link: nextLink,
      },
      annotations: READ_ONLY,
    },
    async (a) => {
      try {
        requireRange(a, 366);
        const filter = buildFilter({ personIds: a.person_ids, dateFrom: a.date_from, dateTo: a.date_to, multiple: { kind: a.kinds } });
        const r = await list(client, "clockings", filter, a.next_link);
        const clockings = r.items.map(clockingView);
        return ok({ clockings, returned: clockings.length, next_link: r.next_link });
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    "protime_list_absences",
    {
      title: "List absences",
      description:
        "Lists the absence instances between two dates, at most one year: person id, date, start time and duration in minutes, requested and resulting " +
        "absence definition, day part, how it was registered and its approval level (AwaitingApproval, Approved, NotApproved and others). One row per person per day.",
      inputSchema: { ...dateRangeInput, person_ids: personIds, next_link: nextLink },
      annotations: READ_ONLY,
    },
    async (a) => {
      try {
        requireRange(a, 366);
        const r = await list(client, "absences", buildFilter({ personIds: a.person_ids, dateFrom: a.date_from, dateTo: a.date_to }), a.next_link);
        return ok({ absences: r.items, returned: r.items.length, next_link: r.next_link });
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    "protime_list_absence_definitions",
    {
      title: "List absence definitions",
      description:
        "Lists all absence definitions (absence codes such as vacation, sickness or seniority days) with id, code, name with translations, " +
        "allowed durations, whether enabled and the absence group. Use it to name the absenceDefinition ids in absences.",
      inputSchema: { next_link: nextLink },
      annotations: READ_ONLY,
    },
    async (a) => {
      try {
        const r = await list(client, "absence-definitions", undefined, a.next_link);
        return ok({ absence_definitions: r.items, returned: r.items.length, next_link: r.next_link });
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    "protime_list_calculated_totals",
    {
      title: "List calculated daily totals",
      description:
        "Lists Protime's calculated totals per person per day between two dates, at most one year: normal time, time present, calculated presence, " +
        "weekly and pay-period hours, flextime and the flextime balance, all in minutes, plus the shift definition. Use it for hours worked and plus/minus balances.",
      inputSchema: { ...dateRangeInput, person_ids: personIds, next_link: nextLink },
      annotations: READ_ONLY,
    },
    async (a) => {
      try {
        requireRange(a, 366);
        const r = await list(client, "calculated-totals", buildFilter({ personIds: a.person_ids, dateFrom: a.date_from, dateTo: a.date_to }), a.next_link);
        return ok({ totals: r.items, returned: r.items.length, next_link: r.next_link });
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    "protime_list_assignments",
    {
      title: "List planned assignments",
      description:
        "Lists the planning assignments whose from date falls between two dates: person id, from and until date, start and end time and break in minutes, " +
        "comments, whether rejected and the activity levels. Use it for \"who is planned when\". Needs the assignments read scope.",
      inputSchema: { ...dateRangeInput, person_ids: personIds, next_link: nextLink },
      annotations: READ_ONLY,
    },
    async (a) => {
      try {
        requireRange(a);
        const r = await list(client, "assignments", buildFilter({ personIds: a.person_ids, dateFrom: a.date_from, dateTo: a.date_to }), a.next_link);
        return ok({ assignments: r.items, returned: r.items.length, next_link: r.next_link });
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    "protime_list_validation_requests",
    {
      title: "List hours-to-validate requests",
      description:
        "Lists the requests to validate extra hours between two dates, at most one year: person id, date, the durations asked for in minutes, " +
        "status (Requested, Approved, Refused, Deleted), who asked and when, and the comment thread. Use it for \"which overtime still waits for approval\".",
      inputSchema: { ...dateRangeInput, person_ids: personIds, next_link: nextLink },
      annotations: READ_ONLY,
    },
    async (a) => {
      try {
        requireRange(a, 366);
        const r = await list(
          client,
          "hours-to-validate-requests",
          buildFilter({ personIds: a.person_ids, dateFrom: a.date_from, dateTo: a.date_to }),
          a.next_link,
        );
        return ok({ requests: r.items, returned: r.items.length, next_link: r.next_link });
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    "protime_list_contracts",
    {
      title: "List contracts",
      description:
        "Lists the work-time contracts and addenda with person, code, from and until date, contract percentage, contract hours and full-time equivalent " +
        "per period in minutes, working days per week and the parent contract of an addendum. Use it for part-time percentages and contract hours.",
      inputSchema: { person_ids: personIds, next_link: nextLink },
      annotations: READ_ONLY,
    },
    async (a) => {
      try {
        const r = await list(client, "contracts", buildFilter({ personIds: a.person_ids }), a.next_link);
        return ok({ contracts: r.items, returned: r.items.length, next_link: r.next_link });
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    "protime_list_shift_definitions",
    {
      title: "List shift definitions",
      description:
        "Lists all shift definitions (work schedules such as a morning or night shift) with id, code, name, friendly name and whether enabled. " +
        "The endpoint takes no filter. Use it to name the shiftDefinition ids in totals and absences.",
      inputSchema: { next_link: nextLink },
      annotations: READ_ONLY,
    },
    async (a) => {
      try {
        const r = await list(client, "shift-definitions", undefined, a.next_link);
        return ok({ shift_definitions: r.items, returned: r.items.length, next_link: r.next_link });
      } catch (e) {
        return fail(e);
      }
    },
  );
}
