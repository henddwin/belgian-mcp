// Tool definitions. Every endpoint used here is documented at https://developer.focus.teamleader.eu/docs/api
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { TeamleaderClient } from "./client.js";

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

/** "2026-01-31" -> "2026-01-31T00:00:00+00:00"; full timestamps pass through. */
export function toDateTime(d: string | undefined, endOfDay = false): string | undefined {
  if (!d) return undefined;
  if (/^\d{4}-\d{2}-\d{2}$/.test(d)) return `${d}T${endOfDay ? "23:59:59" : "00:00:00"}+00:00`;
  return d;
}

function daysBetween(fromIso: string, toIso: string): number {
  return Math.round((Date.parse(toIso) - Date.parse(fromIso)) / 86_400_000);
}

function clean<T extends Json>(o: T): T {
  for (const k of Object.keys(o)) {
    const v = o[k];
    if (v === undefined || v === null || (Array.isArray(v) && v.length === 0)) delete o[k];
  }
  return o;
}

function addMoney(acc: Record<string, number>, m?: { amount?: number; currency?: string } | null) {
  if (!m || typeof m.amount !== "number") return;
  const c = m.currency || "EUR";
  acc[c] = Math.round(((acc[c] ?? 0) + m.amount) * 100) / 100;
}

function primaryEmail(emails?: { type?: string; email?: string }[]) {
  return (emails ?? []).find((e) => e.type === "primary")?.email ?? emails?.[0]?.email;
}

// ---------- slim mappers (keep answers small; full records via the get_* tools) ----------

function slimCompany(c: Json) {
  return clean({
    id: c.id,
    name: c.name,
    status: c.status,
    vat_number: c.vat_number,
    national_identification_number: c.national_identification_number,
    email: primaryEmail(c.emails),
    phone: c.telephones?.[0]?.number,
    website: c.website,
    city: c.primary_address?.city ?? c.addresses?.[0]?.address?.city,
    country: c.primary_address?.country ?? c.addresses?.[0]?.address?.country,
    peppol_address: c.invoicing_preferences?.electronic_invoicing_address,
    responsible_user_id: c.responsible_user?.id,
    tags: c.tags,
    web_url: c.web_url,
  });
}

function slimContact(c: Json) {
  return clean({
    id: c.id,
    name: [c.first_name, c.last_name].filter(Boolean).join(" "),
    status: c.status,
    email: primaryEmail(c.emails),
    phone: c.telephones?.[0]?.number,
    language: c.language,
    city: c.primary_address?.city,
    companies: c.companies?.map((l: Json) => clean({ company_id: l.company?.id, position: l.position })),
    tags: c.tags,
    web_url: c.web_url,
  });
}

function slimDeal(d: Json, phaseNames?: Map<string, string>, userNames?: Map<string, string>) {
  return clean({
    id: d.id,
    title: d.title,
    reference: d.reference,
    status: d.status,
    customer: d.lead?.customer,
    contact_person_id: d.lead?.contact_person?.id,
    estimated_value: d.estimated_value,
    weighted_value: d.weighted_value,
    estimated_probability: d.estimated_probability,
    estimated_closing_date: d.estimated_closing_date,
    phase_id: d.current_phase?.id,
    phase: d.current_phase?.id ? phaseNames?.get(d.current_phase.id) : undefined,
    pipeline_id: d.pipeline?.id,
    responsible_user_id: d.responsible_user?.id,
    responsible_user: d.responsible_user?.id ? userNames?.get(d.responsible_user.id) : undefined,
    created_at: d.created_at,
    closed_at: d.closed_at,
    web_url: d.web_url,
  });
}

function slimInvoice(i: Json, today?: string) {
  const overdue = today && i.due_on && !i.paid && i.status === "outstanding" ? daysBetween(i.due_on, today) : undefined;
  return clean({
    id: i.id,
    invoice_number: i.invoice_number,
    invoice_date: i.invoice_date,
    due_on: i.due_on,
    days_overdue: overdue !== undefined && overdue > 0 ? overdue : undefined,
    status: i.status,
    paid: i.paid,
    sent: i.sent,
    invoicee: i.invoicee?.name,
    invoicee_vat: i.invoicee?.vat_number,
    customer: i.invoicee?.customer,
    total_excl_vat: i.total?.tax_exclusive,
    total_incl_vat: i.total?.tax_inclusive,
    due: i.total?.due,
    payment_reference: i.payment_reference,
    deal_id: i.deal?.id,
    project_id: i.project?.id,
    web_url: i.web_url,
  });
}

function slimQuotation(q: Json) {
  return clean({
    id: q.id,
    name: q.name,
    status: q.status,
    deal_id: q.deal?.id,
    total_excl_vat: q.total?.tax_exclusive,
    total_incl_vat: q.total?.tax_inclusive,
    expires_after: q.expiry?.expires_after,
    created_at: q.created_at,
    updated_at: q.updated_at,
  });
}

function hours(seconds?: number) {
  return typeof seconds === "number" ? Math.round((seconds / 3600) * 100) / 100 : undefined;
}

