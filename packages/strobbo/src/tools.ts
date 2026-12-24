import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { StrobboClient, configFromEnv } from "./client.js";

export const SERVER_INFO = { name: "belgian-mcp-strobbo", version: "0.1.0" };

export const INSTRUCTIONS =
  "Access to one company's Strobbo account: staff planning, open shifts, clockings (time registrations), absences, payroll export lines, " +
  "labour cost and the reporting module. Read-only unless the operator set STROBBO_ALLOW_WRITE=1. " +
  "Dates are business dates in Belgian time (Europe/Brussels); pass YYYY-MM-DD and the server converts to the timestamps Strobbo expects. " +
  "National register numbers (INSZ), bank accounts, birth data and GPS clock locations are hidden unless STROBBO_INCLUDE_SENSITIVE=1. " +
  "Employees are addressed by employeeCompanyId (from strobbo_list_employees). Planning, clockings and absences carry an employee object with id and employeeNumber; " +
  "Strobbo's documentation does not say whether that id equals employeeCompanyId, so match on employeeNumber when in doubt. " +
  "Start with strobbo_check_connection if you are unsure the key works.";

// One client per process: the response cache stays warm across requests.
let shared: StrobboClient | null = null;
export function sharedStrobboClient(): StrobboClient {
  if (!shared) shared = new StrobboClient(configFromEnv());
  return shared;
}

export function createServer(client: StrobboClient = sharedStrobboClient()): McpServer {
  const server = new McpServer(SERVER_INFO, { instructions: INSTRUCTIONS });
  registerTools(server, client);
  return server;
}

// ---------- helpers ----------

const TZ = "Europe/Brussels";

/** Offset of Europe/Brussels at an instant, as "+01:00" or "+02:00". */
export function brusselsOffset(instant: Date): string {
  const part = new Intl.DateTimeFormat("en-US", { timeZone: TZ, timeZoneName: "longOffset" })
    .formatToParts(instant)
    .find((p) => p.type === "timeZoneName")?.value;
  const m = part?.match(/GMT([+-]\d{2}:\d{2})/);
  return m ? m[1] : "+00:00";
}

function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** Midnight at the start of a Belgian business date, as UTC "YYYY-MM-DDTHH:mm:ss.sssZ". */
export function startOfBelgianDay(date: string): string {
  // Midnight local is before the 02:00/03:00 DST switch, so the offset at 00:00 UTC of that date is the right one.
  const offset = brusselsOffset(new Date(`${date}T00:00:00Z`));
  return new Date(`${date}T00:00:00.000${offset}`).toISOString();
}

/** The last millisecond of a Belgian business date. */
export function endOfBelgianDay(date: string): string {
  return new Date(Date.parse(startOfBelgianDay(addDays(date, 1))) - 1).toISOString();
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const DATETIME_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?(Z|[+-]\d{2}:\d{2})$/;

/** A date (YYYY-MM-DD, Belgian day) or an exact timestamp with Z or offset, to Strobbo's UTC format. */
export function toStrobboTimestamp(value: string, edge: "start" | "end"): string {
  if (DATE_RE.test(value)) return edge === "start" ? startOfBelgianDay(value) : endOfBelgianDay(value);
  return new Date(value).toISOString();
}

const isoDate = z.string().regex(DATE_RE, "Use YYYY-MM-DD");
const dateOrTimestamp = z
  .string()
  .refine((v) => DATE_RE.test(v) || DATETIME_RE.test(v), "Use YYYY-MM-DD or an ISO timestamp with Z or an offset");

const from = (what: string) =>
  dateOrTimestamp.describe(`First day of the ${what} (YYYY-MM-DD, Belgian day) or an exact ISO timestamp`);
const to = (what: string) =>
  dateOrTimestamp.describe(`Last day of the ${what}, inclusive (YYYY-MM-DD, Belgian day) or an exact ISO timestamp`);

function ok(data: unknown) {
  return { content: [{ type: "text" as const, text: JSON.stringify(data, null, 1) }] };
}
function fail(e: unknown) {
  const message = e instanceof Error ? e.message : String(e);
  return { content: [{ type: "text" as const, text: JSON.stringify({ error: message }) }], isError: true };
}

const READ_ONLY = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true } as const;
const WRITE = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true } as const;
const WRITE_DESTRUCTIVE = { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: true } as const;

