// Tool definitions. Every endpoint used here is documented at https://apidocs.officient.io/reference
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { withToolName, type OfficientClient } from "./client.js";

type Json = Record<string, any>;

export interface ToolOptions {
  allowWrite: boolean;
  /** today's date as YYYY-MM-DD, injectable for tests */
  today?: () => string;
}

export interface ToolSpec {
  name: string;
  write: boolean;
  summary: string;
}

const LOOKUP_TTL = 5 * 60_000;
/** fields of a person that are hidden unless include_sensitive is true */
export const SENSITIVE_PERSON_FIELDS = [
  "national_number",
  "social_security_nr",
  "bank_account_iban",
  "bank_account_bic",
  "civil_state",
  "spouse_has_income",
  "dependent_adults_below_65",
  "dependent_children",
  "dependent_adults_above_65",
  "dependent_disabled_children",
  "dependent_disabled_adults_below_65",
  "dependent_disabled_adults_above_65",
  "dependent_adults_needing_care_above_65",
];

// ---------- small helpers ----------

function ok(result: unknown) {
  return { content: [{ type: "text" as const, text: JSON.stringify(result, null, 1) }] };
}

function fail(e: unknown) {
  return { isError: true, content: [{ type: "text" as const, text: e instanceof Error ? e.message : String(e) }] };
}

function brusselsToday(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Brussels" }).format(new Date());
}

