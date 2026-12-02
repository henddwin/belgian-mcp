import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { YukiClient, configFromEnv } from "./client.js";

export const SERVER_INFO = { name: "belgian-mcp-yuki", version: "0.1.0" };

export const INSTRUCTIONS =
  "Read-only access to one company's bookkeeping in Yuki. Nothing can be changed, booked or deleted through this server. " +
  "Amounts are EUR. Belgian chart of accounts (PCMN/MAR): 40 customers, 44 suppliers, 55 bank, 6 costs, 7 revenue. " +
  "Yuki allows about 1000 calls per day, so prefer one well-filtered call over many small ones. " +
  "Start with yuki_get_administration if you are unsure the connection works.";

// One Yuki client per process: keeps the session and the response cache warm
// across requests (serverless platforms often reuse instances).
let shared: YukiClient | null = null;
export function sharedYukiClient(): YukiClient {
  if (!shared) shared = new YukiClient(configFromEnv());
  return shared;
}

export function createServer(yuki: YukiClient = sharedYukiClient()): McpServer {
  const server = new McpServer(SERVER_INFO, { instructions: INSTRUCTIONS });
  registerTools(server, yuki);
  return server;
}

// ---------- helpers ----------

/** Text of a parsed XML node: plain string, or {"#text": ...} when it has attributes. */
export function txt(v: unknown): string {
  if (v === undefined || v === null) return "";
  if (typeof v === "string") return v.trim();
  if (typeof v === "number" || typeof v === "boolean") return String(v);
  if (typeof v === "object" && "#text" in (v as any)) return String((v as any)["#text"]).trim();
  return "";
}
export function attr(v: unknown, name: string): string {
  if (v && typeof v === "object" && `@_${name}` in (v as any)) return String((v as any)[`@_${name}`]);
  return "";
}
export function num(v: unknown): number | null {
  const s = txt(v);
  if (!s) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}
const round2 = (n: number) => Math.round(n * 100) / 100;
const orNull = (s: string) => (s === "" ? null : s);

export function today(): string {
  return new Date().toISOString().slice(0, 10);
}
function daysBetween(fromIso: string, toIso: string): number {
  return Math.round((Date.parse(toIso) - Date.parse(fromIso)) / 86_400_000);
}

const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD")
  .describe("Date as YYYY-MM-DD");

function ok(data: unknown) {
  return { content: [{ type: "text" as const, text: JSON.stringify(data, null, 1) }] };
}
function fail(e: unknown) {
  const message = e instanceof Error ? e.message : String(e);
  return { content: [{ type: "text" as const, text: JSON.stringify({ error: message }) }], isError: true };
}
const READ_ONLY = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true } as const;

function limitList<T>(items: T[], limit: number) {
  return { items: items.slice(0, limit), returned: Math.min(items.length, limit), total: items.length, truncated: items.length > limit };
}

// ---------- normalizers (field names from Yuki's documented responses) ----------

export interface OpenItem {
  id: string;
  type: string;
  typeId: string | null;
  date: string | null;
  dueDate: string | null;
  contact: string | null;
  contactId: string | null;
  contactCode: string | null;
  vatNumber: string | null;
  reference: string | null;
  description: string | null;
  originalAmount: number | null;
  openAmount: number | null;
  paymentMethod: string | null;
  documentId: string | null;
  daysOverdue: number | null;
}

export function normalizeOpenItems(result: any, asOf: string): OpenItem[] {
  const wrapper =
    result?.OutstandingDebtorItems ?? result?.OutstandingCreditorItems ?? result?.OutstandingItems ?? result ?? {};
  const raw: any[] = wrapper?.Item ?? [];
  return raw.map((i) => {
    const due = orNull(txt(i.DueDate));
    const date = orNull(txt(i.Date));
    const ref = due ?? date;
    return {
      id: attr(i, "ID"),
      type: txt(i.Type),
      typeId: orNull(attr(i.Type, "ID")),
      date,
      dueDate: due,
      contact: orNull(txt(i.Contact)),
      contactId: orNull(txt(i.ContactID)),
      contactCode: orNull(txt(i.ContactCode)),
      vatNumber: orNull(txt(i.VATNumber)),
      reference: orNull(txt(i.Reference)),
      description: orNull(txt(i.Description)),
      originalAmount: num(i.OriginalAmount),
      openAmount: num(i.OpenAmount),
      paymentMethod: orNull(txt(i.PaymentMethod)),
      documentId: orNull(txt(i.DocumentID)),
      daysOverdue: ref ? daysBetween(ref, asOf) : null,
    };
  });
}