const round2 = (n: number) => Math.round(n * 100) / 100;

/** Fields that identify a person beyond their name or locate them; hidden unless STROBBO_INCLUDE_SENSITIVE=1. */
export const SENSITIVE_FIELDS = new Set([
  "nationalInsuranceNumber",
  "inss",
  "socialSecurity",
  "bankAccountNumber",
  "bic",
  "birthDate",
  "birthPlace",
  "gpsLocationClockIn",
  "gpsLocationClockOut",
]);

export function redact(value: unknown, include: boolean): unknown {
  if (include) return value;
  if (Array.isArray(value)) return value.map((v) => redact(v, include));
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) {
      out[k] = SENSITIVE_FIELDS.has(k) && v !== null && v !== undefined && v !== "" ? "[hidden]" : redact(v, include);
    }
    return out;
  }
  return value;
}

/** Strobbo returns some lists as a bare array and others as {items: [...]}. Anything else is reported, not guessed. */
export function listOf(value: unknown, operation: string): any[] {
  if (Array.isArray(value)) return value;
  if (value && typeof value === "object" && Array.isArray((value as any).items)) return (value as any).items;
  if (value === null) return [];
  throw new Error(`Strobbo answered ${operation} with a shape this server does not know: ${JSON.stringify(value).slice(0, 300)}`);
}

function limitList<T>(items: T[], limit: number) {
  return { items: items.slice(0, limit), returned: Math.min(items.length, limit), total: items.length, truncated: items.length > limit };
}

function hoursBetween(start: unknown, end: unknown): number | null {
  if (typeof start !== "string" || typeof end !== "string") return null;
  const ms = Date.parse(end) - Date.parse(start);
  return Number.isFinite(ms) ? ms / 3_600_000 : null;
}

const limitArg = (def: number) =>
  z.number().int().min(1).max(5000).default(def).describe(`Maximum rows to return (default ${def}); totals are computed over all rows`);

const REPORTS = {
  "planned-vs-clocked": "GET /reporting/planned-vs-clocked",
  revenue: "GET /reporting/revenue",
  wages: "GET /reporting/wages",
  illness: "GET /reporting/illness",
  payroll: "GET /reporting/payroll",
  "leave-balance": "GET /reporting/leave-balance",
  "hourly-revenue": "GET /reporting/hourly-revenue",
} as const;

type ToolDef = {
  title: string;
  description: string;
  inputSchema: z.ZodRawShape;
  annotations: Record<string, boolean>;
  write?: boolean;
  run: (args: any) => Promise<unknown>;
};

