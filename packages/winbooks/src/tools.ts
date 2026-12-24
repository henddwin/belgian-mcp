// Tool definitions. Every endpoint, entity and property used here comes from the WinBooks "Developers" space:
// https://help-winbooks.atlassian.net/wiki/spaces/DEV/pages/3211271/WinBooks+on+Web+Rest+API
// Items the documentation does not state literally are listed under "Unverified" in the README.
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { EMPTY_GUID, Op, WinbooksError, buildCriteria, cond, condGroup, condProperty, typeName, type Condition, type Join, type WinbooksClient } from "./client.js";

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

// ---------- entity types ----------

const T = {
  Customer: typeName("", "Customer"),
  Supplier: typeName("", "Supplier"),
  Third: typeName("", "Third"),
  ThirdAddress: typeName("", "Third_Address"),
  Address: typeName("", "Address"),
  GLAccount: typeName("Accounting", "GLAccount"),
  Journal: typeName("Accounting", "Journal"),
  BookPeriod: typeName("Accounting", "BookPeriod"),
  BookYear: typeName("Accounting", "BookYear"),
  GLTransHeader: typeName("Accounting", "GLTransHeader"),
  GLTrans: typeName("Accounting", "GLTrans"),
  VatAccount: typeName("Accounting", "VatAccount"),
  DocumentHeader: typeName("Logistics", "DocumentHeader"),
  JournalLog: typeName("Logistics", "JournalLog"),
  Item: typeName("Logistics", "Item"),
};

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

function daysBetween(fromIso: string, toIso: string): number {
  return Math.round((Date.parse(toIso.slice(0, 10)) - Date.parse(fromIso.slice(0, 10))) / 86_400_000);
}

const round2 = (n: number) => Math.round(n * 100) / 100;

function clean<T extends Json>(o: T): T {
  for (const k of Object.keys(o)) {
    const v = o[k];
    if (v === undefined || v === null || v === "" || (Array.isArray(v) && v.length === 0)) delete o[k];
  }
  return o;
}

const AUDIT_KEYS = new Set(["Version", "Modified", "ModifiedBy", "Created", "CreatedBy", "Folder_Id", "Localized"]);

/** Drop audit fields and empty values so raw records stay readable. */
export function tidy<V>(value: V): V {
  if (Array.isArray(value)) return value.map(tidy) as V;
  if (value && typeof value === "object") {
    const out: Json = {};
    for (const [k, v] of Object.entries(value)) {
      if (AUDIT_KEYS.has(k) || v === null || v === "") continue;
      out[k] = tidy(v);
    }
    return out as V;
  }
  return value;
}

/** Rows of a projection query -> objects with the given keys. One selected property comes back as a flat list. */
export function toRows(data: unknown[], keys: string[]): Json[] {
  return data.map((row) => {
    const values = Array.isArray(row) ? row : [row];
    const o: Json = {};
    keys.forEach((k, i) => {
      o[k] = values[i] ?? null;
    });
    return o;
  });
}

const dayStart = (d: string) => `${d}T00:00:00`;
const dayEnd = (d: string) => `${d}T23:59:59`;

function dateRange(property: string, from?: string, to?: string): Condition[] {
  const out: Condition[] = [];
  if (from) out.push(cond(Op.Ge, property, dayStart(from)));
  if (to) out.push(cond(Op.Le, property, dayEnd(to)));
  return out;
}

function cut<V>(items: V[], max: number) {
  return { items: items.slice(0, max), truncated: items.length > max };
}

// ---------- slim mappers (documented properties only; full records via the get_* tools) ----------

function slimParty(p: Json) {
  return clean({
    code: p.Code,
    name: p.Third?.Name,
    vat_number: p.Third?.VatNumber,
    website: p.Third?.WebSite,
    vat_applicable: ({ 1: "subject", 2: "exempt", 3: "not subject" } as Json)[p.VatApplicable],
    vat_code: p.VatCode,
    category: p.CategoryCode,
    pay_code: p.PayCodeCode,
    central_account: p.GLAccountCentralCode,
    default_account: p.GLAccountDefaultCode,
    is_locked: p.IsLocked || undefined,
    is_hidden: p.IsHidden || undefined,
    reminders_blocked: p.IsReminderBlocked || undefined,
    last_reminder_level: p.LastReminderLevel || undefined,
    last_reminder_date: p.LastReminderDate,
    memo: p.Memo,
    id: p.Id,
  });
}

const PAYMENT_STATUS: Json = { 1: "blocked", 2: "approved", 3: "paid" };

