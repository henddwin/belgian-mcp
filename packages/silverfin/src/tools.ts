// Tool definitions. Every endpoint used here is documented at https://developer.silverfin.com/reference
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { PAGE_SIZE, SMALL_PAGE_SIZE, type FormFields, type SilverfinClient } from "./client.js";

type Json = Record<string, any>;

export interface ToolOptions {
  allowWrite: boolean;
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

function clean<T extends Json>(o: T): T {
  for (const k of Object.keys(o)) {
    const v = o[k];
    if (v === undefined || v === null || v === "" || (Array.isArray(v) && v.length === 0)) delete o[k];
  }
  return o;
}

/** Silverfin returns amounts as decimal strings ("-2500.0"). Sum them in cents to avoid float drift. */
export function toCents(value: unknown): number | undefined {
  if (value === undefined || value === null || value === "") return undefined;
  const n = Number(value);
  return Number.isFinite(n) ? Math.round(n * 100) : undefined;
}

function addCents(acc: Record<string, number>, key: string, value: unknown) {
  const c = toCents(value);
  if (c === undefined) return;
  acc[key] = (acc[key] ?? 0) + c;
}

function fromCents(acc: Record<string, number>): Record<string, number> {
  return Object.fromEntries(
    Object.entries(acc)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([k, v]) => [k, v / 100]),
  );
}

function countBy<T>(rows: T[], key: (row: T) => string | undefined): Record<string, number> {
  const out: Record<string, number> = {};
  for (const r of rows) {
    const k = key(r);
    if (k !== undefined) out[k] = (out[k] ?? 0) + 1;
  }
  return out;
}

// ---------- slim mappers (keep answers small) ----------

function slimCompany(c: Json) {
  return clean({
    id: c.id,
    name: c.name,
    file_code: c.file_code,
    vat: c.vat,
    organisation_form: c.organisation_form,
    company_type: c.company_type,
    city: c.city,
    country: c.country,
    year_end: c.year_end,
    periods_per_year: c.periods_per_year,
    currency: c.currency,
    group_ids: c.group_ids,
    accountancy_synchronisation_entity_type: c.accountancy_synchronisation_entity_type,
    created_at: c.created_at,
  });
}

function slimUser(u: Json | undefined | null) {
  if (!u || typeof u !== "object") return undefined;
  return clean({ id: u.id, name: u.name, email: u.email, external: u.external });
}

function slimAccount(a: Json) {
  return clean({
    id: a.id,
    number: a.number,
    name: a.name,
    original_number: a.original_number !== a.number ? a.original_number : undefined,
    original_name: a.original_name !== a.name ? a.original_name : undefined,
    account_type: a.account_type,
    mapped: a.mapped,
  });
}

/** preparation and review fields, present only when include_preparation_and_review was asked */
function reviewFields(r: Json) {
  return {
    preparation_status: r.preparation_status,
    prepared_by: r.preparation?.prepared_by?.name,
    prepared_at: r.preparation?.prepared_at,
    review_status: r.review_status,
    reviews: (r.reviews ?? []).map((v: Json) =>
      clean({ reviewed_by: v.reviewed_by?.name, reviewed_at: v.reviewed_at, outdated_at: v.outdated_at }),
    ),
  };
}

function slimDocument(d: Json) {
  return clean({ id: d.id, file_name: d.file_name, download_url: d.download_url });
}

function slimRemark(r: Json) {
  return clean({
    id: r.id,
    created_at: r.created_at,
    author: r.author?.name,
    owner: r.owner,
    text: r.text,
    todo: r.todo,
    done_at: r.done_at,
    done_by: r.done_by?.name,
    sticky: r.sticky || undefined,
    tags: r.tags,
    followers: (r.followers ?? []).map((f: Json) => f.name),
    documents: (r.documents ?? []).map(slimDocument),
    html_url: r.html_url,
  });
}

function slimAdjustment(a: Json) {
  return clean({
    id: a.id,
    posted_at: a.posted_at,
    category: a.category,
    tags: a.tags,
    original_adjustment: a.original_adjustment,
    transactions: (a.transactions ?? []).map((t: Json) =>
      clean({
        account_number: t.account?.number,
        account_name: t.account?.name,
        account_type: t.account?.account_type,
        value: t.value,
        description: t.description,
      }),
    ),
  });
}