export function agingSummary(items: OpenItem[]) {
  const buckets = { notDue: 0, d1_30: 0, d31_60: 0, d61_90: 0, d90plus: 0, noDate: 0 };
  let total = 0;
  for (const i of items) {
    const a = i.openAmount ?? 0;
    total += a;
    const d = i.daysOverdue;
    if (d === null) buckets.noDate += a;
    else if (d <= 0) buckets.notDue += a;
    else if (d <= 30) buckets.d1_30 += a;
    else if (d <= 60) buckets.d31_60 += a;
    else if (d <= 90) buckets.d61_90 += a;
    else buckets.d90plus += a;
  }
  const byContact = new Map<string, { contact: string; openAmount: number; items: number }>();
  for (const i of items) {
    const k = i.contact ?? "(no contact)";
    const row = byContact.get(k) ?? { contact: k, openAmount: 0, items: 0 };
    row.openAmount += i.openAmount ?? 0;
    row.items += 1;
    byContact.set(k, row);
  }
  return {
    totalOpen: round2(total),
    count: items.length,
    aging: Object.fromEntries(Object.entries(buckets).map(([k, v]) => [k, round2(v)])),
    topContacts: [...byContact.values()]
      .map((r) => ({ ...r, openAmount: round2(r.openAmount) }))
      .sort((a, b) => Math.abs(b.openAmount) - Math.abs(a.openAmount))
      .slice(0, 10),
  };
}

export function normalizeGlBalances(result: any) {
  const raw: any[] = result?.GLAccountBalance?.GLAccount ?? [];
  return raw.map((g) => ({
    code: attr(g, "Code"),
    balanceType: attr(g, "BalanceType") || null,
    description: orNull(txt(g.Description)),
    amount: num(g.Amount),
  }));
}

export function normalizeGlTransactions(result: any) {
  const raw: any[] = result?.GLAccountTransactions?.GLAccountTransaction ?? [];
  return raw.map((t) => ({
    id: attr(t, "ID"),
    date: orNull(txt(t.Date)),
    glAccountCode: orNull(txt(t.GLAccountCode)),
    description: orNull(txt(t.Description)),
    amount: num(t.Amount),
    contact: orNull(txt(t.Contact)),
    contactId: orNull(txt(t.ContactID)),
    project: t.Project ? { code: orNull(attr(t.Project, "Code")), name: orNull(txt(t.Project)) } : null,
  }));
}

export function normalizeDetailedTransactions(result: any) {
  const raw: any[] = result?.Transaction ?? [];
  return raw.map((t) => ({
    id: orNull(txt(t.id)),
    hid: orNull(txt(t.hID)),
    date: orNull(txt(t.transactionDate).slice(0, 10)),
    glAccountCode: orNull(txt(t.glAccountCode)),
    description: orNull(txt(t.description)),
    amount: num(t.amount),
    contact: t.contact
      ? { id: orNull(attr(t.contact, "id")), name: orNull(txt(t.contact.fullName)), vatNumber: orNull(txt(t.contact.VATNumber)) }
      : null,
    document: t.document
      ? {
          id: orNull(attr(t.document, "id")),
          reference: orNull(txt(t.document.reference)),
          type: orNull(txt(t.document.typeDescription)),
          folder: orNull(txt(t.document.folder)),
        }
      : null,
    vat: t.vat ? { code: orNull(txt(t.vat.codeDescription)), percentage: num(t.vat.codePercentage) } : null,
    project: t.project ? { code: orNull(txt(t.project.code)), name: orNull(txt(t.project.description)) } : null,
  }));
}