function slimEntry(h: Json) {
  return clean({
    id: h.Id,
    journal: h.JournalCode,
    doc_number: h.DocNumber,
    book_date: h.BookDate,
    due_date: h.DueDate,
    reference: h.Reference,
    memo: h.Memo,
    payment_status: PAYMENT_STATUS[h.PaymentStatus],
    payment_comment: h.CommentPayment,
    is_temporary: h.IsTemp || undefined,
    is_locked: h.IsLocked || undefined,
    has_attachment: h.IsDoc || undefined,
    book_period_id: h.BookPeriod_Id,
  });
}

function slimDocument(d: Json) {
  return clean({
    id: d.Id,
    journal: d.JournalLogCode,
    number: d.Number,
    date: d.Date,
    due_date: d.DueDate,
    customer: d.CustomerCode,
    supplier: d.SupplierCode,
    currency: d.CurrencyCode,
    pay_code: d.PayCodeCode,
    total_excl_vat: d.TotalBase,
    total_vat: d.TotalVat,
    total_to_pay: d.TotalToPay,
    vat_included_prices: d.IsVatIncluded || undefined,
  });
}

// ---------- shared schemas ----------

const folder = z.string().min(1).optional().describe("Folder code (dossier). Default: WINBOOKS_FOLDER");
const limit = (def: number, max: number) =>
  z.number().int().min(1).max(max).optional().describe(`Max results to return (default ${def}, max ${max})`);
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD");
const maxLevel = (def: number) =>
  z.number().int().min(1).max(5).optional().describe(`How many levels of nested objects to include (default ${def})`);
const party = z.enum(["customer", "supplier"]);

// ---------- registration ----------

export const TOOL_SPECS: ToolSpec[] = [];