// ---------- shared input shapes ----------

const id = z.number().int().positive();
const companyId = id.describe("Company id (from silverfin_search_companies)");
const periodId = id.describe("Period id (from silverfin_list_periods)");
const limit = (dflt: number, max = 2000) =>
  z.number().int().min(1).max(max).optional().describe(`Maximum rows to read (default ${dflt}). The answer says truncated: true when more exist.`);
const accountType = z.enum(["asset", "liability", "income", "expense", "equity"]);

export const TOOL_SPECS: ToolSpec[] = [];

export function registerTools(server: McpServer, client: SilverfinClient, opts: ToolOptions): string[] {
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

  const period = (a: { company_id: number; period_id: number }) => `/companies/${a.company_id}/periods/${a.period_id}`;

  // ===================== READ TOOLS =====================

  tool(
    "silverfin_get_current_user",
    false,
    "Who is logged in, and which accounting firm the connection is scoped to. Use to check the connection.",
    "Returns the logged-in Silverfin user (id, name, email, locale) and the firm (id, name, country) every other tool is scoped to. Use it first to check that the connection works.",
    {},
    async () => {
      const firm = await client.cached("firm", LOOKUP_TTL, () => client.get("/user/firm"));
      const user = await client.get("/user");
      return {
        firm: clean({ id: firm?.id, name: firm?.name, country: firm?.country }),
        user: clean({ id: user?.id, name: user?.name, email: user?.email, locale: user?.locale, external: user?.external }),
      };
    },
  );

  tool(
    "silverfin_search_companies",
    false,
    "Find client companies of the firm by name, VAT number, registration number, file code, type, country or group.",
    "Returns the firm's client companies (id, name, file code, VAT number, legal form, type, city, country, year end, periods per year), ordered by name. Filter by part of the name, the exact VAT number, the exact registration number, the file code, the company type, the country or a group. Use it to find the company id every other tool needs. Archived companies are left out unless include_archived is true.",
    {
      query: z.string().optional().describe("Part of the company name, not case sensitive"),
      vat_number: z.string().optional().describe("Exact VAT number as stored in Silverfin"),
      registration_number: z.string().optional().describe("Exact registration number as stored in Silverfin"),
      file_code: z.string().optional().describe("The firm's own file code of the client"),
      company_type: z.enum(["regular", "analytical", "consolidation", "sole_trader", "personal"]).optional(),
      country: z.string().optional().describe("Country as the `country` field returns it, not case sensitive"),
      group_id: id.optional().describe("Only companies in this group"),
      include_archived: z.boolean().optional(),
      limit: limit(200),
    },
    async (a) => {
      const res = await client.list(
        "/companies",
        {
          query: a.query,
          vat_number: a.vat_number,
          registration_number: a.registration_number,
          file_code: a.file_code,
          company_type: a.company_type,
          country: a.country,
          group_id: a.group_id,
          include_archived: a.include_archived,
        },
        a.limit ?? 200,
      );
      return { count: res.items.length, truncated: res.truncated, companies: res.items.map(slimCompany) };
    },
  );

  tool(
    "silverfin_get_company",
    false,
    "One client company with all its fields, including the bookkeeping sync link.",
    "Returns every field Silverfin holds on one client company: name, VAT number, legal form, address, file code, type, currency, year end, periods per year, groups, and which bookkeeping package it syncs from (accountancy_synchronisation_*). Use it after silverfin_search_companies.",
    { company_id: companyId },
    async (a) => clean((await client.get(`/companies/${a.company_id}`)) ?? {}),
  );

  tool(
    "silverfin_list_company_people",
    false,
    "Directors and shareholders of a client company as recorded in Silverfin.",
    "Returns the people of a client company with two flags each: shareholder and director. Use it to answer who runs or owns the company according to the firm's file.",
    { company_id: companyId, limit: limit(100, 500) },
    async (a) => {
      const res = await client.list(`/companies/${a.company_id}/all_people`, {}, a.limit ?? 100, SMALL_PAGE_SIZE);
      return { count: res.items.length, truncated: res.truncated, people: res.items };
    },
  );

  tool(
    "silverfin_list_periods",
    false,
    "Bookkeeping periods of a company with end date, fiscal year and lock state.",
    "Returns the periods (ledgers) of a company, newest end date first: period id, end date, fiscal year start and end, whether the period is public (visible to external users) and whether it is locked. Use it to find the period id that the trial balance, adjustments, workflows, reconciliations and remarks tools need.",
    {
      company_id: companyId,
      fiscal_year_end: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe("Only periods of the fiscal year ending on this date (YYYY-MM-DD)"),
      public_only: z.boolean().optional().describe("true = only public periods"),
      limit: limit(200),
    },
    async (a) => {
      const res = await client.list(`/companies/${a.company_id}/periods`, { public: a.public_only ? true : undefined }, a.limit ?? 200);
      let rows = res.items as Json[];
      if (a.fiscal_year_end) rows = rows.filter((p) => String(p.fiscal_year?.end_date ?? "").slice(0, 10) === a.fiscal_year_end);
      rows = [...rows].sort((x, y) => String(y.end_date ?? "").localeCompare(String(x.end_date ?? "")));
      return {
        count: rows.length,
        truncated: res.truncated,
        periods: rows.map((p) =>
          clean({
            id: p.id,
            end_date: p.end_date,
            fiscal_year_start: p.fiscal_year?.start_date,
            fiscal_year_end: p.fiscal_year?.end_date,
            public: p.public,
            locked: p.locked,
            locked_permanently: p.locked_permanently,
          }),
        ),
      };
    },
  );

  tool(
    "silverfin_list_accounts",
    false,
    "Chart of accounts of a company: number, name, type and the original number from the bookkeeping package.",
    "Returns the accounts of a company (id, number, name, account type, original number and name from the bookkeeping package when they differ, mapped flag). Filter by text (digits match the start of the account number, other text matches part of number or name) or by account type. Use it to look up an account before reading its balance. It has no amounts; use silverfin_get_trial_balance for those.",
    {
      company_id: companyId,
      query: z.string().optional().describe("Digits: account number starts with it. Other text: part of number or name."),
      account_type: accountType.optional(),
      limit: limit(1000, 5000),
    },
    async (a) => {
      const res = await client.list(`/companies/${a.company_id}/accounts`, { query: a.query, account_type: a.account_type }, a.limit ?? 1000);
      return { count: res.items.length, truncated: res.truncated, accounts: res.items.map(slimAccount) };
    },
  );

  tool(
    "silverfin_get_trial_balance",
    false,
    "Balance per account for one period, with totals per account type and per first digit of the account number.",
    "Returns the balance of every account in one period: account number, name, type, value, and the internal and external adjustment amounts. Adds totals per account type and per first digit of the account number (the class in the Belgian chart of accounts). Values are the cumulative balance at the period end, as decimal numbers in the company currency. Use it for trial balance, class total and 'what is on account X' questions. Optional number_prefix keeps only accounts whose number starts with it.",
    {
      company_id: companyId,
      period_id: periodId,
      number_prefix: z.string().regex(/^\d+$/).optional().describe("Keep only accounts whose number starts with these digits, e.g. 61 or 4000"),
      include_zero: z.boolean().optional().describe("Also list accounts whose value is 0 (default false)"),
      limit: limit(5000, 20000),
    },
    async (a) => {
      const res = await client.list(`${period(a)}/financials/balances`, {}, a.limit ?? 5000);
      let rows = res.items as Json[];
      if (a.number_prefix) rows = rows.filter((r) => String(r.number ?? "").startsWith(a.number_prefix!));
      const perType: Record<string, number> = {};
      const perClass: Record<string, number> = {};
      for (const r of rows) {
        addCents(perType, r.account_type ?? "unknown", r.value);
        const first = String(r.number ?? "").charAt(0);
        addCents(perClass, /\d/.test(first) ? first : "other", r.value);
      }
      const listed = a.include_zero ? rows : rows.filter((r) => toCents(r.value) !== 0);
      return {
        accounts_read: rows.length,
        accounts_listed: listed.length,
        truncated: res.truncated,
        total_per_account_type: fromCents(perType),
        total_per_class: fromCents(perClass),
        accounts: listed.map((r) =>
          clean({
            id: r.id,
            number: r.number,
            name: r.name,
            account_type: r.account_type,
            value: r.value,
            adjustments_internal_value: toCents(r.adjustments_internal_value) ? r.adjustments_internal_value : undefined,
            adjustments_external_value: toCents(r.adjustments_external_value) ? r.adjustments_external_value : undefined,
          }),
        ),
      };
    },
  );

  tool(
    "silverfin_list_account_reviews",
    false,
    "Per account in a period: value, starred flag, and who prepared and reviewed it.",
    "Returns the accounts of one period with their value, whether they are starred, and the preparation and review status (prepared or not, by whom and when; reviewed, previously reviewed or not reviewed, with each reviewer). Adds counts per status. Use it to see how far the review of a file is. Filter by text, account type or workflow. The preparation and review fields need full access to the company; without it Silverfin answers 403.",
    {
      company_id: companyId,
      period_id: periodId,
      query: z.string().optional().describe("Digits: account number starts with it. Other text: part of number or name."),
      account_type: accountType.optional(),
      workflow_id: id.optional().describe("Only the accounts of this workflow (from silverfin_list_workflows)"),
      only_open: z.boolean().optional().describe("true = leave out accounts whose review_status is reviewed"),
      limit: limit(2000, 20000),
    },
    async (a) => {
      const res = await client.list(
        `${period(a)}/accounts`,
        { include_preparation_and_review: true, query: a.query, account_type: a.account_type, workflow_id: a.workflow_id },
        a.limit ?? 2000,
      );
      const rows = res.items as Json[];
      const listed = a.only_open ? rows.filter((r) => r.review_status !== "reviewed") : rows;
      return {
        accounts_read: rows.length,
        truncated: res.truncated,
        per_preparation_status: countBy(rows, (r) => r.preparation_status),
        per_review_status: countBy(rows, (r) => r.review_status),
        accounts: listed.map((r) =>
          clean({
            id: r.account?.id,
            number: r.account?.number,
            name: r.account?.name,
            account_type: r.account?.account_type,
            value: r.value,
            starred: r.starred || undefined,
            ...reviewFields(r),
          }),
        ),
      };
    },
  );

  tool(
    "silverfin_list_adjustments",
    false,
    "Adjustment entries booked in Silverfin for a period, with their lines.",
    "Returns the adjustments (correction entries the firm booked in Silverfin on top of the synced bookkeeping) of one period: id, posted date, category, tags, the adjustment it was copied from, and each line with account number, account name, value and description. Use it to explain differences between the client's bookkeeping and the firm's closing figures.",
    { company_id: companyId, period_id: periodId, limit: limit(500, 5000) },
    async (a) => {
      const res = await client.list(`${period(a)}/financials/adjustments`, {}, a.limit ?? 500);
      return { count: res.items.length, truncated: res.truncated, adjustments: res.items.map(slimAdjustment) };
    },
  );

  tool(
    "silverfin_list_workflows",
    false,
    "Workflows of a company in a period, each with its current status.",
    "Returns the workflows (closing files such as annual accounts or corporate tax) of a company in one period: workflow id, name, firm workflow id, default and archived flags, and the current status name in English, Dutch and French. Use it to see where a closing stands and to get the workflow id for silverfin_list_reconciliations. Set include_status to false to skip the one extra call per workflow.",
    { company_id: companyId, period_id: periodId, include_status: z.boolean().optional().describe("Default true"), limit: limit(200, 1000) },
    async (a) => {
      const res = await client.list(`${period(a)}/workflows`, {}, a.limit ?? 200);
      const out: Json[] = [];
      for (const w of res.items as Json[]) {
        const row: Json = { id: w.id, name: w.name, firm_workflow_id: w.firm_workflow_id, default: w.default, archived: w.archived };
        if (a.include_status !== false) {
          const s = await client.get(`${period(a)}/workflows/${w.id}/status`);
          row.status = clean({ id: s?.id, name: s?.name, name_en: s?.name_en, name_nl: s?.name_nl, name_fr: s?.name_fr });
        }
        out.push(clean(row));
      }
      return { count: out.length, truncated: res.truncated, workflows: out };
    },
  );

  tool(
    "silverfin_list_reconciliations",
    false,
    "Reconciliations (working papers) of a period with preparation and review status and counts per status.",
    "Returns the reconciliations (the firm's working papers) of one period: id, name, handle, starred flag, and who prepared and reviewed each one. Adds counts per preparation and review status. Filter by workflow, exact handle or part of the name. Use it to answer which working papers are still open. Set include_review to false when the token has no full access to the company (Silverfin then answers 403 on the review fields).",
    {
      company_id: companyId,
      period_id: periodId,
      workflow_id: id.optional().describe("Only the reconciliations of this workflow (from silverfin_list_workflows)"),
      handle: z.string().optional().describe("Exact handle of the reconciliation template"),
      query: z.string().optional().describe("Part of the name in Dutch, English or French, not case sensitive"),
      include_review: z.boolean().optional().describe("Default true"),
      only_open: z.boolean().optional().describe("true = leave out reconciliations whose review_status is reviewed"),
      limit: limit(1000, 5000),
    },
    async (a) => {
      const withReview = a.include_review !== false;
      const res = await client.list(
        `${period(a)}/reconciliations`,
        { include_preparation_and_review: withReview ? true : undefined, workflow_id: a.workflow_id, handle: a.handle, query: a.query },
        a.limit ?? 1000,
      );
      const rows = res.items as Json[];
      const listed = a.only_open && withReview ? rows.filter((r) => r.review_status !== "reviewed") : rows;
      return clean({
        reconciliations_read: rows.length,
        truncated: res.truncated,
        per_preparation_status: withReview ? countBy(rows, (r) => r.preparation_status) : undefined,
        per_review_status: withReview ? countBy(rows, (r) => r.review_status) : undefined,
        reconciliations: listed.map((r) =>
          clean({
            id: r.id,
            name: r.name,
            handle: r.handle,
            starred: r.starred || undefined,
            updated_at: r.updated_at,
            ...(withReview ? reviewFields(r) : {}),
          }),
        ),
      });
    },
  );

  tool(
    "silverfin_get_reconciliation_results",
    false,
    "The named results a reconciliation template calculated for a period.",
    "Returns the results of one reconciliation in one period: an object of result names and values that the firm's template calculated (for example an unreconciled amount or a check that passed). Names differ per template. Use it after silverfin_list_reconciliations to read the figures inside one working paper.",
    { company_id: companyId, period_id: periodId, reconciliation_id: id.describe("Reconciliation id (from silverfin_list_reconciliations)") },
    async (a) => ({
      reconciliation_id: a.reconciliation_id,
      results: (await client.get(`${period(a)}/reconciliations/${a.reconciliation_id}/results`)) ?? {},
    }),
  );

  tool(
    "silverfin_list_reports",
    false,
    "Reports available for a company in a period.",
    "Returns the reports of one period (id, name, handle, private flag, template id). Use it to find a report id for silverfin_get_report_results.",
    { company_id: companyId, period_id: periodId, limit: limit(200, 1000) },
    async (a) => {
      const res = await client.list(`${period(a)}/reports`, {}, a.limit ?? 200);
      return {
        count: res.items.length,
        truncated: res.truncated,
        reports: res.items.map((r: Json) => clean({ id: r.id, name: r.name, handle: r.handle, private: r.private, template_id: r.template_id })),
      };
    },
  );

  tool(
    "silverfin_get_report_results",
    false,
    "The named results of one report in a period (KPIs the report template calculates).",
    "Returns the results of one report in one period: an object of result names and values defined by the report template (for example ratios or totals). Names differ per template. Use it after silverfin_list_reports.",
    { company_id: companyId, period_id: periodId, report_id: id.describe("Report id (from silverfin_list_reports)") },
    async (a) => ({ report_id: a.report_id, results: (await client.get(`${period(a)}/reports/${a.report_id}/results`)) ?? {} }),
  );

  tool(
    "silverfin_list_remarks",
    false,
    "Remarks and to-dos on a period: questions, review notes and open tasks.",
    "Returns the remarks of one period: text, author, what the remark is attached to (owner type and id), whether it is a to-do and when and by whom it was done, followers, attached documents and a link to it in Silverfin. Filter on to-dos, open or done to-dos, remarks of the logged-in user, the owner, or remarks created or commented since a time. Use it for 'which questions are still open on this file'.",
    {
      company_id: companyId,
      period_id: periodId,
      todo: z.boolean().optional().describe("true = only to-dos, false = only remarks that are not to-dos"),
      done: z.boolean().optional().describe("true = only completed to-dos, false = only open to-dos. Not allowed together with todo=false."),
      mine: z.boolean().optional().describe("true = only remarks the logged-in user follows or wrote"),
      owner_type: z
        .enum(["Account", "BudgetSet", "ClientMeeting", "Company", "CompanyWorkflowStatus", "Document", "ReconciliationText", "Report::Template"])
        .optional()
        .describe("Only remarks on this kind of owner"),
      owner_id: id.optional().describe("Only remarks on the owner with this id. Requires owner_type."),
      since: z.string().optional().describe("ISO 8601 date-time: only remarks created or last commented at or after it"),
      limit: limit(200, 2000),
    },
    async (a) => {
      if (a.owner_id !== undefined && !a.owner_type) throw new Error("owner_id requires owner_type.");
      if (a.done !== undefined && a.todo === false) throw new Error("done cannot be combined with todo=false.");
      const res = await client.list(
        `${period(a)}/remarks`,
        { todo: a.todo, done: a.done, mine: a.mine, owner_type: a.owner_type, owner_id: a.owner_id, since: a.since },
        a.limit ?? 200,
      );
      const rows = res.items as Json[];
      return {
        count: rows.length,
        truncated: res.truncated,
        open_todos: rows.filter((r) => r.todo && !r.done_at).length,
        remarks: rows.map(slimRemark),
      };
    },
  );

  tool(
    "silverfin_list_remark_comments",
    false,
    "The replies under one remark.",
    "Returns the comments under one remark, each with author, time, text and attached documents. Use it to read the full thread of a question found with silverfin_list_remarks.",
    { company_id: companyId, remark_id: id.describe("Remark id (from silverfin_list_remarks)"), limit: limit(200, 1000) },
    async (a) => {
      const res = await client.list(`/companies/${a.company_id}/remarks/${a.remark_id}/comments`, {}, a.limit ?? 200);
      return {
        count: res.items.length,
        truncated: res.truncated,
        comments: res.items.map((c: Json) =>
          clean({ id: c.id, created_at: c.created_at, author: c.author?.name, text: c.text, documents: (c.documents ?? []).map(slimDocument) }),
        ),
      };
    },
  );

  tool(
    "silverfin_list_open_transactions",
    false,
    "Currently open payables and receivables of a company, as synced from the bookkeeping package.",
    "Returns the currently open transactions (unpaid payables and receivables) of a company, passed through as Silverfin returns them. Use it for open customer and supplier items. It needs the financials:transactions:read scope and data from a bookkeeping package that syncs open items.",
    { company_id: companyId, limit: limit(500, 5000) },
    async (a) => {
      const res = await client.list(`/companies/${a.company_id}/open_transactions`, {}, a.limit ?? 500);
      return { count: res.items.length, truncated: res.truncated, open_transactions: res.items };
    },
  );

  tool(
    "silverfin_list_documents",
    false,
    "Contents of a folder in the permanent documents of a company.",
    "Returns one folder of a company's permanent documents: the folder name and its items (id, name, type, last update, visibility, and for files the file name and an expiring download link). Without folder_id it reads the root folder. Use it to find a document such as the articles of association or a lease; pass an item id of a sub-folder as folder_id to go deeper.",
    { company_id: companyId, folder_id: z.number().int().min(0).optional().describe("Folder id; 0 or omitted = root folder"), limit: limit(200, 2000) },
    async (a) => {
      const folderPath = `/companies/${a.company_id}/permanent_folders/${a.folder_id ?? 0}`;
      const max = a.limit ?? 200;
      const items: Json[] = [];
      let folder: Json = {};
      let truncated = false;
      for (let page = 1; ; page++) {
        folder = (await client.get(folderPath, { page, per_page: PAGE_SIZE })) ?? {};
        const rows: Json[] = Array.isArray(folder.items) ? folder.items : [];
        items.push(...rows);
        if (rows.length < PAGE_SIZE) break;
        if (items.length >= max) {
          truncated = true;
          break;
        }
      }
      if (items.length > max) truncated = true;
      return {
        folder: clean({ id: folder.id, name: folder.name, content_updated_at: folder.content_updated_at, visibility: folder.visibility }),
        count: Math.min(items.length, max),
        truncated,
        items: items.slice(0, max).map((i) =>
          clean({
            id: i.id,
            name: i.name,
            type: i.type,
            content_updated_at: i.content_updated_at,
            visibility: i.visibility,
            file_name: i.document?.file_name,
            download_url: i.document?.download_url,
            created_by: i.created_by?.name,
          }),
        ),
      };
    },
  );

  tool(
    "silverfin_list_client_meetings",
    false,
    "Completed client meetings of a company with title, summary and counts.",
    "Returns the completed client meetings of a company, most recently completed first: id, title, summary, completion time, the number of discussed messages and the number of action points. Use it to see what was last discussed with the client.",
    { company_id: companyId, limit: limit(20, 200) },
    async (a) => {
      const res = await client.list(`/companies/${a.company_id}/client_meetings`, {}, a.limit ?? 20, SMALL_PAGE_SIZE);
      return { count: res.items.length, truncated: res.truncated, client_meetings: res.items };
    },
  );

  tool(
    "silverfin_list_users",
    false,
    "Active users of the firm, or the users with access to one company.",
    "Returns Silverfin users (id, name, email, external flag). Without company_id: all active users of the firm. With company_id: the users who have access to that client file. Use it to answer who works on a file or to resolve a user id.",
    { company_id: companyId.optional(), limit: limit(200, 1000) },
    async (a) => {
      const res = a.company_id
        ? await client.list(`/companies/${a.company_id}/users`, { active: true }, a.limit ?? 200, SMALL_PAGE_SIZE)
        : await client.list("/users", {}, a.limit ?? 200, SMALL_PAGE_SIZE);
      return { count: res.items.length, truncated: res.truncated, users: res.items.map(slimUser) };
    },
  );

  tool(
    "silverfin_list_firm_workflows",
    false,
    "The workflow templates the firm uses (annual accounts, corporate tax, ...).",
    "Returns the active (not archived) workflow templates of the firm: firm workflow id, name and partner workflow id. Use it to translate the firm_workflow_id on a company's workflow into a name, or to see which kinds of closing files the firm runs.",
    { limit: limit(200, 1000) },
    async (a) => {
      const res = await client.cached(`firm_workflows:${a.limit ?? 200}`, LOOKUP_TTL, () => client.list("/firm_workflows", {}, a.limit ?? 200));
      return { count: res.items.length, truncated: res.truncated, firm_workflows: res.items };
    },
  );

  // ===================== WRITE TOOLS (only with SILVERFIN_ALLOW_WRITE=1) =====================

  tool(
    "silverfin_create_remark",
    true,
    "Post a remark or to-do on a period. Followers of the file, which can include the client, can be notified by Silverfin.",
    "posts a new remark in a period, attached to an owner (an account, the company, a reconciliation, a report, a budget or a document). With todo=true it is saved as a to-do that a user can complete. The remark is visible to the users of the client file and Silverfin can notify its followers, which can include external users at the client. It is posted as the logged-in user unless bot_name is set. Returns the remark id and its link. Needs the communication:write scope.",
    {
      company_id: companyId,
      period_id: periodId,
      text: z.string().min(1).describe("Remark text. Must not mention a user that does not exist."),
      owner_type: z.enum(["Account", "Company", "Reconciliation", "Report", "Budget", "Document"]),
      owner_id: id.describe("Id of the owner, matching owner_type (for Company: the company id)"),
      todo: z.boolean().optional(),
      bot_name: z.string().optional().describe("When set, the remark is posted as a bot with this name instead of as the user"),
    },
    async (a) => {
      const fields: FormFields = [
        ["text", a.text],
        ["owner[id]", String(a.owner_id)],
        ["owner[type]", a.owner_type],
      ];
      if (a.todo !== undefined) fields.push(["todo", String(a.todo)]);
      if (a.bot_name) fields.push(["bot_name", a.bot_name]);
      const r = await client.post(`${period(a)}/remarks`, fields);
      return clean({ created: "remark", id: r?.id, todo: r?.todo, html_url: r?.html_url });
    },
  );

  tool(
    "silverfin_add_remark_comment",
    true,
    "Reply to a remark. Followers of the remark, which can include the client, can be notified by Silverfin.",
    "posts a comment under an existing remark. The comment is visible to the users of the client file and Silverfin can notify the followers of the remark, which can include external users at the client. It is posted as the logged-in user unless bot_name is set. Returns the comment id. Needs the communication:write scope.",
    {
      company_id: companyId,
      remark_id: id.describe("Remark id (from silverfin_list_remarks)"),
      text: z.string().min(1).describe("Comment text. Must not mention a user that does not exist."),
      bot_name: z.string().optional(),
    },
    async (a) => {
      const fields: FormFields = [["text", a.text]];
      if (a.bot_name) fields.push(["bot_name", a.bot_name]);
      const c = await client.post(`/companies/${a.company_id}/remarks/${a.remark_id}/comments`, fields);
      return clean({ created: "comment", id: c?.id, remark_id: a.remark_id });
    },
  );

  tool(
    "silverfin_set_remark_done",
    true,
    "Mark a to-do remark as done, or reopen it.",
    "flags a to-do remark as done (done=true) or not done (done=false). Returns the remark id. Needs the communication:write scope.",
    { company_id: companyId, remark_id: id.describe("Remark id (from silverfin_list_remarks)"), done: z.boolean() },
    async (a) => {
      const r = await client.post(`/companies/${a.company_id}/remarks/${a.remark_id}/done`, [["done", String(a.done)]]);
      return clean({ updated: "remark", id: r?.id ?? a.remark_id, done: a.done });
    },
  );

  tool(
    "silverfin_create_adjustment",
    true,
    "Book an adjustment entry in a period. This changes the closing figures of the client file.",
    "books a new adjustment (correction entry) in one period, with one line per account: account number, value and description. This changes the figures of the client file in Silverfin (not in the client's bookkeeping package), so confirm the lines with the user first. Values are decimal strings in the company currency with the same sign convention as the trial balance. Returns the created adjustment with its lines. Needs the financials:write scope.",
    {
      company_id: companyId,
      period_id: periodId,
      transactions: z
        .array(
          z.object({
            account_number: z.string().min(1).describe("Account number as in silverfin_list_accounts"),
            account_name: z.string().optional().describe("Account name, used by Silverfin when the account does not exist yet"),
            value: z.string().regex(/^-?\d+(\.\d+)?$/).describe("Decimal amount as a string, e.g. \"-2500.00\""),
            description: z.string().min(1),
          }),
        )
        .min(1)
        .max(200),
    },
    async (a) => {
      const fields: FormFields = [];
      for (const t of a.transactions) {
        fields.push(["transactions[][account][number]", t.account_number]);
        if (t.account_name) fields.push(["transactions[][account][name]", t.account_name]);
        fields.push(["transactions[][value]", t.value]);
        fields.push(["transactions[][description]", t.description]);
      }
      const res = await client.post(`${period(a)}/financials/adjustments`, fields);
      const rows: Json[] = Array.isArray(res) ? res : res ? [res] : [];
      return { created: "adjustment", adjustments: rows.map(slimAdjustment) };
    },
  );

  return registered;
}

/** Static list of every tool (read and write), for docs and mcp.json. */
export function allToolSpecs(client: SilverfinClient): ToolSpec[] {
  const fake = { registerTool: () => undefined } as unknown as McpServer;
  registerTools(fake, client, { allowWrite: true });
  return [...TOOL_SPECS];
}

export const SERVER_NAME = "belgian-mcp-silverfin";
export const SERVER_VERSION = "0.1.0";

/** One MCP server instance with all tools registered (write tools only when allowWrite). */
export function createServer(client: SilverfinClient, opts: ToolOptions): McpServer {
  const server = new McpServer(
    { name: SERVER_NAME, version: SERVER_VERSION },
    {
      instructions:
        "Silverfin (closing and reporting platform of an accounting firm). Everything is scoped to one firm. " +
        "Start with silverfin_search_companies to find a company id, then silverfin_list_periods for a period id; most other tools need both. " +
        "Amounts are decimal strings in the company currency. Calls for one company run one at a time. " +
        (opts.allowWrite ? "Write tools are enabled: confirm with the user before posting remarks or booking adjustments." : "Read-only mode."),
    },
  );
  registerTools(server, client, opts);
  return server;
}