export function normalizeGlScheme(result: any) {
  const raw: any[] = result?.GlAccount ?? [];
  return raw.map((g) => ({
    code: txt(g.code),
    // Yuki's WSDL really spells this field "descripton".
    description: orNull(txt(g.descripton) || txt(g.descriptionNL) || txt(g.descriptionEN)),
    type: orNull(txt(g.type)),
    subtype: orNull(txt(g.subtype)),
    enabled: txt(g.isEnabled).toLowerCase() === "true",
  }));
}

export function normalizeContacts(result: any) {
  const raw: any[] = result?.Contacts?.Contact ?? [];
  return raw.map((c) => ({
    id: attr(c, "ID"),
    hid: orNull(txt(c.HID)),
    code: orNull(txt(c.Code)),
    name: orNull(txt(c.Name)),
    type: orNull(txt(c.Type)),
    address: orNull([txt(c.AddressLine_1), txt(c.AddressLine_2)].filter(Boolean).join(", ")),
    postcode: orNull(txt(c.Postcode)),
    city: orNull(txt(c.City)),
    country: orNull(txt(c.Country)),
    email: orNull(txt(c.EMailWork) || txt(c.EMailHome)),
    phone: orNull(txt(c.PhoneWork) || txt(c.PhoneHome) || txt(c.MobileWork)),
    website: orNull(txt(c.Website)),
    vatNumber: orNull(txt(c.VATNumber)),
    companyNumber: orNull(txt(c.CoCNumber)),
    tags: orNull(txt(c.Tags)),
    modified: orNull(txt(c.Modified)),
  }));
}

export function normalizeDocuments(result: any) {
  const raw: any[] = result?.Documents?.Document ?? [];
  return raw.map((d) => ({
    id: attr(d, "ID"),
    subject: orNull(txt(d.Subject)),
    documentDate: orNull(txt(d.DocumentDate)),
    amount: num(d.Amount),
    type: orNull(txt(d.TypeDescription)),
    typeId: orNull(txt(d.Type)),
    folder: d.Folder ? { id: orNull(attr(d.Folder, "ID")), name: orNull(txt(d.Folder)) } : null,
    tab: d.Tab ? { id: orNull(attr(d.Tab, "ID")), name: orNull(txt(d.Tab)) } : null,
    contact: orNull(txt(d.ContactName)),
    fileName: orNull(txt(d.FileName)),
    contentType: orNull(txt(d.ContentType)),
    created: orNull(txt(d.Created)),
    modified: orNull(txt(d.Modified)),
  }));
}

// ---------- tools ----------

const sortOrder = z
  .enum(["DateDesc", "DateAsc", "AmountDesc", "AmountAsc", "ContactAsc", "ContactDesc"])
  .optional()
  .describe("Sort order (default DateAsc: oldest first)");