export function registerTools(server: McpServer, client: WinbooksClient, opts: ToolOptions): string[] {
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

  // ----- connection -----

  tool(
    "winbooks_check_connection",
    false,
    "Check that the exchange token works and the folder is reachable.",
    "Logs in with the exchange token and reads one book period of the folder. Returns the API host, the folder code and that period. Use first when anything fails, to tell a login problem from a wrong folder code.",
    { folder },
    async (a) => {
      const periods = await client.query("BookPeriod", { entityType: T.BookPeriod, maxResult: 1 }, { folder: a.folder });
      return { connected: true, host: client.hostUrl, folder: client.folder(a.folder), sample_book_period: tidy(periods[0] ?? null) };
    },
  );

  // ----- customers and suppliers -----

  const partyOm = (kind: "customer" | "supplier") => (kind === "customer" ? "Customer" : "Supplier");

  async function listParties(kind: "customer" | "supplier", a: { search?: string; code?: string; include_hidden?: boolean; limit?: number; folder?: string }) {
    const max = a.limit ?? 50;
    const conditions: Condition[] = [];
    const joins: Join[] = [];
    if (a.code) conditions.push(cond(Op.Eq, "Code", a.code));
    if (a.search) {
      joins.push({ alias: "third", type: T.Third, foreignKey: "Third_Id" });
      conditions.push(cond(Op.Like, "third.Name", `%${a.search}%`));
    }
    if (!a.include_hidden) conditions.push(cond(Op.Eq, "IsHidden", false));
    const rows = await client.query(
      partyOm(kind),
      { entityType: kind === "customer" ? T.Customer : T.Supplier, joins, conditions, orderBy: [{ property: "Code" }], maxResult: max + 1 },
      { folder: a.folder, maxLevel: 2 },
    );
    const { items, truncated } = cut(rows, max);
    return { count: items.length, truncated, [`${kind}s`]: items.map(slimParty) };
  }

  const partyListShape = {
    search: z.string().min(1).optional().describe("Part of the name"),
    code: z.string().min(1).optional().describe("Exact code"),
    include_hidden: z.boolean().optional().describe("Also return hidden records (default false)"),
    limit: limit(50, 500),
    folder,
  };

  tool(
    "winbooks_list_customers",
    false,
    "Find customers by code or part of the name.",
    "Customers of the folder with code, name, VAT number, VAT regime, payment code, central account and reminder state. Use to find a customer code before asking for transactions, open items or documents.",
    partyListShape,
    (a) => listParties("customer", a),
  );

  tool(
    "winbooks_get_customer",
    false,
    "One customer with addresses, contacts and bank accounts.",
    "The full customer record by code: the third party behind it (name, VAT number, addresses, contacts, bank accounts), default accounts, VAT code, payment code, reminder level and memo.",
    { code: z.string().min(1).describe("Customer code"), max_level: maxLevel(3), folder },
    async (a) => tidy(await client.getOne("Customer", a.code, { folder: a.folder, maxLevel: a.max_level ?? 3 })),
  );

  tool(
    "winbooks_list_suppliers",
    false,
    "Find suppliers by code or part of the name.",
    "Suppliers of the folder with code, name and VAT number. Use to find a supplier code before asking for transactions or open items.",
    partyListShape,
    (a) => listParties("supplier", a),
  );

  tool(
    "winbooks_get_supplier",
    false,
    "One supplier with addresses, contacts and bank accounts.",
    "The full supplier record by code, including the third party behind it (name, VAT number, addresses, contacts, bank accounts).",
    { code: z.string().min(1).describe("Supplier code"), max_level: maxLevel(3), folder },
    async (a) => tidy(await client.getOne("Supplier", a.code, { folder: a.folder, maxLevel: a.max_level ?? 3 })),
  );

  // ----- chart of accounts, journals, periods, VAT -----

  tool(
    "winbooks_list_gl_accounts",
    false,
    "General ledger accounts, optionally by code prefix.",
    "General ledger accounts (chart of accounts) of the folder, ordered by code. Pass code_prefix '70' for all sales accounts, '6' for all costs. Returns the records as WinBooks stores them.",
    { code_prefix: z.string().regex(/^[0-9A-Za-z]+$/).optional().describe("Start of the account code, e.g. '70'"), limit: limit(200, 2000), folder },
    async (a) => {
      const max = a.limit ?? 200;
      const rows = await client.query(
        "GLAccount",
        {
          entityType: T.GLAccount,
          conditions: a.code_prefix ? [cond(Op.Like, "Code", `${a.code_prefix}%`)] : [],
          orderBy: [{ property: "Code" }],
          maxResult: max + 1,
        },
        { folder: a.folder },
      );
      const { items, truncated } = cut(rows, max);
      return { count: items.length, truncated, accounts: tidy(items) };
    },
  );

  tool(
    "winbooks_get_gl_account",
    false,
    "One general ledger account by code.",
    "One general ledger account by its code (e.g. 400000), as WinBooks stores it. Use to check that an account exists and to read its settings.",
    { code: z.string().min(1).describe("Account code, e.g. 700000"), folder },
    async (a) => tidy(await client.getOne("GLAccount", a.code, { folder: a.folder })),
  );

  tool(
    "winbooks_list_journals",
    false,
    "Accounting journals with code, name and type.",
    "Accounting journals of the folder (sales, purchases, bank, miscellaneous) with code, name, type and linked account. Journals belong to a book year, so the same code appears once per year. Use to find a journal code for winbooks_list_entries.",
    { code: z.string().min(1).optional().describe("Exact journal code, e.g. VERKP"), limit: limit(200, 1000), folder },
    async (a) => {
      const max = a.limit ?? 200;
      const rows = await client.query(
        "Journal",
        { entityType: T.Journal, conditions: a.code ? [cond(Op.Eq, "Code", a.code)] : [], orderBy: [{ property: "Code" }], maxResult: max + 1 },
        { folder: a.folder },
      );
      const { items, truncated } = cut(rows, max);
      return { count: items.length, truncated, journals: tidy(items) };
    },
  );

  tool(
    "winbooks_list_book_periods",
    false,
    "Book periods (months) with dates and closing state.",
    "Book periods of the folder with number, name, begin and end date, calendar month and year, closing flags and whether VAT was done. Period number 0 is the opening period of a book year. Use to see which months are closed or to find a period id.",
    { year: z.number().int().min(1990).max(2100).optional().describe("Calendar year (RelatedYear)"), limit: limit(100, 500), folder },
    async (a) => {
      const max = a.limit ?? 100;
      const rows = await client.query(
        "BookPeriod",
        {
          entityType: T.BookPeriod,
          conditions: a.year ? [cond(Op.Eq, "RelatedYear", a.year)] : [],
          orderBy: [{ property: "Begin" }, { property: "Number" }],
          maxResult: max + 1,
        },
        { folder: a.folder },
      );
      const { items, truncated } = cut(rows, max);
      return { count: items.length, truncated, periods: tidy(items) };
    },
  );

  tool(
    "winbooks_list_vat_codes",
    false,
    "VAT codes of the folder.",
    "VAT codes (VatAccount records) of the folder as WinBooks stores them, e.g. code 21 for the standard Belgian rate. Use to explain a VAT code found on a customer, an entry line or a document row.",
    { limit: limit(200, 1000), folder },
    async (a) => {
      const max = a.limit ?? 200;
      const rows = await client.query("VatAccount", { entityType: T.VatAccount, orderBy: [{ property: "Code" }], maxResult: max + 1 }, { folder: a.folder });
      const { items, truncated } = cut(rows, max);
      return { count: items.length, truncated, vat_codes: tidy(items) };
    },
  );

  // ----- journal entries -----

  tool(
    "winbooks_list_entries",
    false,
    "Journal entries (document headers) by journal, date or number.",
    "Accounting documents (GLTransHeader) with journal, document number, book date, due date, reference, memo and payment status, newest first. Filter by journal code, date range or document number. Lines are not included: use winbooks_get_entry with the id.",
    {
      journal_code: z.string().min(1).optional().describe("Journal code, e.g. VERKP"),
      date_from: date.optional().describe("Book date from (YYYY-MM-DD)"),
      date_to: date.optional().describe("Book date up to and including (YYYY-MM-DD)"),
      doc_number: z.number().int().optional().describe("Document number in the journal"),
      limit: limit(50, 500),
      folder,
    },
    async (a) => {
      const max = a.limit ?? 50;
      const joins: Join[] = [];
      const conditions: Condition[] = [];
      if (a.journal_code) {
        joins.push({ alias: "jnl", type: T.Journal, foreignKey: "Journal_Id" });
        conditions.push(cond(Op.Eq, "jnl.Code", a.journal_code));
      }
      if (a.doc_number !== undefined) conditions.push(cond(Op.Eq, "DocNumber", a.doc_number));
      conditions.push(...dateRange("BookDate", a.date_from, a.date_to));
      const rows = await client.query(
        "GLTransHeader",
        { entityType: T.GLTransHeader, joins, conditions, orderBy: [{ property: "BookDate", ascending: false }], maxResult: max + 1 },
        { folder: a.folder },
      );
      const { items, truncated } = cut(rows, max);
      return { count: items.length, truncated, entries: items.map(slimEntry) };
    },
  );

  tool(
    "winbooks_get_entry",
    false,
    "One journal entry with all its lines.",
    "One accounting document by id with its lines (GLTransactions): account, customer or supplier, VAT code, amount, VAT base and comments. Amounts are signed: debit is positive, credit is negative. Get the id from winbooks_list_entries.",
    { id: z.string().min(1).describe("GLTransHeader Id (GUID)"), max_level: maxLevel(2), folder },
    async (a) => tidy(await client.getOne("GLTransHeader", a.id, { folder: a.folder, maxLevel: a.max_level ?? 2 })),
  );

  // ----- transactions -----

  const TX_KEYS = ["book_date", "journal", "doc_number", "period", "amount", "comment", "external_comment"];
  const TX_SELECT = ["header.BookDate", "jnl.Code", "header.DocNumber", "period.Name", "Amount", "CommentBooking", "CommentExternal"];
  const TX_JOINS: Join[] = [
    { alias: "header", type: T.GLTransHeader, foreignKey: "GLTransHeader_Id" },
    { alias: "jnl", type: T.Journal, foreignKey: "Journal_Id", owner: "header" },
    { alias: "period", type: T.BookPeriod, foreignKey: "BookPeriod_Id", owner: "header" },
  ];

  function totals(rows: Json[]) {
    let debit = 0;
    let credit = 0;
    for (const r of rows) {
      const n = typeof r.amount === "number" ? r.amount : 0;
      if (n >= 0) debit += n;
      else credit -= n;
    }
    return { debit: round2(debit), credit: round2(credit), balance: round2(debit - credit) };
  }

  tool(
    "winbooks_list_account_transactions",
    false,
    "Lines booked on one general ledger account in a period.",
    "Transactions on one general ledger account: book date, journal, document number, period, customer or supplier code, signed amount (debit positive, credit negative) and comments, oldest first, plus debit, credit and balance of the lines returned. Use for 'what is on account 604000 this year'.",
    {
      account_code: z.string().min(1).describe("General ledger account code, e.g. 604000"),
      date_from: date.optional().describe("Book date from (YYYY-MM-DD)"),
      date_to: date.optional().describe("Book date up to and including (YYYY-MM-DD)"),
      limit: limit(200, 2000),
      folder,
    },
    async (a) => {
      const max = a.limit ?? 200;
      const ids = await client.query<string>(
        "GLAccount",
        { entityType: T.GLAccount, conditions: [cond(Op.Eq, "Code", a.account_code)], select: ["Id"], maxResult: 1 },
        { folder: a.folder },
      );
      if (!ids.length) throw new WinbooksError(`No general ledger account with code ${a.account_code} in folder ${client.folder(a.folder)}.`);
      const data = await client.query(
        "GLTrans",
        {
          entityType: T.GLTrans,
          joins: [
            ...TX_JOINS,
            { alias: "cust", type: T.Customer, foreignKey: "Customer_Id", left: true },
            { alias: "sup", type: T.Supplier, foreignKey: "Supplier_Id", left: true },
          ],
          conditions: [cond(Op.Eq, "GLAccount_Id", ids[0]), ...dateRange("header.BookDate", a.date_from, a.date_to)],
          select: [...TX_SELECT, "cust.Code", "sup.Code"],
          orderBy: [{ property: "header.BookDate" }],
          maxResult: max + 1,
        },
        { folder: a.folder },
      );
      const { items, truncated } = cut(toRows(data, [...TX_KEYS, "customer", "supplier"]).map(clean), max);
      return { account: a.account_code, count: items.length, truncated, totals: totals(items), transactions: items };
    },
  );

  const partyJoin = (kind: "customer" | "supplier"): Join => ({
    alias: "party",
    type: kind === "customer" ? T.Customer : T.Supplier,
    foreignKey: kind === "customer" ? "Customer_Id" : "Supplier_Id",
  });

  // The documented sales booking puts Customer_Id on every line of the invoice (customer, revenue and VAT lines), so a
  // join on the party alone returns lines that sum to zero. Keep only the lines booked on the party's central account
  // (Customer.GLAccount2_Id, "GLAccountCentral" in the docs).
  const onCentralAccount = condProperty(Op.EqProperty, "GLAccount_Id", "party.GLAccount2_Id");

  // Unmatched: GLMatch_Id is null or the empty GUID (unset foreign keys are serialized as the empty GUID).
  const unmatched = condGroup(Op.Or, cond(Op.IsNull, "GLMatch_Id"), cond(Op.Eq, "GLMatch_Id", EMPTY_GUID));
  const isMatched = (id: unknown) => typeof id === "string" && id !== "" && id !== EMPTY_GUID;

  tool(
    "winbooks_list_party_transactions",
    false,
    "Lines booked on the central account of one customer or supplier.",
    "Transactions booked on the central account of one customer or supplier (for example 400000), so the revenue and VAT lines of the same invoice are left out: book date, due date, journal, document number, signed amount (debit positive, credit negative), comments and whether the line is matched, oldest first, plus totals. Use for an account statement of one party.",
    {
      kind: party.describe("customer or supplier"),
      code: z.string().min(1).describe("Customer or supplier code"),
      date_from: date.optional().describe("Book date from (YYYY-MM-DD)"),
      date_to: date.optional().describe("Book date up to and including (YYYY-MM-DD)"),
      limit: limit(200, 2000),
      folder,
    },
    async (a) => {
      const max = a.limit ?? 200;
      const data = await client.query(
        "GLTrans",
        {
          entityType: T.GLTrans,
          joins: [...TX_JOINS, partyJoin(a.kind)],
          conditions: [cond(Op.Eq, "party.Code", a.code), onCentralAccount, ...dateRange("header.BookDate", a.date_from, a.date_to)],
          select: [...TX_SELECT, "header.DueDate", "GLMatch_Id"],
          orderBy: [{ property: "header.BookDate" }],
          maxResult: max + 1,
        },
        { folder: a.folder },
      );
      const rows = toRows(data, [...TX_KEYS, "due_date", "match_id"]).map((r) => {
        const { match_id, ...rest } = r;
        return clean({ ...rest, matched: isMatched(match_id) });
      });
      const { items, truncated } = cut(rows, max);
      return { kind: a.kind, code: a.code, count: items.length, truncated, totals: totals(items), transactions: items };
    },
  );

  tool(
    "winbooks_list_open_items",
    false,
    "Unmatched customer or supplier lines with days overdue and totals per party (filter unverified).",
    "Open items: customer or supplier lines on the party's central account that are not matched yet (no GLMatch), with party code, book date, due date, days overdue, journal, document number and signed amount (debit positive: a positive customer amount is money to receive, a negative supplier amount is money to pay), plus a total per party. Use for 'who still owes us' or 'what do we still have to pay'. Leave code empty for all parties.",
    {
      kind: party.describe("customer (receivables) or supplier (payables)"),
      code: z.string().min(1).optional().describe("Only this customer or supplier code"),
      limit: limit(500, 5000),
      folder,
    },
    async (a) => {
      const max = a.limit ?? 500;
      const data = await client.query(
        "GLTrans",
        {
          entityType: T.GLTrans,
          joins: [...TX_JOINS, partyJoin(a.kind)],
          conditions: [...(a.code ? [cond(Op.Eq, "party.Code", a.code)] : []), onCentralAccount, unmatched],
          select: ["party.Code", ...TX_SELECT, "header.DueDate"],
          orderBy: [{ property: "header.BookDate" }],
          maxResult: max + 1,
        },
        { folder: a.folder },
      );
      const now = today();
      const rows: Json[] = toRows(data, ["party", ...TX_KEYS, "due_date"]).map((r): Json => {
        const overdue = typeof r.due_date === "string" ? daysBetween(r.due_date, now) : undefined;
        return clean({ ...r, days_overdue: overdue !== undefined && overdue > 0 ? overdue : undefined });
      });
      const { items, truncated } = cut(rows, max);
      const perParty: Record<string, { open: number; overdue: number; items: number }> = {};
      for (const r of items) {
        const p = (perParty[r.party ?? "unknown"] ??= { open: 0, overdue: 0, items: 0 });
        const n = typeof r.amount === "number" ? r.amount : 0;
        p.open = round2(p.open + n);
        if (r.days_overdue) p.overdue = round2(p.overdue + n);
        p.items++;
      }
      return {
        kind: a.kind,
        as_of: now,
        count: items.length,
        truncated,
        total_open: round2(items.reduce((s, r) => s + (typeof r.amount === "number" ? r.amount : 0), 0)),
        per_party: perParty,
        items,
      };
    },
  );

  // ----- invoicing documents (logistics module) -----

  tool(
    "winbooks_list_documents",
    false,
    "Invoicing documents (orders, invoices, credit notes) by party, journal or date.",
    "Documents of the invoicing (logistics) module: logistics journal, number, date, due date, customer or supplier code, currency and totals excluding VAT, VAT and to pay, newest first. Only folders that use the invoicing module have these. Lines are not included: use winbooks_get_document with the id.",
    {
      customer_code: z.string().min(1).optional(),
      supplier_code: z.string().min(1).optional(),
      journal_code: z.string().min(1).optional().describe("Logistics journal code (JournalLog), e.g. ORDER"),
      date_from: date.optional().describe("Document date from (YYYY-MM-DD)"),
      date_to: date.optional().describe("Document date up to and including (YYYY-MM-DD)"),
      limit: limit(50, 500),
      folder,
    },
    async (a) => {
      const max = a.limit ?? 50;
      const joins: Join[] = [];
      const conditions: Condition[] = [];
      if (a.customer_code) {
        joins.push({ alias: "cust", type: T.Customer, foreignKey: "Customer_Id" });
        conditions.push(cond(Op.Eq, "cust.Code", a.customer_code));
      }
      if (a.supplier_code) {
        joins.push({ alias: "sup", type: T.Supplier, foreignKey: "Supplier_Id" });
        conditions.push(cond(Op.Eq, "sup.Code", a.supplier_code));
      }
      if (a.journal_code) {
        joins.push({ alias: "jl", type: T.JournalLog, foreignKey: "JournalLog_Id" });
        conditions.push(cond(Op.Eq, "jl.Code", a.journal_code));
      }
      conditions.push(...dateRange("Date", a.date_from, a.date_to));
      const rows = await client.query(
        "DocumentHeader",
        { entityType: T.DocumentHeader, joins, conditions, orderBy: [{ property: "Date", ascending: false }], maxResult: max + 1 },
        { folder: a.folder },
      );
      const { items, truncated } = cut(rows, max);
      return { count: items.length, truncated, documents: items.map(slimDocument) };
    },
  );

  tool(
    "winbooks_get_document",
    false,
    "One invoicing document with lines and addresses.",
    "One invoicing document by id with its detail lines (quantity, amount, row with item, unit price, discount and VAT code) and addressing. A document has no code, only an id: get it from winbooks_list_documents.",
    { id: z.string().min(1).describe("DocumentHeader Id (GUID)"), max_level: maxLevel(4), folder },
    async (a) => tidy(await client.getOne("DocumentHeader", a.id, { folder: a.folder, maxLevel: a.max_level ?? 4 })),
  );

  tool(
    "winbooks_list_items",
    false,
    "Articles of the invoicing module.",
    "Items (articles) of the invoicing module as WinBooks stores them, ordered by code. Use to look up an item code found on a document row.",
    { code: z.string().min(1).optional().describe("Exact item code"), limit: limit(100, 1000), folder },
    async (a) => {
      const max = a.limit ?? 100;
      const rows = await client.query(
        "Item",
        { entityType: T.Item, conditions: a.code ? [cond(Op.Eq, "Code", a.code)] : [], orderBy: [{ property: "Code" }], maxResult: max + 1 },
        { folder: a.folder },
      );
      const { items, truncated } = cut(rows, max);
      return { count: items.length, truncated, items: tidy(items) };
    },
  );

  // ----- generic access to the object model -----

  tool(
    "winbooks_get_record",
    false,
    "Any object of the WinBooks object model by code or id.",
    "One object of any type by its code or Id, e.g. entity 'Third' code 'BEBOP', 'PayCode' '30', 'Currency' 'EUR', 'Vat' '21', 'Country' 'BE'. Returns the record as WinBooks stores it. Use when no dedicated tool covers the object.",
    {
      entity: z.string().regex(/^[A-Za-z_]+$/).describe("Singular object name, e.g. Third, PayCode, Currency, Country, Journal"),
      code_or_id: z.string().min(1).describe("Code or Id (GUID) of the object"),
      max_level: maxLevel(1),
      folder,
    },
    async (a) => tidy(await client.getOne(a.entity, a.code_or_id, { folder: a.folder, maxLevel: a.max_level ?? 1 })),
  );

  const conditionSchema = z.object({
    property: z.string().min(1).describe("Property name, or alias.Property for a joined entity"),
    operator: z.enum(["eq", "ge", "gt", "le", "lt", "like", "in", "is_null", "is_not_null"]),
    value: z.union([z.string(), z.number(), z.boolean()]).optional().describe("Value to compare with; dates as YYYY-MM-DDTHH:MM:SS"),
    values: z.array(z.union([z.string(), z.number(), z.boolean()])).optional().describe("Values for operator 'in'"),
  });
  const OPERATORS: Record<string, number> = {
    eq: Op.Eq,
    ge: Op.Ge,
    gt: Op.Gt,
    le: Op.Le,
    lt: Op.Lt,
    like: Op.Like,
    in: Op.In,
    is_null: Op.IsNull,
    is_not_null: Op.IsNotNull,
  };

  tool(
    "winbooks_query_records",
    false,
    "Search any object type with conditions, joins, selected properties and ordering.",
    "Runs a criteria search (ExecuteCriteria) on any object type and returns the matching objects, or rows of the selected properties. All conditions must hold. Use only when no dedicated tool answers the question; read AGENTS.md for entity and property names. This tool only reads.",
    {
      entity: z.string().regex(/^[A-Za-z_]+$/).describe("Singular object name, e.g. GLTrans, Customer, DocumentHeader"),
      namespace: z.enum(["", "Accounting", "Logistics"]).describe("Namespace of the object: '' (common: Customer, Supplier, Third, Address, Currency, Country), 'Accounting' or 'Logistics'"),
      conditions: z.array(conditionSchema).optional(),
      joins: z
        .array(
          z.object({
            alias: z.string().regex(/^[a-z][A-Za-z0-9]*$/),
            entity: z.string().regex(/^[A-Za-z_]+$/),
            namespace: z.enum(["", "Accounting", "Logistics"]),
            foreign_key: z.string().regex(/^[A-Za-z0-9_]+$/).describe("Foreign key on the owning entity, e.g. Journal_Id"),
            owner_alias: z.string().optional().describe("Alias that holds the foreign key when it is not the root entity"),
            left_outer: z.boolean().optional(),
          }),
        )
        .optional(),
      select: z.array(z.string().min(1)).optional().describe("Properties to return instead of whole objects"),
      order_by: z.array(z.object({ property: z.string().min(1), ascending: z.boolean().optional() })).optional(),
      limit: limit(100, 2000),
      max_level: maxLevel(1),
      folder,
    },
    async (a) => {
      const max = a.limit ?? 100;
      const conditions = (a.conditions ?? []).map((c) => {
        if (c.operator === "is_null" || c.operator === "is_not_null") return cond(OPERATORS[c.operator], c.property);
        if (c.operator === "in") {
          if (!c.values?.length) throw new WinbooksError(`Condition on ${c.property}: operator 'in' needs 'values'.`);
          return cond(Op.In, c.property, ...c.values);
        }
        if (c.value === undefined) throw new WinbooksError(`Condition on ${c.property}: operator '${c.operator}' needs 'value'.`);
        return cond(OPERATORS[c.operator], c.property, c.value);
      });
      const data = await client.query(
        a.entity,
        buildCriteria({
          entityType: typeName(a.namespace, a.entity),
          joins: (a.joins ?? []).map((j) => ({
            alias: j.alias,
            type: typeName(j.namespace, j.entity),
            foreignKey: j.foreign_key,
            owner: j.owner_alias,
            left: j.left_outer,
          })),
          conditions,
          select: a.select,
          orderBy: (a.order_by ?? []).map((o) => ({ property: o.property, ascending: o.ascending })),
          maxResult: max + 1,
        }),
        { folder: a.folder, maxLevel: a.max_level ?? 1 },
      );
      const { items, truncated } = cut(data, max);
      return { count: items.length, truncated, results: a.select?.length ? toRows(items, a.select) : tidy(items) };
    },
  );

  // ----- write tools (only with WINBOOKS_ALLOW_WRITE=1) -----

  tool(
    "winbooks_create_customer",
    true,
    "Create a customer with its third party and one address.",
    "creates a customer and the third party behind it in the folder, with one address used for delivery, invoicing and posting. Refuses when the code already exists, because WinBooks would overwrite the existing customer. Returns the link (Href) of the new customer. Codes such as VAT code, category and payment code must exist in the folder.",
    {
      code: z.string().regex(/^[A-Za-z0-9_.-]{1,40}$/).describe("New customer code (also used for the third party)"),
      name: z.string().min(1),
      vat_number: z.string().optional().describe("VAT number without country prefix, e.g. 0123456749"),
      vat_country_code: z.string().length(2).optional().describe("Country of the VAT number, e.g. BE"),
      vat_applicable: z.enum(["subject", "exempt", "not_subject"]).optional().describe("VAT regime of the customer"),
      website: z.string().optional(),
      address: z.string().optional().describe("Street and number"),
      zip: z.string().optional(),
      town: z.string().optional(),
      country_code: z.string().length(2).optional().describe("Country of the address, e.g. BE"),
      phone: z.string().optional(),
      civility_code: z.string().optional().describe("Legal form / title code of the folder, e.g. NV"),
      language_code: z.string().optional().describe("e.g. nl, fr, en"),
      currency_code: z.string().optional().describe("e.g. EUR"),
      vat_code: z.string().optional().describe("Default VAT code, e.g. 21"),
      category_code: z.string().optional().describe("Customer category code"),
      default_account_code: z.string().optional().describe("Default sales account, e.g. 700000"),
      central_account_code: z.string().optional().describe("Central customer account, e.g. 400000"),
      pay_code: z.string().optional().describe("Payment condition code, e.g. 30"),
      folder,
    },
    async (a) => {
      const existing = await client.query<string>(
        "Customer",
        { entityType: T.Customer, conditions: [cond(Op.Eq, "Code", a.code)], select: ["Id"], maxResult: 1 },
        { folder: a.folder },
      );
      if (existing.length) throw new WinbooksError(`Customer ${a.code} already exists in folder ${client.folder(a.folder)}. Nothing was changed.`);
      const hasAddress = a.address || a.zip || a.town || a.country_code || a.phone;
      // Body shape: "Examples using the Rest API with Customer", friendly codes, WinBooks on Web version >= 2.5.
      const body = clean({
        $type: T.Customer,
        TotalLevel: 5,
        Code: a.code,
        VatApplicable: a.vat_applicable ? { subject: 1, exempt: 2, not_subject: 3 }[a.vat_applicable] : undefined,
        Third: clean({
          $type: T.Third,
          TotalLevel: 4,
          Code: a.code,
          Name: a.name,
          VatNumber: a.vat_number,
          WebSite: a.website,
          Addresses: hasAddress
            ? [
                {
                  $type: T.ThirdAddress,
                  TotalLevel: 3,
                  IsDelivering: true,
                  IsDeliveringDefault: true,
                  IsPosting: true,
                  IsPostingDefault: true,
                  IsInvoicing: true,
                  IsInvoicingDefault: true,
                  Index: 0,
                  Address: clean({
                    $type: T.Address,
                    TotalLevel: 2,
                    Address1: a.address,
                    Town: a.town,
                    Zip: a.zip,
                    PhoneNo: a.phone,
                    CountryCode: a.country_code,
                  }),
                },
              ]
            : undefined,
          CivilityCode: a.civility_code,
          VatCountryCode: a.vat_country_code,
          LanguageCode: a.language_code,
          CurrencyCode: a.currency_code,
        }),
        VatCode: a.vat_code,
        CategoryCode: a.category_code,
        GLAccountDefaultCode: a.default_account_code,
        GLAccountCentralCode: a.central_account_code,
        PayCodeCode: a.pay_code,
      });
      const res = await client.request<Json | null>("POST", `Customer/${encodeURIComponent(a.code)}`, { folder: a.folder, body, write: true });
      return { created: a.code, href: res?.Href ?? res?.href };
    },
  );

  return registered;
}

/** Static list of every tool (read and write), for docs and mcp.json. */
export function allToolSpecs(client: WinbooksClient): ToolSpec[] {
  const fake = { registerTool: () => undefined } as unknown as McpServer;
  registerTools(fake, client, { allowWrite: true });
  return [...TOOL_SPECS];
}

export const SERVER_NAME = "belgian-mcp-winbooks";
export const SERVER_VERSION = "0.1.0";

/** One MCP server instance with all tools registered (write tools only when allowWrite). */
export function createServer(client: WinbooksClient, opts: ToolOptions): McpServer {
  const server = new McpServer(
    { name: SERVER_NAME, version: SERVER_VERSION },
    {
      instructions:
        "WinBooks on Web (Belgian accounting and invoicing). Everything lives in a folder (dossier); customers, suppliers and accounts are found by code. " +
        "Amounts on transactions are signed: debit positive, credit negative. " +
        "Start with winbooks_list_customers or winbooks_list_suppliers to find codes, then the transaction, open item and document tools. " +
        (opts.allowWrite ? "Write tools are enabled: confirm with the user before creating or changing anything." : "Read-only mode."),
    },
  );
  registerTools(server, client, opts);
  return server;
}