function slimProject(p: Json) {
  return clean({
    id: p.id,
    project_key: p.project_key,
    title: p.title,
    status: p.status,
    billing_method: p.billing_method,
    customers: p.customers,
    start_date: p.start_date,
    end_date: p.end_date,
    hours_tracked: hours(p.time_tracked?.value),
    hours_budget: hours(p.time_budget?.value),
    hours_estimated: hours(p.time_estimated?.value),
    price: p.price,
    amount_billed: p.amount_billed,
    amount_unbilled: p.amount_unbilled,
    amount_paid: p.amount_paid,
    external_budget: p.external_budget,
    external_budget_spent: p.external_budget_spent,
    cost: p.cost,
    margin: p.margin,
    margin_percentage: p.margin_percentage,
    owner_ids: p.owners?.map((o: Json) => o.id),
    deal_ids: p.deals?.map((d: Json) => d.id),
    quotation_ids: p.quotations?.map((q: Json) => q.id),
    created_at: p.created_at,
    updated_at: p.updated_at,
  });
}

function slimEvent(e: Json) {
  return clean({
    id: e.id,
    title: e.title,
    starts_at: e.starts_at,
    ends_at: e.ends_at,
    location: e.location,
    activity_type_id: e.activity_type?.id,
    attendees: e.attendees,
    links: e.links,
    description: e.description,
  });
}

// ---------- shared schemas ----------

const id = z.string().min(1).describe("Teamleader UUID");
const limit = (def: number, max: number) =>
  z.number().int().min(1).max(max).optional().describe(`Max results to return (default ${def}, max ${max})`);
const customerType = z.enum(["company", "contact"]);
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}/, "Use YYYY-MM-DD");

// ---------- registration ----------

export const TOOL_SPECS: ToolSpec[] = [];