export function registerTools(server: McpServer, yuki: YukiClient) {
  const admin = () => yuki.administrationId;

  // 1. Administration info
  server.registerTool(
    "yuki_get_administration",
    {
      title: "Yuki administration info",
      description:
        "Which Yuki administration (company) this server reads from: name, address, VAT number, start date, domain. " +
        "Call this first if you are unsure the connection works.",
      inputSchema: {},
      annotations: READ_ONLY,
    },
    async () => {
      try {
        const result = await yuki.call("Accounting.asmx", "Administrations");
        const list: any[] = result?.Administrations?.Administration ?? [];
        const all = list.map((a) => ({
          id: attr(a, "ID"),
          name: orNull(txt(a.Name)),
          address: orNull(txt(a.AddressLine)),
          postcode: orNull(txt(a.Postcode)),
          city: orNull(txt(a.City)),
          country: orNull(txt(a.Country)),
          companyNumber: orNull(txt(a.CoCNumber)),
          vatNumber: orNull(txt(a.VATNumber)),
          startDate: orNull(txt(a.StartDate)),
          domainId: orNull(txt(a.DomainID)),
          active: txt(a.Active).toLowerCase() === "true",
        }));
        const current = all.find((a) => a.id.toLowerCase() === admin().toLowerCase()) ?? null;
        return ok({
          configuredAdministrationId: admin(),
          apiHost: yuki.config.baseUrl,
          administration: current,
          otherAdministrationsVisibleToKey: all.filter((a) => a !== current).map((a) => ({ id: a.id, name: a.name })),
          note: current ? undefined : "The configured administration ID was not in the list this key can see.",
        });
      } catch (e) {
        return fail(e);
      }
    },
  );

  // 2/3. Open receivables / payables
  const openItemsTool = (kind: "debtor" | "creditor") => async (args: {
    asOfDate?: string;
    contains?: string;
    overdueOnly?: boolean;
    includeBankTransactions?: boolean;
    sortOrder?: string;
    limit?: number;
  }) => {
    try {
      const base = kind === "debtor" ? "OutstandingDebtorItems" : "OutstandingCreditorItems";
      const asOf = args.asOfDate ?? today();
      const params: Record<string, any> = {
        administrationID: admin(),
        includeBankTransactions: args.includeBankTransactions ?? false,
        sortOrder: args.sortOrder ?? "DateAsc",
      };
      let method = base;
      if (args.asOfDate) {
        method = `${base}ByDateOutstanding`;
        params.dateOutstanding = args.asOfDate;
      }
      const result = await yuki.call("Accounting.asmx", method, params);
      let items = normalizeOpenItems(result, asOf);
      if (args.contains) {
        const q = args.contains.toLowerCase();
        items = items.filter((i) =>
          [i.contact, i.reference, i.description, i.contactCode].some((f) => f?.toLowerCase().includes(q)),
        );
      }
      if (args.overdueOnly) items = items.filter((i) => (i.daysOverdue ?? 0) > 0);
      const list = limitList(items, args.limit ?? 100);
      return ok({
        asOfDate: asOf,
        summary: agingSummary(items),
        ...list,
        note:
          "Amounts in EUR as booked in Yuki. Aging uses due date (or document date when no due date) versus asOfDate. " +
          (kind === "debtor" ? "Positive = the customer owes the company." : "Amounts as Yuki reports them for suppliers."),
      });
    } catch (e) {
      return fail(e);
    }
  };
  const openItemsInput = {
    asOfDate: isoDate.optional().describe("Show items that were open on this date (YYYY-MM-DD). Default: today."),
    contains: z.string().optional().describe("Only items whose contact name, reference or description contains this text"),
    overdueOnly: z.boolean().optional().describe("Only items past their due date"),
    includeBankTransactions: z.boolean().optional().describe("Also include unmatched bank lines (default false)"),
    sortOrder,
    limit: z.number().int().min(1).max(500).optional().describe("Max items to return (default 100). Summary always covers all."),
  };

  server.registerTool(
    "yuki_list_open_receivables",
    {
      title: "Open sales invoices (receivables)",
      description:
        "Unpaid sales invoices / open customer items (debiteuren, openstaande verkoopfacturen) with total, aging buckets and top customers. " +
        "Use for 'who still owes us', overdue follow-up, cash forecast.",
      inputSchema: openItemsInput,
      annotations: READ_ONLY,
    },
    openItemsTool("debtor"),
  );

  server.registerTool(
    "yuki_list_open_payables",
    {
      title: "Open purchase invoices (payables)",
      description:
        "Unpaid purchase invoices / open supplier items (crediteuren, openstaande aankoopfacturen) with total, aging buckets and top suppliers. " +
        "Use for 'what do we still have to pay', payment planning.",
      inputSchema: openItemsInput,
      annotations: READ_ONLY,
    },
    openItemsTool("creditor"),
  );

  // 4. Check one invoice by reference
  server.registerTool(
    "yuki_check_invoice_status",
    {
      title: "Is this invoice still open?",
      description:
        "Look up an invoice number / payment reference and see whether it is still open in Yuki and for how much. " +
        "An empty result means Yuki has no OPEN item with that reference (usually: paid or never booked).",
      inputSchema: { reference: z.string().min(1).describe("Invoice number or payment reference, e.g. 2026-0153") },
      annotations: READ_ONLY,
    },
    async ({ reference }) => {
      try {
        const result = await yuki.call("Accounting.asmx", "CheckOutstandingItemAdmin", {
          administrationID: admin(),
          Reference: reference,
        });
        const items = normalizeOpenItems(result, today());
        return ok({
          reference,
          stillOpen: items.length > 0,
          items,
          note: items.length ? undefined : "No open item found. It is either paid, not booked yet, or the reference differs.",
        });
      } catch (e) {
        return fail(e);
      }
    },
  );

  // 5. GL balances
  server.registerTool(
    "yuki_get_gl_balances",
    {
      title: "General ledger balances",
      description:
        "Balance per general ledger account (grootboekrekening, Belgian PCMN/MAR codes) on a date. " +
        "Filter with codePrefix, e.g. '55' bank, '40' customers, '44' suppliers, '6' costs, '7' revenue.",
      inputSchema: {
        date: isoDate.optional().describe("Balance date YYYY-MM-DD (default today)"),
        fiscal: z.boolean().optional().describe("Use Yuki's fiscal balances instead of commercial (default false)"),
        codePrefix: z.string().optional().describe("Only accounts whose code starts with this"),
        hideZero: z.boolean().optional().describe("Hide accounts with balance 0 (default true)"),
      },
      annotations: READ_ONLY,
    },
    async ({ date, fiscal, codePrefix, hideZero }) => {
      try {
        const result = await yuki.call("Accounting.asmx", fiscal ? "GLAccountBalanceFiscal" : "GLAccountBalance", {
          administrationID: admin(),
          transactionDate: date ?? today(),
        });
        let rows = normalizeGlBalances(result);
        if (codePrefix) rows = rows.filter((r) => r.code.startsWith(codePrefix));
        if (hideZero ?? true) rows = rows.filter((r) => (r.amount ?? 0) !== 0);
        const total = round2(rows.reduce((s, r) => s + (r.amount ?? 0), 0));
        return ok({ date: date ?? today(), fiscal: Boolean(fiscal), accounts: rows.length, total, rows });
      } catch (e) {
        return fail(e);
      }
    },
  );

  // 6. GL transactions
  server.registerTool(
    "yuki_list_gl_transactions",
    {
      title: "Transactions on a ledger account",
      description:
        "All bookings on one general ledger account in a period, e.g. 700000 sales or 604000 purchases. " +
        "Set detailed=true for linked document, VAT code and contact details (uses AccountingInfo, max 1000 per page).",
      inputSchema: {
        glAccountCode: z.string().min(1).describe("Ledger account code, e.g. 700000. Use yuki_list_gl_accounts to find codes."),
        startDate: isoDate.describe("Period start YYYY-MM-DD"),
        endDate: isoDate.describe("Period end YYYY-MM-DD"),
        detailed: z.boolean().optional().describe("Include document/VAT/contact details (default false)"),
        contains: z.string().optional().describe("Only lines whose description or contact contains this text"),
        limit: z.number().int().min(1).max(1000).optional().describe("Max rows to return (default 200)"),
        page: z.number().int().min(1).optional().describe("Page for detailed mode (default 1)"),
      },
      annotations: READ_ONLY,
    },
    async ({ glAccountCode, startDate, endDate, detailed, contains, limit, page }) => {
      try {
        const max = limit ?? 200;
        let rows: any[];
        if (detailed) {
          const result = await yuki.call("AccountingInfo.asmx", "GetTransactions", {
            administrationID: admin(),
            glAccountCode,
            startDate,
            endDate,
            financialMode: 0,
            dataGroups: "documentprocessed,document,documentmatching",
            numberOfRecords: max,
            startRecord: ((page ?? 1) - 1) * max,
          });
          rows = normalizeDetailedTransactions(result);
        } else {
          const result = await yuki.call("Accounting.asmx", "GLAccountTransactions", {
            administrationID: admin(),
            GLAccountCode: glAccountCode,
            StartDate: startDate,
            EndDate: endDate,
          });
          rows = normalizeGlTransactions(result);
        }
        if (contains) {
          const q = contains.toLowerCase();
          rows = rows.filter((r) =>
            [r.description, typeof r.contact === "string" ? r.contact : r.contact?.name].some((f: any) =>
              f?.toLowerCase().includes(q),
            ),
          );
        }
        const total = round2(rows.reduce((s, r) => s + (r.amount ?? 0), 0));
        return ok({ glAccountCode, startDate, endDate, sumOfAmounts: total, ...limitList(rows, max) });
      } catch (e) {
        return fail(e);
      }
    },
  );

  // 7. Bank transactions
  server.registerTool(
    "yuki_list_bank_transactions",
    {
      title: "Bank transactions / payments",
      description:
        "Payments in and out on the bank accounts (Belgian ledger class 55) in a period. " +
        "Without bankAccountCode it finds the active 55xxxx accounts itself. Use to check received customer payments or paid suppliers.",
      inputSchema: {
        startDate: isoDate.describe("Period start YYYY-MM-DD"),
        endDate: isoDate.describe("Period end YYYY-MM-DD"),
        bankAccountCode: z.string().optional().describe("One bank ledger account, e.g. 550000. Default: all active 55xxxx accounts (max 5)."),
        direction: z.enum(["all", "in", "out"]).optional().describe("in = money received, out = money paid (default all)"),
        contains: z.string().optional().describe("Only lines whose description or contact contains this text"),
        limit: z.number().int().min(1).max(1000).optional().describe("Max rows (default 200)"),
      },
      annotations: READ_ONLY,
    },
    async ({ startDate, endDate, bankAccountCode, direction, contains, limit }) => {
      try {
        let codes: string[];
        if (bankAccountCode) codes = [bankAccountCode];
        else {
          const scheme = normalizeGlScheme(
            await yuki.call("AccountingInfo.asmx", "GetGLAccountScheme", { administrationID: admin() }),
          );
          codes = scheme.filter((a) => a.enabled && a.code.startsWith("55")).map((a) => a.code).slice(0, 5);
          if (!codes.length) throw new Error("No active bank ledger accounts (55xxxx) found. Pass bankAccountCode.");
        }
        let rows: any[] = [];
        for (const code of codes) {
          const result = await yuki.call("Accounting.asmx", "GLAccountTransactions", {
            administrationID: admin(),
            GLAccountCode: code,
            StartDate: startDate,
            EndDate: endDate,
          });
          rows.push(...normalizeGlTransactions(result));
        }
        // On a bank (asset) account a positive amount is money coming in.
        if (direction === "in") rows = rows.filter((r) => (r.amount ?? 0) > 0);
        if (direction === "out") rows = rows.filter((r) => (r.amount ?? 0) < 0);
        if (contains) {
          const q = contains.toLowerCase();
          rows = rows.filter((r) => [r.description, r.contact].some((f) => f?.toLowerCase().includes(q)));
        }
        rows.sort((a, b) => String(a.date).localeCompare(String(b.date)));
        const totalIn = round2(rows.filter((r) => r.amount > 0).reduce((s, r) => s + r.amount, 0));
        const totalOut = round2(rows.filter((r) => r.amount < 0).reduce((s, r) => s + r.amount, 0));
        return ok({ bankAccounts: codes, startDate, endDate, totalIn, totalOut, net: round2(totalIn + totalOut), ...limitList(rows, limit ?? 200) });
      } catch (e) {
        return fail(e);
      }
    },
  );

  // 8. Chart of accounts
  server.registerTool(
    "yuki_list_gl_accounts",
    {
      title: "Chart of accounts",
      description: "List ledger accounts (rekeningschema) with code and name. Search by code prefix or text.",
      inputSchema: {
        search: z.string().optional().describe("Text in the account name, or a code prefix like '60'"),
        includeDisabled: z.boolean().optional().describe("Include disabled accounts (default false)"),
      },
      annotations: READ_ONLY,
    },
    async ({ search, includeDisabled }) => {
      try {
        let rows = normalizeGlScheme(await yuki.call("AccountingInfo.asmx", "GetGLAccountScheme", { administrationID: admin() }));
        if (!includeDisabled) rows = rows.filter((r) => r.enabled);
        if (search) {
          const q = search.toLowerCase();
          rows = rows.filter((r) => r.code.startsWith(search) || r.description?.toLowerCase().includes(q));
        }
        return ok(limitList(rows, 500));
      } catch (e) {
        return fail(e);
      }
    },
  );

  // 9. Net revenue
  server.registerTool(
    "yuki_get_net_revenue",
    {
      title: "Net revenue for a period",
      description: "Net revenue (netto-omzet) booked in Yuki between two dates. Quick check for a month, quarter or year.",
      inputSchema: { startDate: isoDate, endDate: isoDate },
      annotations: READ_ONLY,
    },
    async ({ startDate, endDate }) => {
      try {
        const result = await yuki.call("Accounting.asmx", "NetRevenue", {
          administrationID: admin(),
          StartDate: startDate,
          EndDate: endDate,
        });
        return ok({ startDate, endDate, netRevenue: num(result), note: "As calculated by Yuki, in EUR." });
      } catch (e) {
        return fail(e);
      }
    },
  );

  // 10. Contacts
  server.registerTool(
    "yuki_search_contacts",
    {
      title: "Search customers and suppliers",
      description: "Find customers/suppliers (relaties) in Yuki by name, VAT number, city, email, etc. Max 100 per page.",
      inputSchema: {
        query: z.string().optional().describe("Search text. Empty = all contacts."),
        searchIn: z
          .enum(["All", "Name", "City", "Postcode", "Tag", "Email", "Website", "Phone", "Code", "CoCNumber", "VATNumber", "BankAccount"])
          .optional()
          .describe("Field to search in (default All)"),
        active: z.enum(["Both", "Active", "Inactive"]).optional().describe("Default Active"),
        page: z.number().int().min(1).optional().describe("Page number (default 1)"),
      },
      annotations: READ_ONLY,
    },
    async ({ query, searchIn, active, page }) => {
      try {
        const domainID = await yuki.getDomainId();
        const result = await yuki.call("Contact.asmx", "SearchContacts", {
          domainID,
          searchOption: searchIn ?? "All",
          searchValue: query ?? "",
          sortOrder: "Name",
          modifiedAfter: "0001-01-01",
          active: active ?? "Active",
          pageNumber: page ?? 1,
        });
        const contacts = normalizeContacts(result);
        return ok({ page: page ?? 1, count: contacts.length, morePagesPossible: contacts.length >= 100, contacts });
      } catch (e) {
        return fail(e);
      }
    },
  );

  // 11. Documents
  server.registerTool(
    "yuki_search_documents",
    {
      title: "Search documents in the Yuki archive",
      description:
        "Search invoices, receipts, bank statements and other documents in the Yuki archive by text, contact, subject or type. " +
        "Use yuki_list_document_folders for folder IDs and yuki_get_document for details plus a download link.",
      inputSchema: {
        query: z.string().optional().describe("Search text, e.g. a supplier name or invoice number"),
        searchIn: z.enum(["All", "Contact", "Subject", "Creator", "Tag", "Type"]).optional().describe("Default All"),
        folderId: z.number().int().optional().describe("Only this folder (default all). See yuki_list_document_folders."),
        startDate: isoDate.optional().describe("From date (default: all years)"),
        endDate: isoDate.optional().describe("To date (default: all years)"),
        sortOrder: z
          .enum(["CreatedDesc", "CreatedAsc", "DocumentDateDesc", "DocumentDateAsc", "ModifiedDesc", "ModifiedAsc", "ContactNameAsc", "ContactNameDesc"])
          .optional()
          .describe("Default CreatedDesc (newest first)"),
        limit: z.number().int().min(1).max(100).optional().describe("Max documents (default 25)"),
        offset: z.number().int().min(0).optional().describe("Skip this many results (paging)"),
      },
      annotations: READ_ONLY,
    },
    async ({ query, searchIn, folderId, startDate, endDate, sortOrder, limit, offset }) => {
      try {
        const result = await yuki.call("Archive.asmx", "SearchDocuments", {
          searchOption: searchIn ?? "All",
          searchText: query ?? "",
          folderID: folderId ?? -1,
          tabID: -1,
          sortOrder: sortOrder ?? "CreatedDesc",
          startDate: startDate ?? "0001-01-01",
          endDate: endDate ?? "0001-01-01",
          numberOfRecords: limit ?? 25,
          startRecord: offset ?? 0,
        });
        const docs = normalizeDocuments(result);
        return ok({ count: docs.length, documents: docs });
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    "yuki_list_document_folders",
    {
      title: "Archive folders",
      description: "List the Yuki archive folders (Aankoop, Verkoop, Bank, ...) with their IDs, for filtering yuki_search_documents.",
      inputSchema: {},
      annotations: READ_ONLY,
    },
    async () => {
      try {
        const result = await yuki.call("Archive.asmx", "DocumentFolders");
        const raw: any[] = result?.DocumentFolders?.DocumentFolder ?? [];
        return ok({
          folders: raw.map((f) => ({ id: Number(attr(f, "ID")), name: orNull(txt(f.Description)), processedByYuki: txt(f.ProcessedByYuki).toLowerCase() === "true" })),
        });
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    "yuki_get_document",
    {
      title: "Document details and download link",
      description: "Details of one archive document (subject, amount, contact, file) plus a temporary download link to the original file.",
      inputSchema: {
        documentId: z.string().min(1).describe("Document ID from yuki_search_documents or an open item's documentId"),
        includeDownloadUrl: z.boolean().optional().describe("Also fetch a download link (default true)"),
      },
      annotations: READ_ONLY,
    },
    async ({ documentId, includeDownloadUrl }) => {
      try {
        const result = await yuki.call("Archive.asmx", "FindDocument", { documentID: documentId });
        const doc = normalizeDocuments(result)[0] ?? null;
        let downloadUrl: string | null = null;
        if (doc && (includeDownloadUrl ?? true)) {
          downloadUrl = orNull(txt(await yuki.call("Archive.asmx", "DocumentDownloadUrl", { documentID: documentId })));
        }
        return ok({ document: doc, downloadUrl, note: doc ? undefined : "No document found with this ID." });
      } catch (e) {
        return fail(e);
      }
    },
  );

  // 12. Questions from the accountant
  server.registerTool(
    "yuki_list_open_questions",
    {
      title: "Open questions from the bookkeeper",
      description: "Questions the Yuki back office / accountant still has for the company (missing documents, unclear bookings). Use to find what blocks the bookkeeping.",
      inputSchema: {},
      annotations: READ_ONLY,
    },
    async () => {
      try {
        const result = await yuki.call("Backoffice.asmx", "GetOutstandingQuestions", { administrationID: admin() });
        const raw: any[] = result?.OutstandingQuestions?.Question ?? [];
        return ok({
          count: raw.length,
          questions: raw.map((q) => ({
            date: orNull(txt(q.Date)),
            type: orNull(txt(q.Type)),
            from: orNull(txt(q.From)),
            text: orNull(txt(q.Description)),
          })),
        });
      } catch (e) {
        return fail(e);
      }
    },
  );
}

export const TOOL_NAMES = [
  "yuki_get_administration",
  "yuki_list_open_receivables",
  "yuki_list_open_payables",
  "yuki_check_invoice_status",
  "yuki_get_gl_balances",
  "yuki_list_gl_transactions",
  "yuki_list_bank_transactions",
  "yuki_list_gl_accounts",
  "yuki_get_net_revenue",
  "yuki_search_contacts",
  "yuki_search_documents",
  "yuki_list_document_folders",
  "yuki_get_document",
  "yuki_list_open_questions",
];
