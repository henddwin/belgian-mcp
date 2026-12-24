import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { ShiftbaseClient, configFromEnv, pathSegment } from "./client.js";

export const SERVER_INFO = { name: "belgian-mcp-shiftbase", version: "0.1.0" };

export const INSTRUCTIONS =
  "Access to one company's Shiftbase account: departments, employees, the schedule (rosters and open shifts), " +
  "timesheets and who is clocked in, absences and contracts. Dates are YYYY-MM-DD and times are local times of day " +
  "in the account's time zone; hours are decimal hours. Without a date range most lists return today only. " +
  "Read-only: this server has no write tools. Start with shiftbase_get_account if you are unsure the connection works.";

export const READ_TOOL_NAMES = [
  "shiftbase_get_account",
  "shiftbase_list_departments",
  "shiftbase_list_employees",
  "shiftbase_get_employee",
  "shiftbase_list_rosters",
  "shiftbase_list_open_shifts",
  "shiftbase_list_timesheets",
  "shiftbase_list_clocked_in",
  "shiftbase_list_absences",
  "shiftbase_list_absence_types",
  "shiftbase_check_absence_request",
  "shiftbase_list_contracts",
] as const;
export const WRITE_TOOL_NAMES = [] as const;
export const TOOL_NAMES = [...READ_TOOL_NAMES, ...WRITE_TOOL_NAMES] as const;

// One client per process for stdio and self-hosted HTTP. The hosted adapter never uses this; it builds its own.
let shared: ShiftbaseClient | null = null;
export function sharedShiftbaseClient(): ShiftbaseClient {
  if (!shared) shared = new ShiftbaseClient(configFromEnv());
  return shared;
}

export function createServer(client: ShiftbaseClient = sharedShiftbaseClient()): McpServer {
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

const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD")
  .describe("Date as YYYY-MM-DD");
const numericId = z.string().regex(/^[0-9]+$/, "A numeric Shiftbase id");

// Documented status values of timesheets and absentees (enum in the OpenAPI document).
const REVIEW_STATUSES = ["Approved", "Declined", "Pending"] as const;

/** The documented list answer is {data: [ ... ], meta}. Anything else is an error, never an empty list. */
function listOf(body: any, what: string): any[] {
  if (!Array.isArray(body?.data)) throw new Error(`Shiftbase answered the ${what} request without a data list.`);
  return body.data;
}

/**
 * The employee fields this server passes on. Shiftbase also returns birth date, social security number, bank
 * account, passport number, home address and nationality for users with the right permission; they are left out on
 * purpose, because scheduling questions never need them.
 */
const EMPLOYEE_FIELDS = [
  "id",
  "employee_nr",
  "name",
  "first_name",
  "prefix",
  "last_name",
  "display_name",
  "email",
  "phone_nr",
  "locale",
  "language",
  "hire_date",
  "startdate",
  "enddate",
  "has_login",
  "invited",
  "verified",
  "anonymized",
  "plus_min_hours",
  "last_login",
] as const;

function employeeView(row: any) {
  const u = row?.User ?? {};
  const out: Record<string, unknown> = {};
  for (const k of EMPLOYEE_FIELDS) if (u[k] !== undefined) out[k] = u[k];
  const groups: any[] = Array.isArray(row?.UsersGroup) ? row.UsersGroup : [];
  out.department_ids = [...new Set(groups.map((g) => g?.department_id).filter(Boolean))];
  const teams: any[] = Array.isArray(row?.Team) ? row.Team : [];
  out.teams = teams.map((t) => ({ id: t?.id, name: t?.name, department_id: t?.department_id }));
  return out;
}

/** Clock-in location and IP address are left out of timesheets: they are personal data and never answer a question about hours. */
const TRACKING_FIELD = /^clocked_(in|out)_(latitude|longitude|accuracy|ip)$/;
function timesheetView(row: any) {
  const t: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(row?.Timesheet ?? {})) if (!TRACKING_FIELD.test(k)) t[k] = v;
  return { ...t, breaks: Array.isArray(row?.ClockBreak) ? row.ClockBreak : [] };
}