/** Registers the tools and returns their names. Write tools are only registered with STROBBO_ALLOW_WRITE=1. */
export function registerTools(server: McpServer, client: StrobboClient): string[] {
  const sensitive = client.config.includeSensitive;
  const clean = (v: unknown) => redact(v, sensitive);
  const names: string[] = [];

  const tool = (name: string, def: ToolDef) => {
    if (def.write) {
      if (!def.description.startsWith("Writes:")) throw new Error(`Write tool ${name} must start with "Writes:"`);
      if (!client.config.allowWrite) return;
    }
    names.push(name);
    server.registerTool(
      name,
      { title: def.title, description: def.description, inputSchema: def.inputSchema, annotations: def.annotations },
      async (args: any) => {
        try {
          return ok(await def.run(args));
        } catch (e) {
          return fail(e);
        }
      },
    );
  };

  // ---------- account ----------

  tool("strobbo_check_connection", {
    title: "Check the Strobbo connection",
    description:
      "Calls Strobbo's system endpoint with the configured key and says whether it is accepted. Returns the API host and the authentication mode. " +
      "Use first when you are unsure the server is set up, or after an authentication error.",
    inputSchema: {},
    annotations: READ_ONLY,
    run: async () => {
      await client.request("GET /system");
      return {
        connected: true,
        apiHost: client.config.baseUrl,
        authentication: client.config.apiKey ? "ApiKey" : "TenantPoolApiKey + CompanyExternalIdentifier",
        writesEnabled: client.config.allowWrite,
        sensitiveFieldsShown: sensitive,
      };
    },
  });

  tool("strobbo_list_workspaces", {
    title: "List workspaces",
    description:
      "The company's workspaces (locations, e.g. one per restaurant or shop) with id, externalNumber and name. " +
      "Use to find the externalNumber other tools filter on, or to answer 'which locations do we have'.",
    inputSchema: {},
    annotations: READ_ONLY,
    run: async () => {
      const items = listOf(await client.request("GET /workspaces"), "GET /workspaces");
      return { items, total: items.length };
    },
  });

  tool("strobbo_list_statutes", {
    title: "List statutes",
    description:
      "The employee statutes configured in Strobbo (names are set per company, for example Student), with translated names, linked contract type, " +
      "default hours per week and whether they are disabled. Paged by Strobbo (page, size).",
    inputSchema: {
      page: z.number().int().min(1).optional().describe("Page number, Strobbo's default is 1"),
      size: z.number().int().min(1).max(500).optional().describe("Items per page, Strobbo's default is 100"),
    },
    annotations: READ_ONLY,
    run: async ({ page, size }) => {
      const res = await client.request("GET /statutes", { query: { page, size } });
      return { items: listOf(res, "GET /statutes"), page: res?.page ?? null };
    },
  });

  // ---------- people ----------

  tool("strobbo_list_employees", {
    title: "List employees",
    description:
      "Employees as compact rows: employeeCompanyId, name, employee number, active flag, function, statute, main workspace, contract dates, " +
      "hours per week, wage and cost per hour. Filter by name/number text, workspace, active, or changed since a date. " +
      "Use for 'who works here', headcount, or to find the employeeCompanyId for strobbo_get_employee.",
    inputSchema: {
      search: z.string().optional().describe("Case-insensitive text matched against name, email, employee number and function"),
      workspaceExternalNumber: z
        .string()
        .optional()
        .describe("Only employees whose main workspace or one of whose work areas is in this workspace (externalNumber from strobbo_list_workspaces)"),
      activeOnly: z.boolean().default(true).describe("Only active employees (default true)"),
      modifiedSince: dateOrTimestamp.optional().describe("Only employees changed since this date or timestamp (Strobbo's modificationDate filter)"),
      includeWorkareas: z.boolean().default(false).describe("Also return the work areas (e.g. kitchen, bar) each employee is linked to"),
      limit: limitArg(200),
    },
    annotations: READ_ONLY,
    run: async ({ search, workspaceExternalNumber, activeOnly, modifiedSince, includeWorkareas, limit }) => {
      // The workspace filter also matches on work areas, so ask Strobbo for them whenever that filter is used;
      // otherwise employees whose main workspace is elsewhere would be missed without any sign.
      const res = await client.request("GET /employees", {
        query: {
          includeWorkareas: includeWorkareas || workspaceExternalNumber ? true : undefined,
          modificationDate: modifiedSince ? toStrobboTimestamp(modifiedSince, "start") : undefined,
        },
      });
      let rows = listOf(res, "GET /employees");
      if (activeOnly) rows = rows.filter((e) => e.isActive !== false);
      if (workspaceExternalNumber) {
        rows = rows.filter(
          (e) =>
            e.mainWorkspace?.externalNumber === workspaceExternalNumber ||
            (Array.isArray(e.workareas) && e.workareas.some((w: any) => w.workspaceExternalNumber === workspaceExternalNumber)),
        );
      }
      if (search) {
        const q = search.toLowerCase();
        rows = rows.filter((e) =>
          [e.displayName, e.firstName, e.lastName, e.email, e.employeeNumber, e.function, e.externalNumber]
            .filter((x) => typeof x === "string")
            .some((x: string) => x.toLowerCase().includes(q)),
        );
      }
      const compact = rows.map((e) => ({
        employeeCompanyId: e.employeeCompanyId ?? null,
        employeeId: e.employeeId ?? null,
        name: e.displayName ?? ([e.firstName, e.lastName].filter(Boolean).join(" ") || null),
        employeeNumber: e.employeeNumber ?? null,
        externalNumber: e.externalNumber ?? null,
        isActive: e.isActive ?? null,
        email: e.email ?? null,
        function: e.function ?? null,
        role: e.role ?? null,
        statute: e.statute?.description ?? null,
        employmentType: e.employmentType ?? null,
        mainWorkspace: e.mainWorkspace?.name ?? null,
        mainWorkspaceExternalNumber: e.mainWorkspace?.externalNumber ?? null,
        contractStart: e.contract?.startDate ?? null,
        contractEnd: e.contract?.endDate ?? null,
        hoursPerWeek: e.hoursPerWeek ?? null,
        wagePerHour: e.wagePerHour ?? null,
        costPerHour: e.costPerHour ?? null,
        ...(includeWorkareas ? { workareas: e.workareas ?? [] } : {}),
      }));
      return limitList(compact, limit);
    },
  });

  tool("strobbo_get_employee", {
    title: "Get one employee",
    description:
      "Full record of one employee by employeeCompanyId: contact details, address, statute, paygrade, contract, wage and cost per hour, " +
      "work areas, notification settings. Sensitive identifiers are hidden unless the operator allowed them.",
    inputSchema: { employeeCompanyId: z.number().int().describe("employeeCompanyId from strobbo_list_employees") },
    annotations: READ_ONLY,
    run: async ({ employeeCompanyId }) =>
      clean(await client.request("GET /employees/{employeeCompanyId}", { path: { employeeCompanyId } })),
  });

  tool("strobbo_list_employments", {
    title: "List an employee's agreements",
    description:
      "Timeline of one employee's effective agreements (contracts and their changes), optionally limited to a period. " +
      "Strobbo does not publish the field list of this answer, so it is returned as Strobbo sends it.",
    inputSchema: {
      employeeCompanyId: z.number().int().describe("employeeCompanyId from strobbo_list_employees"),
      dateFrom: from("period").optional(),
      dateTo: to("period").optional(),
    },
    annotations: READ_ONLY,
    run: async ({ employeeCompanyId, dateFrom, dateTo }) =>
      clean(
        await client.request("GET /employees/{employeeCompanyId}/employments", {
          path: { employeeCompanyId },
          query: {
            startDate: dateFrom ? toStrobboTimestamp(dateFrom, "start") : undefined,
            endDate: dateTo ? toStrobboTimestamp(dateTo, "end") : undefined,
          },
        }),
      ),
  });

  // ---------- planning ----------

  tool("strobbo_list_planning", {
    title: "List planned shifts",
    description:
      "Planned shifts in a period: business date, start and end, break minutes, employee, workspace, work area, confirmed/rejected, remarks. " +
      "Returns totals (shifts, planned hours net of breaks) per day and per employee. Use for 'who works Saturday' or 'how many hours are planned next week'.",
    inputSchema: {
      dateFrom: from("planning period"),
      dateTo: to("planning period"),
      confirmed: z.boolean().optional().describe("Only confirmed (true) or unconfirmed (false) shifts"),
      rejected: z.boolean().optional().describe("Only rejected (true) or not rejected (false) shifts"),
      workspaceExternalNumber: z.string().optional().describe("Only shifts in this workspace"),
      employeeId: z.number().int().optional().describe("Only shifts whose employee.id equals this (filtered by this server)"),
      employeeNumber: z.string().optional().describe("Only shifts whose employee.employeeNumber equals this (filtered by this server)"),
      limit: limitArg(300),
    },
    annotations: READ_ONLY,
    run: async ({ dateFrom, dateTo, confirmed, rejected, workspaceExternalNumber, employeeId, employeeNumber, limit }) => {
      const res = await client.request("GET /planning", {
        query: { dateFrom: toStrobboTimestamp(dateFrom, "start"), dateTo: toStrobboTimestamp(dateTo, "end"), confirmed, rejected },
      });
      let rows = listOf(res, "GET /planning");
      if (workspaceExternalNumber) rows = rows.filter((r) => r.workspaceExternalNumber === workspaceExternalNumber);
      if (employeeId !== undefined) rows = rows.filter((r) => r.employee?.id === employeeId);
      if (employeeNumber !== undefined) rows = rows.filter((r) => r.employee?.employeeNumber === employeeNumber);
      const withHours = rows.map((r) => {
        const gross = hoursBetween(r.time?.start, r.time?.end);
        const net = gross === null ? null : round2(gross - (Number(r.breaktimeInMinutes) || 0) / 60);
        return { ...r, plannedHours: net };
      });
      const byDay = new Map<string, { businessDate: string; shifts: number; plannedHours: number }>();
      const byEmployee = new Map<string, { employeeId: number | null; employeeNumber: string | null; shifts: number; plannedHours: number }>();
      let total = 0;
      for (const r of withHours) {
        const h = r.plannedHours ?? 0;
        total += h;
        const d = String(r.businessDate ?? "unknown");
        const day = byDay.get(d) ?? { businessDate: d, shifts: 0, plannedHours: 0 };
        day.shifts += 1;
        day.plannedHours = round2(day.plannedHours + h);
        byDay.set(d, day);
        const k = String(r.employee?.id ?? "unknown");
        const emp = byEmployee.get(k) ?? { employeeId: r.employee?.id ?? null, employeeNumber: r.employee?.employeeNumber ?? null, shifts: 0, plannedHours: 0 };
        emp.shifts += 1;
        emp.plannedHours = round2(emp.plannedHours + h);
        byEmployee.set(k, emp);
      }
      return {
        summary: {
          shifts: withHours.length,
          plannedHours: round2(total),
          perDay: [...byDay.values()].sort((a, b) => a.businessDate.localeCompare(b.businessDate)),
          perEmployee: [...byEmployee.values()].sort((a, b) => b.plannedHours - a.plannedHours),
        },
        ...limitList(clean(withHours) as any[], limit),
      };
    },
  });

  tool("strobbo_list_open_shifts", {
    title: "List open shifts",
    description:
      "Open worktimes: shifts that still need people, per workspace and work area, with date, start, end, break, required and remaining amount, " +
      "skill level and status (AVAILABLE, NOT_AVAILABLE, SENT). Use for 'which shifts are still unfilled'.",
    inputSchema: {
      dateFrom: isoDate.describe("First date, YYYY-MM-DD"),
      dateTo: isoDate.describe("Last date, YYYY-MM-DD"),
      workspaceExternalNumber: z.string().optional(),
      workareaExternalId: z.number().optional(),
      workareaExternalNumber: z.string().optional(),
      page: z.number().int().min(1).default(1),
      size: z.number().int().min(1).max(500).default(100).describe("Page size (Strobbo requires one; default 100)"),
    },
    annotations: READ_ONLY,
    run: async (q) => {
      const res = await client.request("GET /planning/open-worktimes", { query: q });
      return { items: listOf(res, "GET /planning/open-worktimes"), page: res?.page ?? null };
    },
  });

  tool("strobbo_get_staffing_report", {
    title: "Staffing per time slot",
    description:
      "Requested versus actual number of people planned per 15, 30 or 60 minutes, per work area or summarized. " +
      "Use to spot under- or overstaffed hours in a planning period.",
    inputSchema: {
      dateFrom: from("period"),
      dateTo: to("period"),
      durationInMinutes: z.union([z.literal(15), z.literal(30), z.literal(60)]).default(60).describe("Slot length: 15, 30 or 60 minutes"),
      workspaces: z.array(z.number().int()).optional().describe("Workspace ids (from strobbo_list_workspaces) to include"),
      workareas: z.array(z.number().int()).optional().describe("Work area ids to include"),
      summarize: z.boolean().optional().describe("true = one total per slot instead of one row per work area"),
      limit: limitArg(500),
    },
    annotations: READ_ONLY,
    run: async ({ dateFrom, dateTo, durationInMinutes, workspaces, workareas, summarize, limit }) => {
      const res = await client.request("GET /planning/report", {
        query: {
          from: toStrobboTimestamp(dateFrom, "start"),
          to: toStrobboTimestamp(dateTo, "end"),
          durationInMinutes,
          workspaces,
          workareas,
          summarize,
        },
      });
      const rows = listOf(res, "GET /planning/report");
      const gaps = rows.filter((r) => typeof r.amount?.requested === "number" && typeof r.amount?.actual === "number" && r.amount.actual < r.amount.requested);
      return { understaffedSlots: gaps.length, ...limitList(rows, limit) };
    },
  });

  // ---------- time registration ----------

  tool("strobbo_list_time_registrations", {
    title: "List clockings",
    description:
      "Clock-in/clock-out registrations in a period: rounded and actual times, worked minutes, breaks, employee, workspace, work area, " +
      "validated and manual flags. Returns total worked hours and how many registrations are still open or not validated. " +
      "Use for 'who clocked in today', 'hours worked last week', or checking unvalidated clockings before payroll.",
    inputSchema: {
      dateFrom: from("period"),
      dateTo: to("period"),
      employeeId: z.number().int().optional().describe("Strobbo's employeeId filter; the documentation does not say which employee id it expects"),
      excludeOpen: z.boolean().optional().describe("Leave out registrations without a clock-out"),
      limit: limitArg(300),
    },
    annotations: READ_ONLY,
    run: async ({ dateFrom, dateTo, employeeId, excludeOpen, limit }) => {
      const res = await client.request("GET /clock/registered", {
        query: { dateFrom: toStrobboTimestamp(dateFrom, "start"), dateTo: toStrobboTimestamp(dateTo, "end"), employeeId, excludeOpen },
      });
      const rows = listOf(res, "GET /clock/registered");
      const minutes = rows.reduce((s, r) => s + (Number(r.workedTimeInMinutes) || 0), 0);
      return {
        summary: {
          registrations: rows.length,
          workedHours: round2(minutes / 60),
          open: rows.filter((r) => !r.time?.end && !r.timeActual?.end).length,
          notValidated: rows.filter((r) => r.validated === false).length,
          manual: rows.filter((r) => r.manual === true).length,
        },
        ...limitList(clean(rows) as any[], limit),
      };
    },
  });

  tool("strobbo_get_worked_hours_totals", {
    title: "Worked hours totals",
    description:
      "Total clocked minutes in a period, grouped by company, paygrade, statute and user group (Strobbo's timeclock aggregation). " +
      "Use for a quick total of hours worked without listing every clocking. Strobbo's documentation does not say whether dateTo is " +
      "inclusive (its example runs from 2024-01-01 to 2024-02-01), so compare with strobbo_list_time_registrations when the edge day matters.",
    inputSchema: {
      dateFrom: isoDate.describe("From date, YYYY-MM-DD"),
      dateTo: isoDate.describe("To date, YYYY-MM-DD (inclusive or exclusive is not documented)"),
    },
    annotations: READ_ONLY,
    run: async ({ dateFrom, dateTo }) => {
      const rows = listOf(await client.request("GET /timeclock-aggregation", { query: { dateFrom, dateTo } }), "GET /timeclock-aggregation");
      const minutes = rows.reduce((s, r) => s + (Number(r.totalWorkedTimeInMinutes) || 0), 0);
      return { totalWorkedHours: round2(minutes / 60), items: rows };
    },
  });

  // ---------- absences ----------

  tool("strobbo_list_absences", {
    title: "List absences",
    description:
      "Leave and absence entries in a period: employee, absence type and reporting code, date, minutes, day part, status (REQUESTED, APPROVED, REJECTED). " +
      "Use for 'who is off next week' or 'which leave requests are still open'. Strobbo pages this list with page and limit and does not " +
      "document the default page size; set limit and ask for the next page while a page comes back full.",
    inputSchema: {
      dateFrom: from("period"),
      dateTo: to("period"),
      status: z.array(z.enum(["REQUESTED", "APPROVED", "REJECTED"])).optional().describe("Only these statuses"),
      holidayTypeShowInPayroll: z.boolean().optional().describe("Only absence types that show in payroll"),
      holidayTypeExportPayroll: z.boolean().optional().describe("Only absence types exported to payroll"),
      page: z.number().int().min(1).optional(),
      limit: z.number().int().min(1).max(1000).optional().describe("Page size Strobbo applies"),
    },
    annotations: READ_ONLY,
    run: async ({ dateFrom, dateTo, ...rest }) => {
      const res = await client.request("GET /absences", {
        query: { dateFrom: toStrobboTimestamp(dateFrom, "start"), dateTo: toStrobboTimestamp(dateTo, "end"), ...rest },
      });
      // The OpenAPI document describes a single absence object here; a bare object with an id is treated as a list of one.
      const rows = res && !Array.isArray(res) && typeof res === "object" && "id" in res && !("items" in res) ? [res] : listOf(res, "GET /absences");
      const byStatus: Record<string, number> = {};
      for (const r of rows) byStatus[String(r.status ?? "unknown")] = (byStatus[String(r.status ?? "unknown")] ?? 0) + 1;
      return { total: rows.length, byStatus, items: clean(rows) };
    },
  });

  // ---------- payroll and cost ----------

  tool("strobbo_get_payroll_data", {
    title: "Payroll export lines",
    description:
      "The payroll lines Strobbo prepares for the social secretariat in a period: employee, date, amount, wage code, workspace and cost centre, " +
      "work area, start and end, type and statute. Use to check what will go to payroll or to total hours per wage code.",
    inputSchema: {
      dateFrom: from("payroll period"),
      dateTo: to("payroll period"),
      employeeNumber: z.string().optional().describe("Only this employee number"),
      inss: z.string().optional().describe("Only this national register number (INSZ)"),
      limit: limitArg(500),
    },
    annotations: READ_ONLY,
    run: async ({ dateFrom, dateTo, employeeNumber, inss, limit }) => {
      const res = await client.request("GET /payroll", {
        query: { dateFrom: toStrobboTimestamp(dateFrom, "start"), dateTo: toStrobboTimestamp(dateTo, "end"), employeeNumber, inss },
      });
      const rows = listOf(res, "GET /payroll");
      const byWageCode = new Map<string, { wageCode: string; lines: number; amount: number }>();
      for (const r of rows) {
        const k = String(r.wageCode ?? "none");
        const row = byWageCode.get(k) ?? { wageCode: k, lines: 0, amount: 0 };
        row.lines += 1;
        row.amount = round2(row.amount + (Number(r.amount) || 0));
        byWageCode.set(k, row);
      }
      return { summary: { lines: rows.length, byWageCode: [...byWageCode.values()] }, ...limitList(clean(rows) as any[], limit) };
    },
  });

  tool("strobbo_list_payroll_closures", {
    title: "List payroll closures",
    description:
      "Payroll periods that were closed in Strobbo, with start, end and when they were closed. Use to see whether a month is already closed before changing anything.",
    inputSchema: { dateFrom: isoDate.describe("First date, YYYY-MM-DD"), dateTo: isoDate.describe("Last date, YYYY-MM-DD") },
    annotations: READ_ONLY,
    run: async ({ dateFrom, dateTo }) => {
      const items = listOf(await client.request("GET /payroll/closures", { query: { dateFrom, dateTo } }), "GET /payroll/closures");
      return { items, total: items.length };
    },
  });

  tool("strobbo_get_cost_overview", {
    title: "Labour cost overview",
    description:
      "Hours worked and labour cost per moment and workspace in a period, with totals per workspace. " +
      "Use for 'what did staff cost last week per location'. Strobbo pages this list with page and limit (default page size not documented); " +
      "the totals cover only the rows of the page that came back.",
    inputSchema: {
      dateFrom: from("period"),
      dateTo: to("period"),
      page: z.number().int().min(1).optional(),
      limit: z.number().int().min(1).max(5000).optional().describe("Page size Strobbo applies"),
    },
    annotations: READ_ONLY,
    run: async ({ dateFrom, dateTo, page, limit }) => {
      const res = await client.request("GET /cost-overview", {
        query: { dateFrom: toStrobboTimestamp(dateFrom, "start"), dateTo: toStrobboTimestamp(dateTo, "end"), page, limit },
      });
      const rows = listOf(res, "GET /cost-overview");
      const byWs = new Map<string, { workspace: string; hoursWorked: number; cost: number }>();
      for (const r of rows) {
        const k = String(r.Workspace?.name ?? "unknown");
        const row = byWs.get(k) ?? { workspace: k, hoursWorked: 0, cost: 0 };
        row.hoursWorked = round2(row.hoursWorked + (Number(r.HoursWorked) || 0));
        row.cost = round2(row.cost + (Number(r.CostAmount) || 0));
        byWs.set(k, row);
      }
      const totals = [...byWs.values()];
      return {
        summary: {
          hoursWorked: round2(totals.reduce((s, r) => s + r.hoursWorked, 0)),
          cost: round2(totals.reduce((s, r) => s + r.cost, 0)),
          perWorkspace: totals,
        },
        items: rows,
      };
    },
  });

  tool("strobbo_get_report", {
    title: "Reporting module data",
    description:
      "Rows from Strobbo's reporting module for a period. report = planned-vs-clocked (planned against clocked hours per shift), revenue " +
      "(planned, target and actual revenue, hours, staff cost %, productivity per day and workspace), wages (hours, cost and wage per employee per day), " +
      "illness (sick hours and cost), payroll (hours per worktime type), leave-balance (initial and remaining leave per type), hourly-revenue. " +
      "Only works when the reporting module is enabled for the company; otherwise Strobbo answers 403. " +
      "Strobbo documents these dates only as 'date, YYYY-MM-DDTHH:mm:ss.sssZ'; this server sends Belgian midnight as a UTC timestamp, " +
      "so check that the first and last date in the rows are the ones you asked for.",
    inputSchema: {
      report: z.enum(Object.keys(REPORTS) as [keyof typeof REPORTS, ...(keyof typeof REPORTS)[]]),
      dateFrom: from("period"),
      dateTo: to("period"),
      language: z.enum(["nl", "fr", "en"]).optional().describe("Language of translated labels"),
      limit: limitArg(500),
    },
    annotations: READ_ONLY,
    run: async ({ report, dateFrom, dateTo, language, limit }) => {
      const op = REPORTS[report as keyof typeof REPORTS];
      const res = await client.request(op, {
        query: { dateFrom: toStrobboTimestamp(dateFrom, "start"), dateTo: toStrobboTimestamp(dateTo, "end"), language },
      });
      return { report, ...limitList(clean(listOf(res, op)) as any[], limit) };
    },
  });

  // ---------- writes (only with STROBBO_ALLOW_WRITE=1) ----------

  tool("strobbo_create_open_shift", {
    title: "Create an open shift",
    description:
      "Writes: creates an open worktime in Strobbo (a shift that still needs people) in one work area. Employees may see it and react. Returns the new id.",
    write: true,
    inputSchema: {
      workareaExternalId: z.number().describe("Work area external ID"),
      workareaExternalNumber: z.string().describe("Work area external number"),
      date: isoDate.describe("Date the work is needed, YYYY-MM-DD"),
      startTime: z.string().regex(/^\d{2}:\d{2}$/).describe("Start, HH:MM"),
      endTime: z.string().regex(/^\d{2}:\d{2}$/).describe("End, HH:MM"),
      breakTime: z.string().regex(/^\d{2}:\d{2}$/).describe("Expected break, HH:MM, e.g. 00:30"),
      requiredAmount: z.number().int().min(1).describe("Number of people needed"),
      requiredSkillLevel: z.number().optional(),
      userGroupExternalId: z.string().optional(),
      remarks: z.string().optional(),
    },
    annotations: WRITE,
    run: async (body) => client.request("POST /planning/open-worktimes", { body }),
  });

  tool("strobbo_delete_open_shift", {
    title: "Delete an open shift",
    description: "Writes: deletes one open worktime by id (from strobbo_list_open_shifts). Cannot be undone.",
    write: true,
    inputSchema: { openWorktimeId: z.number().int() },
    annotations: WRITE_DESTRUCTIVE,
    run: async ({ openWorktimeId }) => {
      await client.request("DELETE /planning/open-worktimes/{openWorktimeId}", { path: { openWorktimeId } });
      return { deleted: true, openWorktimeId };
    },
  });

  const money = z
    .object({ net: z.number().optional(), tax: z.number().optional(), gross: z.number().optional() })
    .describe("Amounts as net, tax and gross. Strobbo does not document the currency or define the three fields; net excluding VAT and gross including VAT is the likely reading");
  const plannedActual = z.object({ planned: money.optional(), actual: money.optional() });

  tool("strobbo_import_daily_revenue", {
    title: "Import daily revenue",
    description:
      "Writes: sends one day's revenue (and optionally food and other costs) for one workspace to Strobbo (POST /revenue/daily, 'Import daily revenue'). " +
      "Strobbo's revenue report shows staff cost percentages and productivity against revenue, so this changes what managers see there. " +
      "Strobbo's documentation does not say whether a second import for the same day replaces or adds to the first; check in Strobbo after the first import.",
    write: true,
    inputSchema: {
      date: isoDate.describe("Business date, YYYY-MM-DD"),
      workspaceExternalNumber: z.string().describe("Workspace externalNumber from strobbo_list_workspaces"),
      revenue: plannedActual.optional(),
      foodCosts: plannedActual.optional(),
      otherCosts: plannedActual.optional(),
      remarks: z.string().optional(),
    },
    annotations: WRITE,
    run: async ({ date, workspaceExternalNumber, revenue, foodCosts, otherCosts, remarks }) => {
      await client.request("POST /revenue/daily", {
        body: { date, workspace: { externalNumber: workspaceExternalNumber }, revenue, foodCosts, otherCosts, remarks },
      });
      return { imported: true, date, workspaceExternalNumber };
    },
  });

  return names;
}

/** Names of the tools that would be registered for a given write setting. */
export function toolNames(allowWrite: boolean): string[] {
  const server = new McpServer(SERVER_INFO);
  const client = new StrobboClient({ ...configFromEnv({}), allowWrite });
  return registerTools(server, client);
}