function clean<T extends Json>(o: T): T {
  for (const k of Object.keys(o)) {
    const v = o[k];
    if (v === undefined || v === null || v === "" || (Array.isArray(v) && v.length === 0)) delete o[k];
  }
  return o;
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const dateArg = (what: string) => z.string().regex(DATE, "use YYYY-MM-DD").describe(what);
const personId = z.number().int().positive().describe("Officient person id (from officient_search_people or officient_list_people)");

function hours(minutes: number): number {
  return Math.round((minutes / 60) * 100) / 100;
}

/** "HH:MM" from minutes after midnight (Officient start_time_minutes: 540 = 09:00) */
function clock(minutes: unknown): string | undefined {
  if (typeof minutes !== "number" || minutes < 0) return undefined;
  return `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
}

/** every {year, month} between two YYYY-MM-DD dates, inclusive */
export function monthsBetween(from: string, to: string): { year: number; month: number }[] {
  const out: { year: number; month: number }[] = [];
  let y = Number(from.slice(0, 4));
  let m = Number(from.slice(5, 7));
  const endY = Number(to.slice(0, 4));
  const endM = Number(to.slice(5, 7));
  while (y < endY || (y === endY && m <= endM)) {
    out.push({ year: y, month: m });
    if (++m > 12) {
      m = 1;
      y++;
    }
  }
  return out;
}

function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}

function slimEvent(e: Json) {
  return clean({
    id: e.id,
    date: e.date,
    name: e.name,
    event_type: e.event_type,
    custom_day_off_type_id: e.custom_day_off_type_id,
    type: e.type,
    working: e.working === 1,
    status: e.status,
    start: clock(e.start_time_minutes),
    duration_minutes: e.duration_minutes,
    duration_hours: typeof e.duration_minutes === "number" ? hours(e.duration_minutes) : undefined,
  });
}

function slimWage(w: Json) {
  return clean({
    id: w.id,
    start_date: w.start_date,
    end_date: w.end_date,
    type: w.type,
    rate: w.rate,
    currency: w.currency,
    estimated_monthly_total: w.estimated_monthly_total,
    estimated_monthly_cost: w.estimated_monthly_cost,
    registration_country_code: w.registration_country_code,
    weekly_time_engagement_minutes: w.weekly_time_engagement_minutes,
    weekly_hours: w.weekly_time_engagement_minutes
      ? hours(Object.values(w.weekly_time_engagement_minutes as Record<string, number>).reduce((a, b) => a + (Number(b) || 0), 0))
      : undefined,
    multiple_week_schedule: w.multiple_week_schedule,
    custom_payroll_data: w.custom_payroll_data,
    termination_reason: w.termination_reason,
    contract_index_number: w.contract_index_number,
  });
}

/** run fn over items with a small number of workers; the client's own throttle keeps us under the rate limit */
async function mapPool<T, R>(items: T[], workers: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(workers, items.length) }, async () => {
      for (;;) {
        const i = next++;
        if (i >= items.length) return;
        out[i] = await fn(items[i]);
      }
    }),
  );
  return out;
}

const TOOL_SPECS: ToolSpec[] = [];

// ---------- registration ----------

export function registerTools(server: McpServer, client: OfficientClient, opts: ToolOptions): string[] {
  const registered: string[] = [];
  const today = opts.today ?? brusselsToday;

  function tool<S extends z.ZodRawShape>(
    name: string,
    write: boolean | "destructive",
    summary: string,
    description: string,
    shape: S,
    handler: (args: z.infer<z.ZodObject<S>>) => Promise<unknown>,
  ) {
    const isWrite = write !== false;
    if (!TOOL_SPECS.some((t) => t.name === name)) TOOL_SPECS.push({ name, write: isWrite, summary });
    if (isWrite && !opts.allowWrite) return;
    const desc = isWrite ? `Writes: ${description}` : description;
    server.registerTool(
      name,
      {
        description: desc,
        inputSchema: shape as any,
        annotations: isWrite
          ? { readOnlyHint: false, destructiveHint: write === "destructive", openWorldHint: true }
          : { readOnlyHint: true, openWorldHint: true },
      },
      (async (args: any) => {
        try {
          return ok(await withToolName(name, () => handler(args) as Promise<unknown>));
        } catch (e) {
          return fail(e);
        }
      }) as any,
    );
    registered.push(name);
  }

  /** active people (id, name), cached for 5 minutes */
  const activePeople = () =>
    client.cached("people", LOOKUP_TTL, async () => {
      const page = await client.list<Json>("/people/list", {}, 3000);
      return page;
    });

  /** one month of one person's calendar, only days that have events */
  const monthEvents = async (id: number, year: number, month: number) => {
    const res = await client.get<Json>(`/calendar/${id}/${year}/${month}`, { filter: "days_with_events" });
    const days: Json[] = res?.data?.time_off ?? [];
    return {
      events: days.flatMap((d) => ((d.events ?? []) as Json[]).map((e): Json => ({ ...e, date: e.date ?? d.date, scheduled_minutes: d.scheduled_minutes }))),
      company_days_off: (res?.data?.company_days_off ?? []) as Json[],
    };
  };

  // ===================== READ TOOLS =====================

  tool(
    "officient_get_account",
    false,
    "The Officient account this server is connected to. Use to check the connection.",
    "Returns the connected Officient account: company_id, company_name and subdomain. Use it first to check that the token works. company_id is not a person id.",
    {},
    async () => {
      const res = await client.get<Json>("/account");
      return res?.data ?? res;
    },
  );

  tool(
    "officient_list_people",
    false,
    "All employees with id, name, work email, role and payroll link.",
    "Lists the people (employees, freelancers, interns) in the account: id, name, work email, role_name, archived flag and the linked payroll provider. Returns total_record_count. Use it to browse everyone or to get person ids; to find one person use officient_search_people. Archived people are left out unless include_archived is true.",
    {
      include_archived: z.boolean().optional().describe("also return archived (former) people; default false"),
      max: z.number().int().min(1).max(3000).optional().describe("maximum number of people to return; default 300"),
    },
    async (a) => {
      const page = await client.list<Json>("/people/list", { include_archived: a.include_archived ? 1 : undefined }, a.max ?? 300);
      return {
        total_record_count: page.total,
        returned: page.items.length,
        truncated: page.truncated,
        people: page.items.map((p) =>
          clean({
            id: p.id,
            name: p.name,
            email: p.email,
            role_name: p.role_name,
            archived: p.archived === 1,
            payroll_provider: p.payroll_provider,
            linked_payroll_provider_external_id: p.linked_payroll_provider_external_id,
            linked_integration_alias: p.linked_integration_alias,
          }),
        ),
      };
    },
  );

  tool(
    "officient_search_people",
    false,
    "Find a person by name, email or national number.",
    "Finds people by (partial) name, exact email or national number and returns id, name, email, whether the record is deleted, and which field matched. Officient checks national number first, then email, then name. Use it to turn a name into a person id. The national number is not echoed back in the results.",
    {
      name: z.string().optional().describe("full or partial name"),
      email: z.string().optional().describe("exact email address"),
      national_number: z.string().optional().describe("national (rijksregister) number; sensitive, use only when the user gave it"),
    },
    async (a) => {
      if (!a.name && !a.email && !a.national_number) throw new Error("Give at least one of name, email or national_number.");
      const res = await client.get<Json[] | Json>("/people/search", { name: a.name, email: a.email, national_number: a.national_number });
      const rows: Json[] = Array.isArray(res) ? res : Array.isArray((res as Json)?.data) ? (res as Json).data : [];
      return {
        count: rows.length,
        people: rows.map((p) => clean({ id: p.id, name: p.name, email: p.email, deleted: p.deleted === 1, matched_on: p.matched_on })),
      };
    },
  );

  tool(
    "officient_get_person",
    false,
    "One person's profile: contact details, team, role, manager, employment dates, custom fields.",
    "Returns one person's profile: name, work and personal email, phone, language, birthdate, address, emergency contact, team, current role, manager (current_reports_to), first and last employment date, linked payroll provider and custom fields. National number, social security number, bank account, civil state and dependants are hidden unless include_sensitive is true; ask for them only when the question needs them. Needs the personal.info:read scope.",
    {
      person_id: personId,
      include_sensitive: z.boolean().optional().describe("also return national number, bank account, civil state and dependants; default false"),
    },
    async (a) => {
      const res = await client.get<Json>(`/people/${a.person_id}/detail`);
      const p: Json = { ...(res?.data ?? {}) };
      delete p.avatar;
      if (!a.include_sensitive) {
        for (const k of SENSITIVE_PERSON_FIELDS) delete p[k];
        p.sensitive_fields_hidden = true;
      }
      p.archived = p.deleted === 1;
      return p;
    },
  );

  tool(
    "officient_list_teams",
    false,
    "Teams in the account (id and name).",
    "Lists all teams with id and name. It does not return team members: a person's team is in officient_get_person.",
    {},
    async () => {
      const res = await client.get<Json>("/teams/list");
      return { teams: res?.data ?? [] };
    },
  );

  tool(
    "officient_get_person_calendar",
    false,
    "One person's time off, sick days, overtime and scheduled hours for a year, month or day.",
    "Returns one person's calendar for a year, a month (give month) or a single day (give month and day): the days that have events (time off, sick days, education, overtime) with duration in minutes and hours, start time, approved or pending status, whether it counts as working time, plus the company days off (public holidays) and totals per event name. Set all_days to true to also get days without events with their scheduled minutes. Needs the calendar:read scope.",
    {
      person_id: personId,
      year: z.number().int().min(2000).max(2100),
      month: z.number().int().min(1).max(12).optional(),
      day: z.number().int().min(1).max(31).optional().describe("needs month"),
      all_days: z.boolean().optional().describe("return every day, not only days with events; default false"),
    },
    async (a) => {
      if (a.day && !a.month) throw new Error("day needs month.");
      const path = `/calendar/${a.person_id}/${a.year}${a.month ? `/${a.month}` : ""}${a.day ? `/${a.day}` : ""}`;
      const res = await client.get<Json>(path, { filter: a.all_days ? "all" : "days_with_events" });
      const days: Json[] = res?.data?.time_off ?? [];
      const totals: Record<string, { minutes: number; hours: number; events: number }> = {};
      const outDays = days
        .filter((d) => a.all_days || (d.events ?? []).length > 0)
        .map((d) => {
          const events = ((d.events ?? []) as Json[]).map((e) => {
            const t = (totals[e.name ?? e.event_type ?? "unknown"] ??= { minutes: 0, hours: 0, events: 0 });
            t.minutes += Number(e.duration_minutes) || 0;
            t.hours = hours(t.minutes);
            t.events++;
            return slimEvent({ ...e, date: undefined });
          });
          return clean({ date: d.date, scheduled_minutes: d.scheduled_minutes, events });
        });
      return { person_id: a.person_id, days: outDays, totals_per_event_name: totals, company_days_off: res?.data?.company_days_off ?? [] };
    },
  );

  tool(
    "officient_list_absences",
    false,
    "Who is off between two dates, across all employees or a chosen set.",
    "Answers 'who is on leave or sick between these dates': reads the calendar of every active person (or only person_ids) for the months in the range and returns, per person, the events in the range with date, name, duration and status. By default only non-working events are returned (holiday, sick day, other absences); set include_working to true to add overtime, education and remote work. This costs one API call per person per month, so on large accounts it takes several seconds (Officient allows 30 calls per 5 seconds); the range is limited to 62 days. Needs basics:read and calendar:read.",
    {
      from: dateArg("first day, YYYY-MM-DD; default today").optional(),
      to: dateArg("last day, YYYY-MM-DD; default 6 days after from").optional(),
      person_ids: z.array(z.number().int().positive()).max(500).optional().describe("only these people; default every active person"),
      include_working: z.boolean().optional().describe("also return events that count as working time (overtime, education); default false"),
      max_people: z.number().int().min(1).max(1000).optional().describe("stop after this many people; default 200"),
    },
    async (a) => {
      const from = a.from ?? today();
      const to = a.to ?? new Date(Date.parse(`${from}T00:00:00Z`) + 6 * 86_400_000).toISOString().slice(0, 10);
      if (to < from) throw new Error("to is before from.");
      if (daysBetween(from, to) > 62) throw new Error("The range is limited to 62 days. Ask per month, or use officient_get_person_calendar for one person.");
      const cap = a.max_people ?? 200;
      let people: { id: number; name?: string }[];
      let skipped = 0;
      let namesError: string | undefined;
      if (a.person_ids?.length) {
        const names = new Map<number, string>();
        try {
          for (const p of (await activePeople()).items) names.set(p.id, p.name);
        } catch (e) {
          // names are a convenience; ids still work without the basics:read scope, and the answer says so
          namesError = e instanceof Error ? e.message : String(e);
        }
        people = a.person_ids.map((id) => ({ id, name: names.get(id) }));
      } else {
        const all = await activePeople();
        people = all.items.map((p) => ({ id: p.id, name: p.name }));
        if (all.truncated) skipped += (all.total ?? people.length) - people.length;
      }
      if (people.length > cap) {
        skipped += people.length - cap;
        people = people.slice(0, cap);
      }
      const months = monthsBetween(from, to);
      const holidays = new Map<string, string>();
      const rows = await mapPool(people, 5, async (p) => {
        const events: Json[] = [];
        for (const m of months) {
          const cal = await monthEvents(p.id, m.year, m.month);
          for (const h of cal.company_days_off) if (h.date >= from && h.date <= to) holidays.set(h.date, h.name);
          for (const e of cal.events) {
            if (e.date < from || e.date > to) continue;
            if (!a.include_working && e.working === 1) continue;
            events.push(slimEvent(e));
          }
        }
        events.sort((x, y) => String(x.date).localeCompare(String(y.date)));
        return clean({
          person_id: p.id,
          name: p.name,
          days: new Set(events.map((e) => e.date)).size,
          total_hours: hours(events.reduce((s, e) => s + (Number(e.duration_minutes) || 0), 0)),
          events,
        });
      });
      const absent = rows.filter((r) => (r.events ?? []).length > 0);
      return {
        from,
        to,
        people_checked: people.length,
        people_not_checked: skipped,
        ...(skipped ? { note: `${skipped} people were not checked. Raise max_people or pass person_ids to cover them.` } : {}),
        ...(namesError ? { names_unavailable: `Names could not be read from /people/list: ${namesError}` } : {}),
        people_with_events: absent.length,
        company_days_off: [...holidays].sort().map(([date, name]) => ({ date, name })),
        absences: absent,
      };
    },
  );

  tool(
    "officient_get_leave_balances",
    false,
    "One person's yearly allowance per leave type, with what is already taken and planned.",
    "Returns, for one person and year, each event type with its limit (limit in days, limit in minutes, unlimited or leave accrual), the yearly maximum, the starting amount, whether approval is needed, and the minutes already booked in that year's calendar for that type (approved and pending separately). Use it for 'how many holidays does X have left'. The booked minutes are summed by this server from the yearly calendar by matching the event's custom_day_off_type_id to the limit's id; where a limit is in days, compare booked days with max_yearly_amount_days yourself, because the length of a day depends on the person's schedule. Needs calendar:read.",
    { person_id: personId, year: z.number().int().min(2000).max(2100).optional().describe("default the current year") },
    async (a) => {
      const year = a.year ?? Number(today().slice(0, 4));
      const limits = await client.get<Json>(`/calendar/${a.person_id}/events/types/${year}/limits`);
      const cal = await client.get<Json>(`/calendar/${a.person_id}/${year}`, { filter: "days_with_events" });
      const booked = new Map<string, { approved: number; pending: number; days: Set<string> }>();
      for (const d of (cal?.data?.time_off ?? []) as Json[]) {
        for (const e of (d.events ?? []) as Json[]) {
          const key = String(e.custom_day_off_type_id ?? "");
          if (!key) continue;
          const b = booked.get(key) ?? { approved: 0, pending: 0, days: new Set<string>() };
          const min = Number(e.duration_minutes) || 0;
          if (e.status === "pending") b.pending += min;
          else b.approved += min;
          b.days.add(e.date ?? d.date);
          booked.set(key, b);
        }
      }
      return {
        person_id: a.person_id,
        year,
        types: ((limits?.data ?? []) as Json[]).map((t) => {
          const b = booked.get(String(t.id));
          return clean({
            id: t.id,
            name: t.name,
            limitation: t.limitation,
            max_yearly_amount_days: t.limitation === "limit_in_days" ? t.max_yearly_amount_days : undefined,
            max_yearly_amount_minutes: t.limitation === "limit_in_minutes" ? t.max_yearly_amount_minutes : undefined,
            starting_amount_minutes: t.starting_amount_minutes,
            approval_needed: t.approval_needed === 1,
            allowed_selfservice: t.allowed_selfservice === 1,
            booked_approved_minutes: b?.approved ?? 0,
            booked_pending_minutes: b?.pending ?? 0,
            booked_dates: b ? b.days.size : 0,
          });
        }),
      };
    },
  );

  tool(
    "officient_list_leave_types",
    false,
    "The account's custom event types for a year (holiday, overtime, ...) with ids.",
    "Lists the custom calendar event types of a year: id, name, alias (the label users see), active flag, interpretation (time_off or overtime) and the codes of the linked payroll integration. Sick day and education are built in and not in this list. Use it to explain an event type or to get the custom_day_off_type_id for officient_add_calendar_event.",
    { year: z.number().int().min(2000).max(2100).optional().describe("default the current year") },
    async (a) => {
      const year = a.year ?? Number(today().slice(0, 4));
      const res = await client.get<Json>(`/calendar/events/types/${year}`);
      return {
        year,
        types: ((res?.data ?? []) as Json[]).map((t) =>
          clean({ id: t.id, name: t.name, alias: t.alias, active: t.active === 1, interpretation: t.interpretation, integrations: t.integrations }),
        ),
      };
    },
  );

  tool(
    "officient_list_leave_requests",
    false,
    "Calendar (time off) requests, pending or closed, with the requester.",
    "Lists calendar requests (requests for time off or other events that need approval): id, requester and status (pending or closed). Use status 'pending' for 'what is waiting for approval'. Details of one request, with its days and outcome, come from officient_get_leave_request.",
    {
      status: z.enum(["all", "pending", "closed"]).optional().describe("default pending"),
      max: z.number().int().min(1).max(600).optional().describe("default 90"),
    },
    async (a) => {
      const page = await client.list<Json>("/calendar/requests/list", { status: a.status ?? "pending" }, a.max ?? 90);
      return {
        status: a.status ?? "pending",
        returned: page.items.length,
        truncated: page.truncated,
        requests: page.items.map((r) => clean({ id: r.id, requester_id: r.requester?.id, requester: r.requester?.name, status: r.status })),
      };
    },
  );

  tool(
    "officient_get_leave_request",
    false,
    "One calendar request with its days, durations and outcome per day.",
    "Returns one calendar request: requester, status (pending or closed), type, and each requested event with date, name, duration, start time and outcome (pending, accepted or declined).",
    { request_id: z.number().int().positive() },
    async (a) => {
      const res = await client.get<Json>(`/calendar/requests/${a.request_id}/detail`);
      const r: Json = res?.data ?? {};
      return clean({
        id: r.id,
        requester_id: r.requester?.id,
        requester: r.requester?.name,
        status: r.status,
        type: r.type,
        events: ((r.events ?? []) as Json[]).map((e) =>
          clean({
            id: e.id,
            date: e.date,
            name: e.name,
            start: clock(e.start_time_minutes),
            duration_minutes: e.duration_minutes,
            duration_hours: typeof e.duration_minutes === "number" ? hours(e.duration_minutes) : undefined,
            outcome: e.outcome,
          }),
        ),
      });
    },
  );

  tool(
    "officient_get_wage",
    false,
    "One person's current wage and weekly schedule, or the full wage history.",
    "Returns one person's current wage record: type (employee or freelancer, paid monthly, hourly or daily, or unpaid intern), rate, currency, start and end date, estimated monthly employer cost with its components (social contributions, end-of-year bonus, holiday pay, custom components such as meal vouchers), weekly schedule in minutes per weekday and termination reason. Set history to true for every wage record the person has had. These are HR estimates entered in Officient, not payslips from the social secretariat. Needs the wages:read scope; this is sensitive data, use it only when the question is about pay or working time.",
    { person_id: personId, history: z.boolean().optional().describe("return all wage records instead of the current one; default false") },
    async (a) => {
      if (a.history) {
        const res = await client.get<Json>(`/wages/${a.person_id}/history`);
        const rows = ((res?.data ?? []) as Json[]).map(slimWage);
        rows.sort((x, y) => String(y.start_date ?? "").localeCompare(String(x.start_date ?? "")));
        return { person_id: a.person_id, wages: rows };
      }
      const res = await client.get<Json>(`/wages/${a.person_id}/current`);
      return { person_id: a.person_id, wage: res?.data ? slimWage(res.data) : null };
    },
  );

  tool(
    "officient_list_contracts",
    false,
    "Contract documents in Officient (id, name, owner), optionally for one person.",
    "Lists contract documents (employment contracts, addenda, policies to sign): id, name and the person it belongs to. The API has no person filter, so with person_id this tool reads the list and keeps that person's contracts. Signature status and dates come from officient_get_contract. Needs contracts:read.",
    {
      person_id: z.number().int().positive().optional().describe("only contracts of this person"),
      max: z.number().int().min(1).max(3000).optional().describe("maximum contracts to read from the API; default 600"),
    },
    async (a) => {
      const page = await client.list<Json>("/contracts/list", {}, a.max ?? 600);
      const rows = page.items
        .filter((c) => !a.person_id || c.owner?.id === a.person_id)
        .map((c) => clean({ id: c.id, name: c.name, person_id: c.owner?.id, person: c.owner?.name }));
      return { read: page.items.length, truncated: page.truncated, returned: rows.length, contracts: rows };
    },
  );

  tool(
    "officient_get_contract",
    false,
    "One contract with who signed and when; optionally a 30-second PDF link.",
    "Returns one contract: name, the person it belongs to, creation and sent dates, each signature (internal, employee or second internal signer, status, signer, date signed), deleted flag and custom fields. With include_pdf_link it adds a download URL for the PDF that is valid for 30 seconds, so request it only when the user wants to open the file right now.",
    { contract_id: z.number().int().positive(), include_pdf_link: z.boolean().optional() },
    async (a) => {
      const res = await client.get<Json>(`/contracts/${a.contract_id}/detail`);
      const c: Json = res?.data ?? {};
      const out: Json = clean({
        id: c.id,
        name: c.name,
        person_id: c.owner?.id,
        person: c.owner?.name,
        date_created: c.date_created,
        date_sent: c.date_sent,
        deleted: c.deleted === 1,
        signatures: ((c.signatures ?? []) as Json[]).map((s) =>
          clean({ type: s.type, status: s.status, signer_type: s.signer?.type, signer_id: s.signer?.id, signer: s.signer?.name, date_signed: s.date_signed }),
        ),
        custom_fields: c.custom_fields,
      });
      if (a.include_pdf_link) {
        const pdf = await client.get<Json>(`/contracts/${a.contract_id}/pdf`);
        out.pdf_download_url = pdf?.data?.download_url;
        out.pdf_link_valid_seconds = 30;
      }
      return out;
    },
  );

  tool(
    "officient_list_assets",
    false,
    "Company assets (laptops, phones, keycards) with owner, price, serial number.",
    "Lists assets handed out to people: id, name, owner, price, serial number and vendor. Give person_id for 'what does X have' (useful at offboarding). Vehicles are separate: see officient_list_vehicles.",
    {
      person_id: z.number().int().positive().optional().describe("only assets of this person"),
      max: z.number().int().min(1).max(3000).optional().describe("default 300"),
    },
    async (a) => {
      const page = await client.list<Json>("/assets/list", { person_id: a.person_id }, a.max ?? 300);
      return {
        returned: page.items.length,
        truncated: page.truncated,
        assets: page.items.map((x) =>
          clean({ id: x.id, name: x.name, owner_id: x.owner?.id, owner: x.owner?.name, price: x.price, serial_number: x.serial_number, vendor: x.vendor }),
        ),
      };
    },
  );

  tool(
    "officient_list_vehicles",
    false,
    "Fleet: cars, motorbikes and bicycles with owner and plate.",
    "Lists the vehicles in the fleet: id, type (car, motorbike, bicycle), brand, model, plate and the person who has it. Give person_id for one person's vehicles. Fuel, CO2, contract type and costs come from officient_get_vehicle.",
    {
      person_id: z.number().int().positive().optional().describe("only vehicles of this person"),
      max: z.number().int().min(1).max(3000).optional().describe("default 300"),
    },
    async (a) => {
      const page = await client.list<Json>("/fleet/list", { person_id: a.person_id }, a.max ?? 300);
      return {
        returned: page.items.length,
        truncated: page.truncated,
        vehicles: page.items.map((v) =>
          clean({ id: v.id, type: v.type, brand: v.brand, model: v.model, plate: v.plate, owner_id: v.owner?.id, owner: v.owner?.name }),
        ),
      };
    },
  );

  tool(
    "officient_get_vehicle",
    false,
    "One vehicle by id or plate: fuel, CO2, contract type, catalogue value, yearly cost.",
    "Returns one vehicle, looked up by id or by plate number: type, brand, model, fuel, plate, horsepower, CO2 in g/km, chassis number, supplier, contract type (buy, hire, op_lease, fin_lease), catalogue value, date of first registration, yearly base and operational cost, owner and custom fields (lease end dates are usually a custom field). Use it for company-car questions such as CO2 or benefit-in-kind inputs.",
    {
      vehicle_id: z.number().int().positive().optional(),
      plate: z.string().optional().describe("plate number, e.g. 1-ABC-123; used when vehicle_id is not given"),
    },
    async (a) => {
      if (!a.vehicle_id && !a.plate) throw new Error("Give vehicle_id or plate.");
      const res = a.vehicle_id
        ? await client.get<Json>(`/fleet/${a.vehicle_id}/detail`)
        : await client.get<Json>(`/fleet/plate/${encodeURIComponent(a.plate!)}/detail`);
      const v: Json = { ...(res?.data ?? {}) };
      if (v.owner) v.owner = clean({ id: v.owner.id, name: v.owner.name });
      v.deleted = v.deleted === 1;
      return v;
    },
  );

  tool(
    "officient_list_documents",
    false,
    "Documents filed on a person, asset or vehicle (file name, type, upload date).",
    "Lists the documents attached to a person (object_type employee), an asset or a vehicle (car): id, filename, size, document type, upload date and whether the employee sees it in self-service. It returns metadata only, never file contents. Needs the documents read scope.",
    {
      object_type: z.enum(["employee", "asset", "car"]),
      object_id: z.number().int().positive().describe("person id, asset id or vehicle id"),
      document_type: z.string().optional().describe("only documents of this document type"),
      max: z.number().int().min(1).max(1500).optional().describe("default 150"),
    },
    async (a) => {
      const page = await client.list<Json>(`/documents/${a.object_type}/${a.object_id}/list`, { document_type: a.document_type }, a.max ?? 150);
      return {
        returned: page.items.length,
        truncated: page.truncated,
        documents: page.items.map((d) =>
          clean({
            id: d.id,
            filename: d.filename,
            filesize_bytes: d.filesize_bytes,
            document_type: d.document_type,
            date_uploaded: d.date_uploaded,
            visible_in_selfservice: d.visible_in_selfservice === 1,
          }),
        ),
      };
    },
  );

  tool(
    "officient_list_expenses",
    false,
    "Approved expense claims of a year or month, with totals per person and payout status.",
    "Lists approved expenses of a year, or of one month when month is given: id, person, date, title, amount, category, kilometres, payout method and payout status, plus the total amount and a total per person. Officient files an expense under its approval date when it has one, otherwise under the expense date, so an expense made in May and approved in June is in June. Deleted expenses are left out unless include_deleted is true. Needs expenses:read.",
    {
      year: z.number().int().min(2000).max(2100),
      month: z.number().int().min(1).max(12).optional(),
      person_id: z.number().int().positive().optional().describe("keep only this person's expenses (filtered by this server)"),
      include_deleted: z.boolean().optional().describe("default false"),
      max: z.number().int().min(1).max(3000).optional().describe("maximum expenses to read; default 600"),
    },
    async (a) => {
      const page = await client.list<Json>(`/expenses/list/${a.year}${a.month ? `/${a.month}` : ""}`, { include_deleted: a.include_deleted ? 1 : 0 }, a.max ?? 600);
      const rows = page.items.filter((e) => !a.person_id || e.employee_id === a.person_id);
      let names = new Map<number, string>();
      let namesError: string | undefined;
      try {
        names = new Map((await activePeople()).items.map((p) => [p.id as number, p.name as string]));
      } catch (e) {
        // names are a convenience; the list still works without the basics:read scope, and the answer says so
        namesError = e instanceof Error ? e.message : String(e);
      }
      const perPerson: Record<string, number> = {};
      let total = 0;
      for (const e of rows) {
        const amount = Number(e.price) || 0;
        total += amount;
        const key = names.get(e.employee_id) ?? String(e.employee_id);
        perPerson[key] = Math.round(((perPerson[key] ?? 0) + amount) * 100) / 100;
      }
      return {
        year: a.year,
        month: a.month,
        read: page.items.length,
        truncated: page.truncated,
        returned: rows.length,
        ...(namesError ? { names_unavailable: `Names could not be read from /people/list, totals are keyed by person id: ${namesError}` } : {}),
        total_amount: Math.round(total * 100) / 100,
        total_per_person: perPerson,
        expenses: rows.map((e) =>
          clean({
            id: e.id,
            person_id: e.employee_id,
            person: names.get(e.employee_id),
            date: e.date,
            date_approved: e.date_approved,
            title: e.title,
            description: e.description,
            amount: e.price,
            status: e.status,
            expense_category_id: e.expense_category_id || undefined,
            distance_km: e.distance,
            price_per_kilometer: e.price_per_kilometer,
            payout_method: e.payout_method,
            payout_status: e.payout_status,
            payout_period: e.payout_period,
            payout_year: e.payout_year,
          }),
        ),
      };
    },
  );

  tool(
    "officient_list_dimonas",
    false,
    "Belgium: the Dimona declarations of one person (IN, OUT, status, contract dates).",
    "Belgian payroll only. Lists the Dimona declarations (the mandatory notice to the RSZ/ONSS when someone starts or stops working) recorded for one person: Dimona number, type (IN, OUT, EDIT, CANCEL), contract start and end date, status (success, pending, failed, blocked) and whether it was sent through Officient. Use it to check that a new hire was declared before the first working day. Needs the legal:read scope.",
    { person_id: personId },
    async (a) => {
      const res = await client.get<Json>(`/legal/dimonas/${a.person_id}/list`);
      return {
        person_id: a.person_id,
        dimonas: ((res?.dimonas ?? []) as Json[]).map((d) =>
          clean({
            dimona_number: d.dimona_number,
            type: d.type,
            contract_start_date: d.contract_start_date,
            contract_end_date: d.contract_end_date,
            status: d.status,
            initiated_via_officient: d.initiated_via_officient === 1,
          }),
        ),
      };
    },
  );

  tool(
    "officient_list_people_changes",
    false,
    "Which personal data changed in the last days (at most 7), per person.",
    "Returns the change log of personal data for the last days (Officient keeps at most one week): per change the time, the person and the names of the fields that changed. Use it for 'what changed in HR data this week', for example before a payroll run. The old and new values are left out unless include_values is true, because they can contain national numbers or bank accounts. Needs personal.info:read.",
    {
      since_days: z.number().int().min(1).max(7).optional().describe("how many days back; default 7, the maximum the API allows"),
      include_values: z.boolean().optional().describe("also return the changed values as Officient sends them; default false"),
    },
    async (a) => {
      // stay one minute inside the API's one-week limit
      const since = Math.floor(Date.now() / 1000) - (a.since_days ?? 7) * 86_400 + 60;
      const res = await client.get<Json>("/people/change_history", { since_timestamp: since });
      const logs: Json[] = res?.logs ?? [];
      return {
        since: new Date(since * 1000).toISOString(),
        changes: logs.map((l) =>
          clean({
            at: typeof l.timestamp === "number" ? new Date(l.timestamp * 1000).toISOString() : l.timestamp,
            person_id: l.employee_id,
            changed_fields: l.changed_values && typeof l.changed_values === "object" ? Object.keys(l.changed_values) : undefined,
            changed_values: a.include_values ? l.changed_values : undefined,
          }),
        ),
      };
    },
  );

  // ===================== WRITE TOOLS =====================

  tool(
    "officient_add_person",
    true,
    "Create a new person (name, emails, phone).",
    "creates a new person in Officient with a name and optionally work email, personal email and phone. Officient does not add a wage, contract or assets, and this does not send a Dimona. Returns the new person id. Search first to avoid duplicates. Needs the basics:write scope.",
    {
      name: z.string().min(1).describe("full name"),
      email: z.string().optional().describe("work email"),
      personal_email: z.string().optional(),
      phone: z.string().optional(),
    },
    async (a) => {
      const res = await client.request<Json>("POST", "/people/add", { body: clean({ ...a }) });
      return { created_person_id: res?.data?.id };
    },
  );

  tool(
    "officient_set_person_role",
    true,
    "Set a person's role (function title) from a start date.",
    "sets the role (function description, e.g. 'Team manager') of a person, starting on start_date (default today). The previous role stays in the role history. Needs the basics:write scope.",
    { person_id: personId, new_role: z.string().min(1), start_date: dateArg("YYYY-MM-DD; default today").optional() },
    async (a) => {
      await client.request("PUT", `/people/${a.person_id}/role`, { body: clean({ new_role: a.new_role, start_date: a.start_date }) });
      return { person_id: a.person_id, role: a.new_role, start_date: a.start_date ?? today() };
    },
  );

  tool(
    "officient_add_calendar_event",
    true,
    "Add time off, sick days or other events to a person's calendar.",
    "adds events to a person's calendar: a sick day (type sick_day), an education day (type education) or a custom type such as holiday or overtime (type custom with custom_day_off_type_id from officient_list_leave_types). Give one entry per date; all dates must be in the same year. duration_minutes can be a number or 'all_day' (the scheduled hours of that day). The event is written straight into the calendar that feeds payroll, and Officient refuses it when the person's limit for that type is used up. Needs the calendar:write scope.",
    {
      person_id: personId,
      type: z.enum(["sick_day", "education", "custom"]),
      custom_day_off_type_id: z.string().optional().describe("required when type is custom"),
      events: z
        .array(
          z.object({
            date: dateArg("YYYY-MM-DD"),
            start_time_minutes: z.number().int().min(0).max(1439).optional().describe("minutes after midnight; default 540 (09:00)"),
            duration_minutes: z.union([z.number().int().positive(), z.literal("all_day")]).optional().describe("default all_day"),
          }),
        )
        .min(1)
        .max(60),
    },
    async (a) => {
      if (a.type === "custom" && !a.custom_day_off_type_id) throw new Error("custom_day_off_type_id is required when type is custom.");
      if (new Set(a.events.map((e) => e.date.slice(0, 4))).size > 1) throw new Error("All events in one call must be in the same year.");
      const events = a.events.map((e) => ({ date: e.date, start_time_minutes: e.start_time_minutes ?? 540, duration_minutes: e.duration_minutes ?? "all_day" }));
      await client.request("POST", `/calendar/${a.person_id}/events/add`, {
        body: clean({ type: a.type, custom_day_off_type_id: a.type === "custom" ? a.custom_day_off_type_id : undefined, events }),
      });
      return { person_id: a.person_id, type: a.type, added: events };
    },
  );

  tool(
    "officient_delete_calendar_event",
    "destructive",
    "Remove one event (for example a day off) from a person's calendar.",
    "removes one event from a person's calendar, for example a day off booked by mistake. This cannot be undone through the API. event_id comes from officient_get_person_calendar. Needs the calendar:write scope.",
    { person_id: personId, event_id: z.number().int().positive() },
    async (a) => {
      await client.request("DELETE", `/calendar/${a.person_id}/events/${a.event_id}`);
      return { person_id: a.person_id, deleted_event_id: a.event_id };
    },
  );

  tool(
    "officient_request_contract_signature",
    true,
    "Email the signers an invitation to sign an existing contract.",
    "sends an email from Officient that invites the signers to sign an existing contract, with an optional plain-text message. This contacts a person outside this conversation, so confirm the contract and the recipient with the user first. Needs the contracts write scope.",
    { contract_id: z.number().int().positive(), optional_message: z.string().max(2000).optional().describe("plain text added to the invitation email") },
    async (a) => {
      await client.request("POST", "/contracts/signature/request", { body: clean({ contract_id: a.contract_id, optional_message: a.optional_message }) });
      return { contract_id: a.contract_id, signature_requested: true };
    },
  );

  return registered;
}

/** Static list of every tool (read and write), for docs and mcp.json. */
export function allToolSpecs(client: OfficientClient): ToolSpec[] {
  const fake = { registerTool: () => undefined } as unknown as McpServer;
  registerTools(fake, client, { allowWrite: true });
  return [...TOOL_SPECS];
}

export const SERVER_NAME = "belgian-mcp-officient";
export const SERVER_VERSION = "0.1.0";

/** One MCP server instance with all tools registered (write tools only when allowWrite). */
export function createServer(client: OfficientClient, opts: ToolOptions): McpServer {
  const server = new McpServer(
    { name: SERVER_NAME, version: SERVER_VERSION },
    {
      instructions:
        "Officient (Exact Officient), a Belgian HR platform. A person is an employee; ids are integers. Durations are in minutes, dates are YYYY-MM-DD. " +
        "Start with officient_search_people or officient_list_people to get a person id, then the per-person tools. " +
        "This is personal data: read only what the question needs, and do not ask for sensitive fields or wages unless the question is about them. " +
        (opts.allowWrite ? "Write tools are enabled: confirm with the user before creating, changing or deleting anything." : "Read-only mode."),
    },
  );
  registerTools(server, client, opts);
  return server;
}