export function registerTools(server: McpServer, client: TeamleaderClient, opts: ToolOptions): string[] {
  const today = opts.today ?? brusselsToday;
  const registered: string[] = [];

  function tool<S extends z.ZodRawShape>(
    name: string,
    write: boolean,
    summary: string,
    description: string,
    shape: S,
    handler: (args: z.infer<z.ZodObject<S>>) => Promise<unknown>,
  ) {
    if (!TOOL_SPECS.some((t) => t.name === name)) TOOL_SPECS.push({ name, write, summary });
    if (write && !opts.allowWrite) return;
    const desc = write ? `Writes: ${description}` : description;
    server.registerTool(
      name,
      {
        description: desc,
        inputSchema: shape as any,
        annotations: write
          ? { readOnlyHint: false, destructiveHint: false, openWorldHint: true }
          : { readOnlyHint: true, openWorldHint: true },
      },
      (async (args: any) => {
        try {
          return ok(await handler(args));
        } catch (e) {
          return fail(e);
        }
      }) as any,
    );
    registered.push(name);
  }

  // ----- cached lookups -----

  const users = () =>
    client.cached("users", LOOKUP_TTL, async () => {
      const { items } = await client.list("users.list", {}, 1000);
      return new Map<string, string>(items.map((u: Json) => [u.id, [u.first_name, u.last_name].filter(Boolean).join(" ")]));
    });

  /** pipelines with their phases in flow order */
  const pipelines = () =>
    client.cached("pipelines", LOOKUP_TTL, async () => {
      const { items } = await client.list("dealPipelines.list", {}, 200);
      const out: { id: string; name: string; phases: { id: string; name: string; probability?: number }[] }[] = [];
      for (const p of items as Json[]) {
        const phases = await client.list("dealPhases.list", { filter: { deal_pipeline_id: p.id } }, 200);
        out.push({
          id: p.id,
          name: p.name,
          phases: phases.items.map((ph: Json) => clean({ id: ph.id, name: ph.name, probability: ph.probability })),
        });
      }
      return out;
    });

  const phaseNames = async () => {
    const map = new Map<string, string>();
    for (const p of await pipelines()) for (const ph of p.phases) map.set(ph.id, `${ph.name} (${p.name})`);
    return map;
  };

  const safe = async <T>(p: Promise<T>, fallback: T): Promise<T> => {
    try {
      return await p;
    } catch {
      return fallback;
    }
  };

  // ===================== READ TOOLS =====================

  tool(
    "teamleader_get_current_user",
    false,
    "Who is logged in, and in which Teamleader account. Use to check the connection.",
    "Returns the logged-in Teamleader user (name, email, account id, time zone). Use first to check the connection works.",
    {},
    async () => (await client.call("users.me")).data,
  );

  tool(
    "teamleader_search_companies",
    false,
    "Find companies by name, VAT number, email, phone or tag.",
    "Search companies (organisations). `term` matches name, VAT number, emails and phone numbers. Use `vat_number` for an exact Belgian VAT lookup (e.g. BE0123456789). Returns id, name, VAT, KBO/enterprise number, city, Peppol address and web link per company. Use teamleader_get_company for deals and invoices.",
    {
      term: z.string().optional().describe("Free text: name, VAT number, email or phone"),
      vat_number: z.string().optional().describe("Exact VAT number, e.g. BE0123456789"),
      tags: z.array(z.string()).optional().describe("Only companies with all these tag names"),
      status: z.enum(["active", "deactivated"]).optional().describe("Default: both"),
      updated_since: z.string().optional().describe("ISO date-time, e.g. 2026-01-01T00:00:00+00:00"),
      limit: limit(25, 500),
    },
    async (a) => {
      const vat = a.vat_number?.replace(/[\s.]/g, "").toUpperCase();
      const filter = clean({ term: a.term, vat_number: vat, tags: a.tags, status: a.status, updated_since: toDateTime(a.updated_since) });
      const { items, truncated } = await client.list("companies.list", { filter, sort: [{ field: "name", order: "asc" }] }, a.limit ?? 25);
      return { count: items.length, truncated, companies: items.map(slimCompany) };
    },
  );

  tool(
    "teamleader_search_contacts",
    false,
    "Find contact people by name, email or phone, or all contacts of a company.",
    "Search contacts (people). `term` matches first/last name, email and phone. `company_id` returns the people linked to that company. Returns id, name, email, phone, linked companies.",
    {
      term: z.string().optional().describe("Free text: name, email or phone"),
      email: z.string().optional().describe("Exact primary email address"),
      company_id: z.string().optional().describe("Only contacts linked to this company"),
      tags: z.array(z.string()).optional(),
      status: z.enum(["active", "deactivated"]).optional(),
      limit: limit(25, 500),
    },
    async (a) => {
      const filter = clean({
        term: a.term,
        email: a.email ? { type: "primary", email: a.email } : undefined,
        company_id: a.company_id,
        tags: a.tags,
        status: a.status,
      });
      const { items, truncated } = await client.list("contacts.list", { filter }, a.limit ?? 25);
      return { count: items.length, truncated, contacts: items.map(slimContact) };
    },
  );

  tool(
    "teamleader_get_contact",
    false,
    "One contact with all details and linked companies.",
    "Full details of one contact: emails, phones, addresses, language, linked companies with position, tags, custom fields.",
    { id },
    async (a) => (await client.call("contacts.info", { id: a.id })).data,
  );

  tool(
    "teamleader_get_company",
    false,
    "One company with its people, deals and invoices in one answer.",
    "Full picture of one company: details (VAT, KBO number, addresses, Peppol address, payment term, remarks), linked contacts, its deals (newest first, with phase names) and its invoices (newest first, with days overdue). Use after teamleader_search_companies.",
    {
      id,
      include_deals: z.boolean().optional().describe("Default true"),
      include_invoices: z.boolean().optional().describe("Default true"),
      max_deals: limit(25, 200),
      max_invoices: limit(25, 200),
    },
    async (a) => {
      const customer = { type: "company", id: a.id };
      const [info, deals, invoices, phases, people] = await Promise.all([
        client.call("companies.info", { id: a.id, includes: "related_contacts" }),
        a.include_deals === false
          ? null
          : client.list("deals.list", { filter: { customer }, sort: [{ field: "created_at", order: "desc" }] }, a.max_deals ?? 25),
        a.include_invoices === false
          ? null
          : client.list("invoices.list", { filter: { customer }, sort: [{ field: "invoice_date", order: "desc" }] }, a.max_invoices ?? 25),
        safe(phaseNames(), new Map<string, string>()),
        safe(users(), new Map<string, string>()),
      ]);
      const t = today();
      const inv = invoices?.items ?? [];
      const outstanding: Record<string, number> = {};
      const overdue: Record<string, number> = {};
      for (const i of inv as Json[]) {
        if (i.status !== "outstanding") continue;
        addMoney(outstanding, i.total?.due);
        if (i.due_on && i.due_on < t) addMoney(overdue, i.total?.due);
      }
      return clean({
        company: info.data,
        deals: deals ? { count: deals.items.length, truncated: deals.truncated, items: deals.items.map((d) => slimDeal(d, phases, people)) } : undefined,
        invoices: invoices
          ? {
              count: inv.length,
              truncated: invoices.truncated,
              outstanding_in_these: outstanding,
              overdue_in_these: overdue,
              items: inv.map((i) => slimInvoice(i, t)),
            }
          : undefined,
      });
    },
  );

  tool(
    "teamleader_list_deals",
    false,
    "Deals filtered by status, phase, pipeline, owner, customer or closing date.",
    "List deals (sales opportunities). Filter by status (open/won/lost), phase, pipeline, responsible user, customer, or expected closing date range. Returns title, customer, value, weighted value, phase name, owner, closing date. Sort is newest first unless sort=weighted_value.",
    {
      term: z.string().optional().describe("Matches title, reference and customer name"),
      status: z.array(z.enum(["open", "won", "lost"])).optional(),
      phase_id: z.string().optional(),
      pipeline_id: z.string().optional(),
      responsible_user_id: z.string().optional(),
      customer_type: customerType.optional(),
      customer_id: z.string().optional(),
      closing_from: date.optional().describe("Expected closing date from (inclusive), YYYY-MM-DD"),
      closing_until: date.optional().describe("Expected closing date until (inclusive), YYYY-MM-DD"),
      sort: z.enum(["created_at", "weighted_value"]).optional(),
      limit: limit(50, 1000),
    },
    async (a) => {
      const filter = clean({
        term: a.term,
        status: a.status,
        phase_id: a.phase_id,
        pipeline_ids: a.pipeline_id ? [a.pipeline_id] : undefined,
        responsible_user_id: a.responsible_user_id,
        customer: a.customer_id ? { type: a.customer_type ?? "company", id: a.customer_id } : undefined,
        estimated_closing_date_from: a.closing_from,
        estimated_closing_date_until: a.closing_until,
      });
      const [{ items, truncated }, phases, people] = await Promise.all([
        client.list("deals.list", { filter, sort: [{ field: a.sort ?? "created_at", order: "desc" }] }, a.limit ?? 50),
        safe(phaseNames(), new Map<string, string>()),
        safe(users(), new Map<string, string>()),
      ]);
      return { count: items.length, truncated, deals: items.map((d) => slimDeal(d, phases, people)) };
    },
  );

  tool(
    "teamleader_get_deal",
    false,
    "One deal with phase history, quotations and lost reason.",
    "Full details of one deal: customer, contact person, value, probability, current phase, phase history (when it moved), linked quotation ids, lost reason, source.",
    { id },
    async (a) => {
      const [deal, phases] = await Promise.all([client.call("deals.info", { id: a.id }), safe(phaseNames(), new Map<string, string>())]);
      const d = deal.data as Json;
      return {
        ...d,
        current_phase_name: d.current_phase?.id ? phases.get(d.current_phase.id) : undefined,
        phase_history: (d.phase_history ?? []).map((h: Json) => ({ ...h, phase_name: phases.get(h.phase?.id) })),
      };
    },
  );

  tool(
    "teamleader_list_pipelines",
    false,
    "Deal pipelines and their phases (ids and names), in flow order.",
    "Lists every deal pipeline with its phases in order (id, name, default probability). Use to find a phase_id before filtering or moving deals.",
    {},
    async () => ({ pipelines: await pipelines() }),
  );

  tool(
    "teamleader_get_pipeline_summary",
    false,
    "Open deals per phase: count, total value, weighted value, past their closing date.",
    "Sales pipeline summary. For each pipeline and each phase (in flow order): number of open deals, total estimated value, total weighted value, and how many are past their expected closing date. Answers 'what is in our pipeline' and 'where are deals stuck'.",
    {
      pipeline_id: z.string().optional().describe("Only this pipeline (default: all)"),
      responsible_user_id: z.string().optional().describe("Only deals owned by this user"),
      max_deals: limit(1000, 5000).describe("Max open deals to read (default 1000, 100 per API call)"),
    },
    async (a) => {
      const all = await pipelines();
      const chosen = a.pipeline_id ? all.filter((p) => p.id === a.pipeline_id) : all;
      const filter = clean({
        status: ["open"],
        pipeline_ids: a.pipeline_id ? [a.pipeline_id] : undefined,
        responsible_user_id: a.responsible_user_id,
      });
      const { items, truncated } = await client.list("deals.list", { filter }, a.max_deals ?? 1000);
      const t = today();
      type Bucket = { count: number; estimated: Record<string, number>; weighted: Record<string, number>; past_closing_date: number };
      const byPhase = new Map<string, Bucket>();
      const bucket = (k: string) => {
        if (!byPhase.has(k)) byPhase.set(k, { count: 0, estimated: {}, weighted: {}, past_closing_date: 0 });
        return byPhase.get(k)!;
      };
      for (const d of items as Json[]) {
        const b = bucket(d.current_phase?.id ?? "unknown");
        b.count++;
        addMoney(b.estimated, d.estimated_value);
        addMoney(b.weighted, d.weighted_value);
        if (d.estimated_closing_date && d.estimated_closing_date < t) b.past_closing_date++;
      }
      const known = new Set<string>();
      const result = chosen.map((p) => {
        const total = { count: 0, estimated: {} as Record<string, number>, weighted: {} as Record<string, number> };
        const phases = p.phases.map((ph) => {
          known.add(ph.id);
          const b = byPhase.get(ph.id) ?? { count: 0, estimated: {}, weighted: {}, past_closing_date: 0 };
          total.count += b.count;
          for (const [c, v] of Object.entries(b.estimated)) addMoney(total.estimated, { amount: v, currency: c });
          for (const [c, v] of Object.entries(b.weighted)) addMoney(total.weighted, { amount: v, currency: c });
          return { phase_id: ph.id, phase: ph.name, open_deals: b.count, estimated_value: b.estimated, weighted_value: b.weighted, past_closing_date: b.past_closing_date };
        });
        return { pipeline_id: p.id, pipeline: p.name, open_deals: total.count, estimated_value: total.estimated, weighted_value: total.weighted, phases };
      });
      const other = [...byPhase.entries()].filter(([k]) => !known.has(k));
      return clean({
        as_of: t,
        open_deals_read: items.length,
        truncated,
        pipelines: result,
        deals_in_unlisted_phases: other.length ? Object.fromEntries(other.map(([k, b]) => [k, b.count])) : undefined,
      });
    },
  );

  tool(
    "teamleader_list_open_invoices",
    false,
    "Unpaid invoices with amount due, days overdue and ageing buckets.",
    "Outstanding (unpaid or partly paid) invoices, oldest due date first, with days overdue, plus totals: total due, total overdue, and ageing buckets (1-30, 31-60, 61-90, 90+ days overdue). Set overdue_only for the dunning list. Filter by customer or invoice date. Draft invoices are excluded (they are not booked yet).",
    {
      overdue_only: z.boolean().optional().describe("Only invoices past their due date"),
      customer_type: customerType.optional(),
      customer_id: z.string().optional(),
      invoice_date_after: date.optional().describe("Inclusive, YYYY-MM-DD"),
      invoice_date_before: date.optional().describe("Inclusive, YYYY-MM-DD"),
      max_read: limit(1000, 5000).describe("Max outstanding invoices to read for the totals (default 1000)"),
      limit: limit(50, 500).describe("Max invoices listed in the answer (default 50); totals cover all read"),
    },
    async (a) => {
      const filter = clean({
        status: ["outstanding"],
        customer: a.customer_id ? { type: a.customer_type ?? "company", id: a.customer_id } : undefined,
        invoice_date_after: a.invoice_date_after,
        invoice_date_before: a.invoice_date_before,
      });
      const { items, truncated } = await client.list("invoices.list", { filter, sort: [{ field: "invoice_date", order: "asc" }] }, a.max_read ?? 1000);
      const t = today();
      const totalDue: Record<string, number> = {};
      const totalOverdue: Record<string, number> = {};
      const ageing: Record<string, Record<string, number>> = { "1-30": {}, "31-60": {}, "61-90": {}, "90+": {} };
      const rows = (items as Json[]).map((i) => slimInvoice(i, t));
      for (const r of rows) {
        addMoney(totalDue, r.due);
        const d = r.days_overdue;
        if (d && d > 0) {
          addMoney(totalOverdue, r.due);
          addMoney(ageing[d <= 30 ? "1-30" : d <= 60 ? "31-60" : d <= 90 ? "61-90" : "90+"], r.due);
        }
      }
      const shown = rows
        .filter((r) => !a.overdue_only || (r.days_overdue ?? 0) > 0)
        .sort((x, y) => String(x.due_on ?? "").localeCompare(String(y.due_on ?? "")));
      return {
        as_of: t,
        outstanding_read: rows.length,
        truncated,
        total_due: totalDue,
        total_overdue: totalOverdue,
        overdue_count: rows.filter((r) => (r.days_overdue ?? 0) > 0).length,
        ageing_overdue: ageing,
        invoices: shown.slice(0, a.limit ?? 50),
        invoices_not_shown: Math.max(0, shown.length - (a.limit ?? 50)),
      };
    },
  );

  tool(
    "teamleader_list_invoices",
    false,
    "Invoices by status, customer, deal, project or date range.",
    "List invoices with filters: status (draft, outstanding, matched = paid), customer, deal, project, invoice date range, free text (number, PO number, payment reference, invoicee). Newest first.",
    {
      term: z.string().optional(),
      status: z.array(z.enum(["draft", "outstanding", "matched"])).optional().describe("matched = fully paid"),
      customer_type: customerType.optional(),
      customer_id: z.string().optional(),
      deal_id: z.string().optional(),
      project_id: z.string().optional(),
      invoice_date_after: date.optional(),
      invoice_date_before: date.optional(),
      limit: limit(50, 1000),
    },
    async (a) => {
      const filter = clean({
        term: a.term,
        status: a.status,
        customer: a.customer_id ? { type: a.customer_type ?? "company", id: a.customer_id } : undefined,
        deal_id: a.deal_id,
        project_id: a.project_id,
        invoice_date_after: a.invoice_date_after,
        invoice_date_before: a.invoice_date_before,
      });
      const { items, truncated } = await client.list("invoices.list", { filter, sort: [{ field: "invoice_date", order: "desc" }] }, a.limit ?? 50);
      const t = today();
      return { count: items.length, truncated, invoices: items.map((i) => slimInvoice(i, t)) };
    },
  );

  tool(
    "teamleader_get_invoice",
    false,
    "One invoice with lines, VAT breakdown, payments and payment term.",
    "Full details of one invoice: invoicee, lines, VAT per rate, totals, payments received, payment term, structured payment reference (+++…+++), linked deal/project.",
    { id },
    async (a) => (await client.call("invoices.info", { id: a.id })).data,
  );

  tool(
    "teamleader_list_quotations",
    false,
    "Quotations (offertes), optionally only those of one deal, with status and totals.",
    "List quotations with status (open, accepted, refused, expired), deal id and totals. With deal_id, returns only that deal's quotations. The API cannot filter by status or customer, so status filtering happens on the results read.",
    {
      deal_id: z.string().optional(),
      status: z.array(z.enum(["open", "accepted", "refused", "expired"])).optional(),
      limit: limit(50, 1000),
    },
    async (a) => {
      let filter: Json | undefined;
      if (a.deal_id) {
        const deal = (await client.call("deals.info", { id: a.deal_id })).data as Json;
        const ids = (deal.quotations ?? []).map((q: Json) => q.id);
        if (!ids.length) return { count: 0, quotations: [] };
        filter = { ids };
      }
      const max = a.status ? Math.max(a.limit ?? 50, 500) : (a.limit ?? 50);
      const { items, truncated } = await client.list("quotations.list", filter ? { filter } : {}, max);
      const rows = (items as Json[]).filter((q) => !a.status || a.status.includes(q.status)).map(slimQuotation);
      return { count: Math.min(rows.length, a.limit ?? 50), truncated, quotations: rows.slice(0, a.limit ?? 50) };
    },
  );

  tool(
    "teamleader_get_quotation",
    false,
    "One quotation with text, lines and totals.",
    "Full details of one quotation: name, status, text (Markdown), grouped lines, discounts, totals, expiry.",
    { id },
    async (a) => (await client.call("quotations.info", { id: a.id })).data,
  );

  tool(
    "teamleader_list_projects",
    false,
    "Projects (new Projects module) with hours tracked, budget, billed and margin.",
    "List projects from the new Projects module (projects-v2): title, status, customers, dates, hours tracked vs budget, price, billed, unbilled, margin. Filter by status (open, planned, running, overdue, over_budget, closed), customer, deal or free text. Accounts still on legacy Projects get a clear error.",
    {
      term: z.string().optional().describe("Matches project number, title, customer, assignee and owner names"),
      status: z.enum(["open", "planned", "running", "overdue", "over_budget", "closed"]).optional(),
      customer_type: customerType.optional(),
      customer_id: z.string().optional(),
      deal_id: z.string().optional(),
      limit: limit(50, 1000),
    },
    async (a) => {
      const filter = clean({
        term: a.term,
        status: a.status,
        customers: a.customer_id ? [{ type: a.customer_type ?? "company", id: a.customer_id }] : undefined,
        deal_ids: a.deal_id ? [a.deal_id] : undefined,
      });
      try {
        const { items, truncated } = await client.list("projects-v2/projects.list", { filter }, a.limit ?? 50);
        return { count: items.length, truncated, projects: items.map(slimProject) };
      } catch (e) {
        const status = await safe(client.call("accounts.projects-v2-status"), null as any);
        if (status?.data?.status === "legacy") {
          throw new Error(
            "This Teamleader account still uses the legacy Projects module; this server only reads the new Projects (projects-v2) API." +
              (status.data.will_be_automatically_switched_on ? ` Teamleader switches it on ${status.data.will_be_automatically_switched_on}.` : ""),
          );
        }
        throw e;
      }
    },
  );

  tool(
    "teamleader_get_project",
    false,
    "One project with budget, hours, billing, margin, plus time tracked per person.",
    "Full details of one project (new Projects module), plus a summary of the time tracked on it per user (hours, invoiceable hours).",
    { id, include_time: z.boolean().optional().describe("Default true: add time-tracking summary per user") },
    async (a) => {
      const [info, time, people] = await Promise.all([
        client.call("projects-v2/projects.info", { id: a.id }),
        a.include_time === false ? null : client.list("timeTracking.list", { filter: { relates_to: { type: "nextgenProject", id: a.id } } }, 2000),
        safe(users(), new Map<string, string>()),
      ]);
      return clean({
        project: info.data,
        time_tracked: time ? summariseTime(time.items as Json[], people, time.truncated) : undefined,
      });
    },
  );

  tool(
    "teamleader_list_time_tracked",
    false,
    "Tracked time in a period, per user, per project or customer, with totals.",
    "Time tracking entries in a date range, with totals: hours per user, invoiceable vs non-invoiceable hours, hours per day. Filter by user, project (new Projects module) or customer (company/contact the time was logged on).",
    {
      from: date.describe("Start date YYYY-MM-DD (inclusive)"),
      until: date.optional().describe("End date YYYY-MM-DD (inclusive, default today)"),
      user_id: z.string().optional(),
      project_id: z.string().optional().describe("New Projects module project id"),
      customer_type: customerType.optional(),
      customer_id: z.string().optional(),
      max_read: limit(2000, 10000),
      limit: limit(50, 1000).describe("Max entries listed (default 50); totals cover all read"),
    },
    async (a) => {
      const filter = clean({
        started_after: toDateTime(a.from),
        started_before: toDateTime(a.until ?? today(), true),
        user_id: a.user_id,
        relates_to: a.project_id ? { type: "nextgenProject", id: a.project_id } : undefined,
        subject: a.customer_id ? { type: a.customer_type ?? "company", id: a.customer_id } : undefined,
      });
      const [{ items, truncated }, people] = await Promise.all([
        client.list("timeTracking.list", { filter, sort: [{ field: "starts_on", order: "asc" }] }, a.max_read ?? 2000),
        safe(users(), new Map<string, string>()),
      ]);
      const entries = items as Json[];
      return {
        ...summariseTime(entries, people, truncated),
        entries: entries.slice(0, a.limit ?? 50).map((t) =>
          clean({
            id: t.id,
            user: people.get(t.user?.id) ?? t.user?.id,
            started_at: t.started_at,
            hours: hours(t.duration),
            description: t.description,
            subject: t.subject,
            invoiceable: t.invoiceable,
            billed_on_invoice: t.billing_info?.invoice?.id,
          }),
        ),
      };
    },
  );

  tool(
    "teamleader_list_users",
    false,
    "Team members (users) with id, name, email, function, status.",
    "List the Teamleader users (your own team, not customers): id, name, email, function, status. Use to resolve a person's name to a user id.",
    {
      term: z.string().optional().describe("Matches name, email and function"),
      status: z.array(z.enum(["active", "deactivated"])).optional().describe("Default: active only"),
    },
    async (a) => {
      const filter = clean({ term: a.term, status: a.status ?? ["active"] });
      const { items, truncated } = await client.list("users.list", { filter }, 1000);
      return {
        count: items.length,
        truncated,
        users: (items as Json[]).map((u) =>
          clean({ id: u.id, name: [u.first_name, u.last_name].filter(Boolean).join(" "), email: u.email, function: u.function, language: u.language, status: u.status }),
        ),
      };
    },
  );

  tool(
    "teamleader_list_events",
    false,
    "Calendar events (meetings, calls, tasks in the agenda) in a period.",
    "Calendar events between two dates, optionally for one user or linked to one company, contact or deal. Returns title, start, end, location, attendees and links.",
    {
      from: date.describe("YYYY-MM-DD"),
      until: date.describe("YYYY-MM-DD (inclusive)"),
      user_id: z.string().optional(),
      link_type: z.enum(["company", "contact", "deal"]).optional(),
      link_id: z.string().optional(),
      term: z.string().optional(),
      limit: limit(100, 1000),
    },
    async (a) => {
      const filter = clean({
        ends_after: toDateTime(a.from),
        starts_before: toDateTime(a.until, true),
        user_id: a.user_id,
        link: a.link_id ? { type: a.link_type ?? "company", id: a.link_id } : undefined,
        term: a.term,
      });
      const { items, truncated } = await client.list("events.list", { filter, sort: [{ field: "starts_at", order: "asc" }] }, a.limit ?? 100);
      return { count: items.length, truncated, events: items.map(slimEvent) };
    },
  );

  tool(
    "teamleader_list_activity_types",
    false,
    "Activity types (meeting, call, task, ...) with ids, needed to create events.",
    "Lists the account's calendar activity types (id and name). Needed for teamleader_create_event.",
    {},
    async () => (await client.list("activityTypes.list", {}, 200)).items,
  );

  // ===================== WRITE TOOLS (TEAMLEADER_ALLOW_WRITE=1) =====================

  const address = z
    .object({
      line_1: z.string(),
      postal_code: z.string(),
      city: z.string(),
      country: z.string().length(2).describe("ISO 3166 code, e.g. BE"),
    })
    .describe("Primary address");

  tool(
    "teamleader_create_company",
    true,
    "Create a company (name, VAT, email, phone, address, tags).",
    "creates a new company in Teamleader. Check with teamleader_search_companies (by VAT number) first to avoid duplicates. Returns the new company id.",
    {
      name: z.string().min(1),
      vat_number: z.string().optional().describe("e.g. BE0123456789"),
      email: z.string().optional(),
      phone: z.string().optional(),
      website: z.string().optional(),
      address: address.optional(),
      language: z.string().optional().describe("e.g. nl, fr, en, de"),
      responsible_user_id: z.string().optional(),
      tags: z.array(z.string()).optional(),
      remarks: z.string().optional().describe("Background information (Markdown)"),
    },
    async (a) => {
      const body = clean({
        name: a.name,
        vat_number: a.vat_number?.replace(/[\s.]/g, "").toUpperCase(),
        emails: a.email ? [{ type: "primary", email: a.email }] : undefined,
        telephones: a.phone ? [{ type: "phone", number: a.phone }] : undefined,
        website: a.website,
        addresses: a.address ? [{ type: "primary", address: a.address }] : undefined,
        language: a.language,
        responsible_user_id: a.responsible_user_id,
        tags: a.tags,
        remarks: a.remarks,
      });
      const res = await client.call("companies.add", body);
      return { created: "company", id: res?.data?.id };
    },
  );

  tool(
    "teamleader_create_contact",
    true,
    "Create a contact person, optionally linked to a company.",
    "creates a new contact (person). With company_id it is also linked to that company (with optional position). Check with teamleader_search_contacts first to avoid duplicates. Returns the new contact id.",
    {
      first_name: z.string().optional(),
      last_name: z.string().min(1),
      email: z.string().optional(),
      phone: z.string().optional(),
      mobile: z.string().optional(),
      language: z.string().optional().describe("e.g. nl, fr, en, de"),
      company_id: z.string().optional().describe("Link the contact to this company"),
      position: z.string().optional().describe("Job title at that company"),
      decision_maker: z.boolean().optional(),
      tags: z.array(z.string()).optional(),
      remarks: z.string().optional(),
    },
    async (a) => {
      const telephones = [
        ...(a.phone ? [{ type: "phone", number: a.phone }] : []),
        ...(a.mobile ? [{ type: "mobile", number: a.mobile }] : []),
      ];
      const res = await client.call(
        "contacts.add",
        clean({
          first_name: a.first_name,
          last_name: a.last_name,
          emails: a.email ? [{ type: "primary", email: a.email }] : undefined,
          telephones,
          language: a.language,
          tags: a.tags,
          remarks: a.remarks,
        }),
      );
      const contactId = res?.data?.id;
      let linked: string | undefined;
      if (a.company_id && contactId) {
        await client.call("contacts.linkToCompany", clean({ id: contactId, company_id: a.company_id, position: a.position, decision_maker: a.decision_maker }));
        linked = a.company_id;
      }
      return clean({ created: "contact", id: contactId, linked_to_company: linked });
    },
  );

  tool(
    "teamleader_add_note",
    true,
    "Add a note to a company, contact, deal, invoice, quotation or project.",
    "adds a note (shown in the timeline) to a company, contact, deal, invoice, quotation or project (nextgenProject). Returns the note id.",
    {
      subject_type: z.enum(["company", "contact", "deal", "invoice", "quotation", "nextgenProject"]),
      subject_id: z.string(),
      content: z.string().min(1),
      notify_user_ids: z.array(z.string()).optional().describe("Users to notify"),
    },
    async (a) => {
      const res = await client.call(
        "notes.create",
        clean({
          subject: { type: a.subject_type, id: a.subject_id },
          content: a.content,
          notify: a.notify_user_ids?.map((u) => ({ type: "user", id: u })),
        }),
      );
      return { created: "note", id: res?.data?.id };
    },
  );

  tool(
    "teamleader_schedule_call",
    true,
    "Schedule a call with a company or contact, optionally for a deal.",
    "schedules a call activity with a company or contact at a given time, optionally assigned to a user and linked to a deal. Returns the call id.",
    {
      customer_type: customerType,
      customer_id: z.string(),
      due_at: z.string().describe("ISO date-time, e.g. 2026-12-15T10:00:00+01:00"),
      description: z.string().optional(),
      assignee_user_id: z.string().optional(),
      deal_id: z.string().optional(),
    },
    async (a) => {
      const res = await client.call(
        "calls.add",
        clean({
          participant: { customer: { type: a.customer_type, id: a.customer_id } },
          due_at: a.due_at,
          description: a.description,
          assignee: a.assignee_user_id ? { type: "user", id: a.assignee_user_id } : undefined,
          deal_id: a.deal_id,
        }),
      );
      return { created: "call", id: res?.data?.id };
    },
  );

  tool(
    "teamleader_create_event",
    true,
    "Create a calendar event (meeting etc.) linked to a company, contact or deal.",
    "creates a calendar event. Get activity_type_id from teamleader_list_activity_types. Attendees are only allowed for meeting types; task types also need a work_type_id (not supported here). Returns the event id.",
    {
      title: z.string().min(1),
      activity_type_id: z.string(),
      starts_at: z.string().describe("ISO date-time"),
      ends_at: z.string().describe("ISO date-time"),
      description: z.string().optional(),
      location: z.string().optional(),
      attendee_user_ids: z.array(z.string()).optional(),
      attendee_contact_ids: z.array(z.string()).optional(),
      links: z.array(z.object({ type: z.enum(["company", "contact", "deal"]), id: z.string() })).optional(),
    },
    async (a) => {
      const attendees = [
        ...(a.attendee_user_ids ?? []).map((i) => ({ type: "user", id: i })),
        ...(a.attendee_contact_ids ?? []).map((i) => ({ type: "contact", id: i })),
      ];
      const res = await client.call(
        "events.create",
        clean({
          title: a.title,
          activity_type_id: a.activity_type_id,
          starts_at: a.starts_at,
          ends_at: a.ends_at,
          description: a.description,
          location: a.location,
          attendees,
          links: a.links,
        }),
      );
      return { created: "event", id: res?.data?.id };
    },
  );

  tool(
    "teamleader_create_deal",
    true,
    "Create a deal for a company or contact, in a chosen phase.",
    "creates a new deal for a company or contact. Optional: contact person, phase (from teamleader_list_pipelines; default = first phase of the default pipeline), estimated value in EUR, probability (0-1), expected closing date, owner. Returns the deal id.",
    {
      title: z.string().min(1),
      customer_type: customerType,
      customer_id: z.string(),
      contact_person_id: z.string().optional(),
      phase_id: z.string().optional(),
      estimated_value: z.number().optional(),
      currency: z.string().length(3).optional().describe("Default EUR"),
      estimated_probability: z.number().min(0).max(1).optional(),
      estimated_closing_date: date.optional(),
      responsible_user_id: z.string().optional(),
      summary: z.string().optional(),
    },
    async (a) => {
      const res = await client.call(
        "deals.create",
        clean({
          lead: clean({ customer: { type: a.customer_type, id: a.customer_id }, contact_person_id: a.contact_person_id }),
          title: a.title,
          summary: a.summary,
          phase_id: a.phase_id,
          responsible_user_id: a.responsible_user_id,
          estimated_value: a.estimated_value !== undefined ? { amount: a.estimated_value, currency: a.currency ?? "EUR" } : undefined,
          estimated_probability: a.estimated_probability,
          estimated_closing_date: a.estimated_closing_date,
        }),
      );
      return { created: "deal", id: res?.data?.id };
    },
  );

  tool(
    "teamleader_move_deal_phase",
    true,
    "Move a deal to another phase of its pipeline.",
    "moves a deal to another phase (phase ids from teamleader_list_pipelines). To mark a deal won or lost Teamleader has separate actions (deals.win / deals.lose), not exposed here.",
    { deal_id: z.string(), phase_id: z.string() },
    async (a) => {
      await client.call("deals.move", { id: a.deal_id, phase_id: a.phase_id });
      return { moved: a.deal_id, phase_id: a.phase_id };
    },
  );

  return registered;
}