const dateRange = {
  min_date: isoDate.optional().describe("First date (YYYY-MM-DD). Shiftbase uses today when left out."),
  max_date: isoDate.optional().describe("Last date (YYYY-MM-DD). Shiftbase uses today when left out."),
};

export function registerTools(server: McpServer, client: ShiftbaseClient) {
  server.registerTool(
    "shiftbase_get_account",
    {
      title: "Check the Shiftbase connection",
      description:
        "Calls GET /accounts with the API key and returns the company name, country, locale, time zone, day start and end, " +
        "and whether write tools are enabled (never, in this server). Use first to test the setup, or when another tool reports an authentication problem.",
      inputSchema: {},
      annotations: READ_ONLY,
    },
    async () => {
      try {
        const res = await client.request("GET", "/accounts");
        const a = res.body?.data?.Account;
        if (!a || typeof a !== "object") throw new Error("Shiftbase answered GET /accounts without an Account object.");
        return ok({
          connected: true,
          account: {
            id: a.id,
            company: a.company,
            country: a.country,
            locale: a.locale,
            language: a.language,
            time_zone: a.time_zone,
            day_start: a.day_start,
            day_end: a.day_end,
            domain: a.domain,
            integration_plus: a.integration_plus,
          },
          apiUrl: client.config.apiUrl,
          writesEnabled: false,
        });
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    "shiftbase_list_departments",
    {
      title: "List departments",
      description:
        "Lists the departments (sites, outlets or teams of locations) in the Shiftbase account with id, name, address, location id " +
        "and timesheet settings such as clock rounding and approval rules. Use it to find a department_id for the other tools.",
      inputSchema: {
        include_deleted: z.boolean().optional().describe("Also return deleted departments. Default false."),
      },
      annotations: READ_ONLY,
    },
    async (a) => {
      try {
        const res = await client.request("GET", "/departments", { query: { allow_deleted: a.include_deleted ? "1" : undefined } });
        const departments = listOf(res.body, "departments").map((r) => r?.Department ?? r);
        return ok({ departments, returned: departments.length });
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    "shiftbase_list_employees",
    {
      title: "List employees",
      description:
        "Lists the employees (Shiftbase users) in departments the key may see, with id, employee number, name, e-mail, start and end date, " +
        "department ids and teams. Sensitive HR fields (birth date, social security number, bank account, address) are left out. Filter on active state or department.",
      inputSchema: {
        active: z.boolean().optional().describe("true = only active employees, false = only inactive ones. Leave out for both."),
        department_id: numericId.optional().describe("Only employees of this department"),
        include_hidden: z.boolean().optional().describe("Also include hidden users. Default false."),
      },
      annotations: READ_ONLY,
    },
    async (a) => {
      try {
        const res = await client.request("GET", "/users", {
          query: {
            active: a.active === undefined ? undefined : a.active ? "1" : "0",
            department_id: a.department_id,
            allow_hidden: a.include_hidden ? "1" : undefined,
          },
        });
        const employees = listOf(res.body, "users").map(employeeView);
        return ok({ employees, returned: employees.length });
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    "shiftbase_get_employee",
    {
      title: "Get one employee",
      description:
        "Returns one employee by Shiftbase user id or by e-mail address: name, employee number, contact e-mail, start and end date, " +
        "department ids and teams, without sensitive HR fields. Use it to resolve the user_id that rosters, timesheets and absences refer to.",
      inputSchema: {
        identifier: z.string().min(1).max(254).describe("A Shiftbase user id or the employee's e-mail address"),
      },
      annotations: READ_ONLY,
    },
    async (a) => {
      try {
        const res = await client.request("GET", `/users/${pathSegment(a.identifier)}`);
        if (!res.body?.data?.User) throw new Error("Shiftbase answered without a User object.");
        return ok({ employee: employeeView(res.body.data) });
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    "shiftbase_list_rosters",
    {
      title: "List scheduled shifts (rosters)",
      description:
        "Lists the scheduled shifts (rosters) between two dates: who works when, in which department and team, start and end time, " +
        "unpaid break minutes, hours and whether the shift is published, plus any pending shift exchange. Answers \"who works on Saturday\". Without dates Shiftbase returns today.",
      inputSchema: {
        ...dateRange,
        user_id: numericId.optional().describe("Only the shifts of this employee"),
        department_id: numericId.optional().describe("Only the shifts of this department"),
      },
      annotations: READ_ONLY,
    },
    async (a) => {
      try {
        const res = await client.request("GET", "/rosters", {
          query: { min_date: a.min_date, max_date: a.max_date, user_id: a.user_id, department_id: a.department_id },
        });
        const rosters = listOf(res.body, "rosters").map((r) => ({ ...(r?.Roster ?? {}), exchange: r?.Exchange ?? null }));
        return ok({ rosters, returned: rosters.length });
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    "shiftbase_list_open_shifts",
    {
      title: "List open shifts",
      description:
        "Lists the open (unfilled) shifts between two dates with department, team, shift, date, start and end time, how many places remain " +
        "and whether approval is needed. Set awaiting_my_approval to see only the ones employees asked for and that wait for you. Needs the Basic plan.",
      inputSchema: {
        ...dateRange,
        department_id: numericId.optional().describe("Only open shifts of this department"),
        user_id: numericId.optional().describe("Only open shifts this employee can see"),
        awaiting_my_approval: z
          .boolean()
          .optional()
          .describe("true = only open shifts that wait for the approval of the key's user (Shiftbase awaiting_approval=me)"),
      },
      annotations: READ_ONLY,
    },
    async (a) => {
      try {
        const res = await client.request("GET", "/open_shifts", {
          query: {
            min_date: a.min_date,
            max_date: a.max_date,
            department_id: a.department_id,
            user_id: a.user_id,
            awaiting_approval: a.awaiting_my_approval ? "me" : undefined,
          },
        });
        const open_shifts = listOf(res.body, "open shifts").map((r) => r?.OpenShift ?? r);
        return ok({ open_shifts, returned: open_shifts.length });
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    "shiftbase_list_timesheets",
    {
      title: "List timesheets (worked hours)",
      description:
        "Lists the timesheets (worked hours) between two dates: employee, date, start and end time, clock-in and clock-out times, break, " +
        "total hours, surcharges, kilometres, meals and status (Approved, Declined, Pending). Use it for \"which hours still need approval\" or hours worked per person.",
      inputSchema: {
        ...dateRange,
        user_id: numericId.optional().describe("Only the timesheets of this employee"),
        status: z.enum(REVIEW_STATUSES).optional().describe("Only timesheets with this status"),
      },
      annotations: READ_ONLY,
    },
    async (a) => {
      try {
        const res = await client.request("GET", "/timesheets", {
          query: { min_date: a.min_date, max_date: a.max_date, user_id: a.user_id, status: a.status },
        });
        const timesheets = listOf(res.body, "timesheets").map(timesheetView);
        return ok({ timesheets, returned: timesheets.length });
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    "shiftbase_list_clocked_in",
    {
      title: "Who is clocked in now",
      description:
        "Lists the employees who are clocked in right now, with their name, employee number, department, team, shift, the scheduled start " +
        "and end time and the moment they clocked in. Answers \"who is at work right now\". Needs the 'View all timesheets' permission.",
      inputSchema: {},
      annotations: READ_ONLY,
    },
    async () => {
      try {
        const res = await client.request("GET", "/timesheets/clock");
        const clocked_in = listOf(res.body, "clocked-in").map((r) => ({
          employee: r?.User ? { id: r.User.id, name: r.User.name, employee_nr: r.User.employee_nr } : null,
          department: r?.Department ?? null,
          team: r?.Team ?? null,
          shift: r?.Shift ?? null,
          scheduled: r?.Roster ? { roster_id: r.Roster.id, starttime: r.Roster.starttime, endtime: r.Roster.endtime, break: r.Roster.break } : null,
          timesheet: r?.Timesheet
            ? { id: r.Timesheet.id, date: r.Timesheet.date, starttime: r.Timesheet.starttime, clocked_in: r.Timesheet.clocked_in, status: r.Timesheet.status }
            : null,
        }));
        return ok({ clocked_in, returned: clocked_in.length });
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    "shiftbase_list_absences",
    {
      title: "List absences",
      description:
        "Lists the absences (leave, sickness and other absence requests) between two dates: employee, absence type id, start and end date, " +
        "hours, days, status (Approved, Declined, Pending), who reviewed it and the hours per day. Use it for \"who is off next week\" or pending leave requests. Needs the Basic plan.",
      inputSchema: {
        ...dateRange,
        user_id: numericId.optional().describe("Only the absences of this employee"),
        status: z.enum(REVIEW_STATUSES).optional().describe("Only absences with this status"),
        absence_type_ids: z
          .array(numericId)
          .min(1)
          .max(50)
          .optional()
          .describe("Only these absence types (ids from shiftbase_list_absence_types)"),
        only_open_ended: z.boolean().optional().describe("true = only absences without an end date"),
      },
      annotations: READ_ONLY,
    },
    async (a) => {
      try {
        const res = await client.request("GET", "/absentees", {
          query: {
            min_date: a.min_date,
            max_date: a.max_date,
            user_id: a.user_id,
            status: a.status,
            absentee_option_ids: a.absence_type_ids?.join(","),
            only_open_ended: a.only_open_ended ? "1" : undefined,
          },
        });
        const absences = listOf(res.body, "absentees").map((r) => ({ ...(r?.Absentee ?? {}), reviewed_by_name: r?.ReviewedBy?.name ?? null }));
        return ok({ absences, returned: absences.length });
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    "shiftbase_list_absence_types",
    {
      title: "List absence types",
      description:
        "Lists the absence types of the account (for example holiday, sick leave, national holiday) with id, name, colour, whether the type " +
        "costs leave hours, accrues leave and counts as worked time. Use it to read the absentee_option_id in absences.",
      inputSchema: {},
      annotations: READ_ONLY,
    },
    async () => {
      try {
        const res = await client.request("GET", "/absentee_options");
        const absence_types = listOf(res.body, "absence types").map((r) => r?.AbsenteeOption ?? r);
        return ok({ absence_types, returned: absence_types.length });
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    "shiftbase_check_absence_request",
    {
      title: "Check an absence request before approving",
      description:
        "Runs Shiftbase's own review checks on one absence request and returns each check with a message and pass or warning, for example " +
        "whether the balance is enough or other absences overlap. Read-only: it does not approve anything. Needs the Basic plan.",
      inputSchema: {
        absence_id: numericId.describe("The absence id (id from shiftbase_list_absences)"),
        end_date: isoDate.optional().describe("Review the request as if it ended on this date"),
      },
      annotations: READ_ONLY,
    },
    async (a) => {
      try {
        const res = await client.request("GET", `/absentees/${pathSegment(a.absence_id)}/review`, { query: { endDate: a.end_date } });
        const checks = listOf(res.body, "absence review");
        return ok({ absence_id: a.absence_id, checks, warnings: checks.filter((c) => c?.status === "warning").length });
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    "shiftbase_list_contracts",
    {
      title: "List contracts",
      description:
        "Lists employment contracts in Shiftbase with employee, department, contract type, start and end date (null = indefinite), contract hours (sum of the weekday hours), hours per weekday, " +
        "function and hourly wage. Use it for contract hours versus scheduled hours. Needs the 'View contracts' and 'View salary' permissions.",
      inputSchema: {
        min_date: isoDate.optional().describe("Start of the period to filter on (Shiftbase: \"Start of the period to filter\")"),
        max_date: isoDate.optional().describe("End of the period to filter on (Shiftbase: \"End of the period to filter\")"),
        user_id: numericId.optional().describe("Only the contracts of this employee"),
      },
      annotations: READ_ONLY,
    },
    async (a) => {
      try {
        const res = await client.request("GET", "/contracts", { query: { min_date: a.min_date, max_date: a.max_date, user_id: a.user_id } });
        const contracts = listOf(res.body, "contracts").map((r) => r?.Contract ?? r);
        return ok({ contracts, returned: contracts.length });
      } catch (e) {
        return fail(e);
      }
    },
  );
}