function summariseTime(entries: Json[], people: Map<string, string>, truncated: boolean) {
  let total = 0;
  let invoiceable = 0;
  const perUser: Record<string, number> = {};
  const perDay: Record<string, number> = {};
  for (const t of entries) {
    const s = typeof t.duration === "number" ? t.duration : 0;
    total += s;
    if (t.invoiceable) invoiceable += s;
    const u = people.get(t.user?.id) ?? t.user?.id ?? "unknown";
    perUser[u] = (perUser[u] ?? 0) + s;
    const day = t.started_on ?? String(t.started_at ?? "").slice(0, 10);
    if (day) perDay[day] = (perDay[day] ?? 0) + s;
  }
  const toHours = (o: Record<string, number>) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, hours(v)]));
  return {
    entries_read: entries.length,
    truncated,
    total_hours: hours(total),
    invoiceable_hours: hours(invoiceable),
    non_invoiceable_hours: hours(total - invoiceable),
    hours_per_user: toHours(perUser),
    hours_per_day: toHours(perDay),
  };
}

/** Static list of every tool (read and write), for docs and mcp.json. */
export function allToolSpecs(client: TeamleaderClient): ToolSpec[] {
  const fake = { registerTool: () => undefined } as unknown as McpServer;
  registerTools(fake, client, { allowWrite: true });
  return [...TOOL_SPECS];
}

export const SERVER_NAME = "belgian-mcp-teamleader";
export const SERVER_VERSION = "0.1.0";

/** One MCP server instance with all tools registered (write tools only when allowWrite). */
export function createServer(client: TeamleaderClient, opts: ToolOptions): McpServer {
  const server = new McpServer(
    { name: SERVER_NAME, version: SERVER_VERSION },
    {
      instructions:
        "Teamleader Focus (Belgian CRM, invoicing, projects). Amounts are objects {amount, currency}. Ids are UUIDs. " +
        "Start with teamleader_search_companies or teamleader_search_contacts to find ids, then the get_* tools. " +
        (opts.allowWrite ? "Write tools are enabled: confirm with the user before creating or changing anything." : "Read-only mode."),
    },
  );
  registerTools(server, client, opts);
  return server;
}
