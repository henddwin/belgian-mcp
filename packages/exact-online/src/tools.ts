// Tool definitions. Every resource and field used here is documented in the Exact Online REST reference:
// https://start.exactonline.be/docs/HlpRestAPIResources.aspx
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { odata, type ExactOnlineClient } from "./client.js";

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

const TOOL_SPECS: ToolSpec[] = [];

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

function addDays(iso: string, days: number): string {
  return new Date(Date.parse(iso) + days * 86_400_000).toISOString().slice(0, 10);
}

function r2(n: number): number {
  return Math.round(n * 100) / 100;
}

function num(v: unknown): number {
  return typeof v === "number" && Number.isFinite(v) ? v : 0;
}

function clean<T extends Json>(o: T): T {
  for (const k of Object.keys(o)) {
    const v = o[k];
    if (v === undefined || v === null || v === "" || (Array.isArray(v) && v.length === 0)) delete o[k];
  }
  return o;
}

function trim(v: unknown): string | undefined {
  return typeof v === "string" ? v.trim() || undefined : undefined;
}

/** snake_case view of selected PascalCase fields: pick(row, { id: "ID", name: "Name" }) */
function pick(row: Json, map: Record<string, string>): Json {
  const out: Json = {};
  for (const [k, field] of Object.entries(map)) {
    const v = row[field];
    out[k] = typeof v === "string" ? v.trim() : v;
  }
  return clean(out);
}

function select(map: Record<string, string>, extra: string[] = []): string {
  return [...new Set([...Object.values(map), ...extra])].join(",");
}

function sumBy(rows: Json[], key: string, field: string): Record<string, number> {
  const out: Record<string, number> = {};
  for (const r of rows) {
    const k = (typeof r[key] === "string" && r[key].trim()) || "EUR";
    out[k] = r2((out[k] ?? 0) + num(r[field]));
  }
  return out;
}

/** Account codes are fixed-length strings of 18 characters with leading spaces (documented on crm/Accounts). */
export function padAccountCode(code: string): string {
  return code.trim().padStart(18, " ");
}

/** "BE 0123.456.789" -> "BE0123456789" */
export function normaliseVat(v: string): string {
  return v.replace(/[\s.\-]/g, "").toUpperCase();
}

// Belgian minimum chart of accounts (PCMN / MAR): the first digit of an account number is its class.
const PCMN_CLASSES: Record<string, string> = {
  "0": "Rights and commitments not on the balance sheet",
  "1": "Equity, provisions and debts over one year",
  "2": "Formation expenses, fixed assets and receivables over one year",
  "3": "Stocks and orders in progress",
  "4": "Receivables and debts within one year",
  "5": "Investments and cash",
  "6": "Costs",
  "7": "Revenue",
};

const JOURNAL_TYPES: Record<number, string> = {
  10: "cash",
  12: "bank",
  16: "payment service",
  20: "sales",
  21: "return invoice",
  22: "purchase",
  23: "received return invoice",
  90: "general journal",
};

// ---------- field maps (snake_case name -> documented Exact property) ----------

const DIVISION = {
  division: "Code",
  name: "Description",
  company_number: "Hid",
  owner_account_code: "CustomerCode",
  owner_account_name: "CustomerName",
  vat_number: "VATNumber",
  chamber_of_commerce_number: "ChamberOfCommerceNumber",
  country: "Country",
  legislation: "Legislation",
  currency: "Currency",
  city: "City",
  postcode: "Postcode",
  status: "Status",
  is_current: "Current",
  is_main_division: "IsMainDivision",
  start_date: "StartDate",
  archive_date: "ArchiveDate",
};

const ACCOUNT = {
  id: "ID",
  code: "Code",
  name: "Name",
  search_code: "SearchCode",
  customer_status: "Status",
  is_supplier: "IsSupplier",
  is_sales: "IsSales",
  blocked: "Blocked",
  vat_number: "VATNumber",
  chamber_of_commerce: "ChamberOfCommerce",
  email: "Email",
  phone: "Phone",
  address_line1: "AddressLine1",
  postcode: "Postcode",
  city: "City",
  country: "Country",
  language: "Language",
  peppol_identifier: "PeppolIdentifier",
  payment_condition_sales: "PaymentConditionSalesDescription",
  modified: "Modified",
};

const ACCOUNT_DETAIL = {
  ...ACCOUNT,
  trade_name: "TradeName",
  address_line2: "AddressLine2",
  state: "StateName",
  country_name: "CountryName",
  website: "Website",
  peppol_identifier_type: "PeppolIdentifierType",
  eori_number: "EORINumber",
  gln_number: "GlnNumber",
  vat_liability: "VATLiability",
  sales_vat_code: "SalesVATCode",
  sales_vat_code_description: "SalesVATCodeDescription",
  purchase_vat_code: "PurchaseVATCode",
  purchase_vat_code_description: "PurchaseVATCodeDescription",
  payment_condition_sales_code: "PaymentConditionSales",
  payment_condition_purchase_code: "PaymentConditionPurchase",
  payment_condition_purchase: "PaymentConditionPurchaseDescription",
  credit_line_sales: "CreditLineSales",
  credit_line_purchase: "CreditLinePurchase",
  sales_currency: "SalesCurrency",
  purchase_currency: "PurchaseCurrency",
  invoice_account_code: "InvoiceAccountCode",
  invoice_account_name: "InvoiceAccountName",
  account_manager: "AccountManagerFullName",
  classification: "ClassificationDescription",
  customer_since: "CustomerSince",
  start_date: "StartDate",
  end_date: "EndDate",
  remarks: "Remarks",
  created: "Created",
};

const OPEN_ITEM = {
  account_id: "AccountId",
  account_code: "AccountCode",
  account_name: "AccountName",
  invoice_number: "InvoiceNumber",
  entry_number: "EntryNumber",
  invoice_date: "InvoiceDate",
  due_date: "DueDate",
  amount: "Amount",
  amount_in_transit: "AmountInTransit",
  currency: "CurrencyCode",
  description: "Description",
  your_ref: "YourRef",
  journal_code: "JournalCode",
  journal: "JournalDescription",
};

const AGING = {
  account_id: "AccountId",
  account_code: "AccountCode",
  account_name: "AccountName",
  currency: "CurrencyCode",
  total_amount: "TotalAmount",
};

const SALES_INVOICE = {
  invoice_id: "InvoiceID",
  invoice_number: "InvoiceNumber",
  invoice_date: "InvoiceDate",
  due_date: "DueDate",
  status_code: "Status",
  status: "StatusDescription",
  type_code: "Type",
  type: "TypeDescription",
  invoice_to_id: "InvoiceTo",
  invoice_to: "InvoiceToName",
  ordered_by_id: "OrderedBy",
  ordered_by: "OrderedByName",
  amount_incl_vat: "AmountFC",
  amount_excl_vat: "AmountFCExclVat",
  vat_amount: "VATAmountFC",
  amount_incl_vat_default_currency: "AmountDC",
  currency: "Currency",
  description: "Description",
  your_ref: "YourRef",
  payment_reference: "PaymentReference",
  payment_condition: "PaymentConditionDescription",
  journal_code: "Journal",
  order_number: "OrderNumber",
};

const SALES_INVOICE_LINE = {
  line_id: "ID",
  line_number: "LineNumber",
  item_id: "Item",
  item_code: "ItemCode",
  item: "ItemDescription",
  description: "Description",
  quantity: "Quantity",
  unit: "UnitCode",
  unit_price: "UnitPrice",
  net_price: "NetPrice",
  discount: "Discount",
  amount_excl_vat: "AmountFC",
  amount_excl_vat_default_currency: "AmountDC",
  vat_code: "VATCode",
  vat_code_description: "VATCodeDescription",
  vat_percentage: "VATPercentage",
  vat_amount: "VATAmountFC",
  gl_account_id: "GLAccount",
  gl_account: "GLAccountDescription",
  cost_center: "CostCenter",
  project: "ProjectDescription",
};

const ENTRY_COMMON = {
  entry_id: "EntryID",
  entry_number: "EntryNumber",
  invoice_number: "InvoiceNumber",
  entry_date: "EntryDate",
  due_date: "DueDate",
  amount_incl_vat: "AmountFC",
  vat_amount: "VATAmountFC",
  amount_incl_vat_default_currency: "AmountDC",
  vat_amount_default_currency: "VATAmountDC",
  currency: "Currency",
  description: "Description",
  journal_code: "Journal",
  journal: "JournalDescription",
  reporting_year: "ReportingYear",
  reporting_period: "ReportingPeriod",
  status_code: "Status",
  status: "StatusDescription",
  type_code: "Type",
  type: "TypeDescription",
  your_ref: "YourRef",
  payment_reference: "PaymentReference",
  payment_condition: "PaymentConditionDescription",
  document_number: "DocumentNumber",
};
const SALES_ENTRY = { ...ENTRY_COMMON, customer_id: "Customer", customer: "CustomerName" };
const PURCHASE_ENTRY = { ...ENTRY_COMMON, supplier_id: "Supplier", supplier: "SupplierName" };

const ENTRY_LINE = {
  line_id: "ID",
  line_number: "LineNumber",
  gl_account_id: "GLAccount",
  gl_account_code: "GLAccountCode",
  gl_account: "GLAccountDescription",
  description: "Description",
  quantity: "Quantity",
  amount_excl_vat: "AmountFC",
  amount_excl_vat_default_currency: "AmountDC",
  vat_code: "VATCode",
  vat_code_description: "VATCodeDescription",
  vat_percentage: "VATPercentage",
  vat_base_amount: "VATBaseAmountFC",
  vat_amount: "VATAmountFC",
  cost_center: "CostCenter",
  cost_unit: "CostUnit",
  project: "ProjectDescription",
  notes: "Notes",
};

const GL_ACCOUNT = {
  id: "ID",
  code: "Code",
  description: "Description",
  balance_side: "BalanceSide",
  balance_type: "BalanceType",
  type_code: "Type",
  type: "TypeDescription",
  vat_code: "VATCode",
  vat_gl_account_type: "VATGLAccountType",
  is_blocked: "IsBlocked",
  matching: "Matching",
  search_code: "SearchCode",
};

const TRANSACTION_LINE = {
  line_id: "ID",
  entry_id: "EntryID",
  entry_number: "EntryNumber",
  line_number: "LineNumber",
  date: "Date",
  financial_year: "FinancialYear",
  financial_period: "FinancialPeriod",
  journal_code: "JournalCode",
  journal: "JournalDescription",
  gl_account_code: "GLAccountCode",
  gl_account: "GLAccountDescription",
  account_id: "Account",
  account_code: "AccountCode",
  account_name: "AccountName",
  description: "Description",
  amount_default_currency: "AmountDC",
  amount: "AmountFC",
  currency: "Currency",
  vat_code: "VATCode",
  vat_percentage: "VATPercentage",
  vat_amount: "AmountVATFC",
  vat_base_amount: "AmountVATBaseFC",
  invoice_number: "InvoiceNumber",
  your_ref: "YourRef",
  payment_reference: "PaymentReference",
  due_date: "DueDate",
  status_code: "Status",
  type_code: "Type",
  cost_center: "CostCenter",
  cost_unit: "CostUnit",
  project_code: "ProjectCode",
  document_number: "DocumentNumber",
};

const BANK_ENTRY = {
  entry_id: "EntryID",
  entry_number: "EntryNumber",
  journal_code: "JournalCode",
  journal: "JournalDescription",
  financial_year: "FinancialYear",
  financial_period: "FinancialPeriod",
  opening_balance: "OpeningBalanceFC",
  closing_balance: "ClosingBalanceFC",
  currency: "Currency",
  status_code: "Status",
  status: "StatusDescription",
  statement_document_number: "BankStatementDocumentNumber",
  created: "Created",
  modified: "Modified",
};

const BANK_ENTRY_LINE = {
  line_id: "ID",
  entry_id: "EntryID",
  entry_number: "EntryNumber",
  line_number: "LineNumber",
  date: "Date",
  description: "Description",
  amount: "AmountFC",
  amount_default_currency: "AmountDC",
  account_id: "Account",
  account_code: "AccountCode",
  account_name: "AccountName",
  gl_account_code: "GLAccountCode",
  gl_account: "GLAccountDescription",
  our_ref: "OurRef",
  vat_code: "VATCode",
  notes: "Notes",
  document_number: "DocumentNumber",
};

const ITEM = {
  id: "ID",
  code: "Code",
  description: "Description",
  extra_description: "ExtraDescription",
  item_group_code: "ItemGroupCode",
  item_group: "ItemGroupDescription",
  unit: "Unit",
  unit_description: "UnitDescription",
  standard_sales_price: "StandardSalesPrice",
  cost_price_standard: "CostPriceStandard",
  cost_price_currency: "CostPriceCurrency",
  sales_vat_code: "SalesVatCode",
  sales_vat_code_description: "SalesVatCodeDescription",
  is_sales_item: "IsSalesItem",
  is_purchase_item: "IsPurchaseItem",
  is_stock_item: "IsStockItem",
  stock: "Stock",
  barcode: "Barcode",
  gl_revenue_code: "GLRevenueCode",
  end_date: "EndDate",
};

const VAT_CODE = {
  id: "ID",
  code: "Code",
  description: "Description",
  type: "Type",
  transaction_type: "VATTransactionType",
  charged: "Charged",
  eu_sales_listing: "EUSalesListing",
  exclude_vat_listing: "ExcludeVATListing",
  is_blocked: "IsBlocked",
  gl_to_pay_id: "GLToPay",
  gl_to_claim_id: "GLToClaim",
  legal_text: "LegalText",
};

const JOURNAL = {
  id: "ID",
  code: "Code",
  description: "Description",
  type_code: "Type",
  currency: "Currency",
  gl_account_code: "GLAccountCode",
  gl_account: "GLAccountDescription",
  bank_account_iban: "BankAccountIBAN",
  bank_name: "BankName",
  is_blocked: "IsBlocked",
};

const PERIOD = { year: "FinYear", period: "FinPeriod", start_date: "StartDate", end_date: "EndDate" };

// ---------- shared schemas ----------

const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD");
const guid = z.string().uuid();
const division = z
  .number()
  .int()
  .positive()
  .optional()
  .describe("Division (company) number from exact_online_list_divisions. Default: EXACT_ONLINE_DIVISION, else the user's current division.");

function ageBucket(days: number): string {
  if (days <= 0) return "not_due";
  if (days <= 30) return "1_30";
  if (days <= 60) return "31_60";
  if (days <= 90) return "61_90";
  return "over_90";
}

// ---------- registration ----------

export function registerTools(server: McpServer, client: ExactOnlineClient, opts: ToolOptions): string[] {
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

  /** date range filter on one field; both ends inclusive */
  const between = (field: string, from?: string, to?: string) =>
    odata.and(from && `${field} ge ${odata.date(from)}`, to && `${field} le ${odata.date(to)}`);

  // ===================== READ TOOLS =====================

  tool(
    "exact_online_get_current_user",
    false,
    "Who is logged in, and which division (company) is current. Use to check the connection.",
    "Returns the logged-in Exact Online user (name, email, language), the current division number and the name and VAT number of the company that owns that division. Use it first to check the connection and to learn the default division.",
    {},
    async () => {
      const me = await client.me();
      return {
        ...pick(me, {
          user_id: "UserID",
          full_name: "FullName",
          email: "Email",
          user_name: "UserName",
          language: "LanguageCode",
          current_division: "CurrentDivision",
          division_owner_code: "DivisionCustomerCode",
          division_owner_name: "DivisionCustomerName",
          division_owner_vat_number: "DivisionCustomerVatNumber",
          legislation: "Legislation",
          package_code: "PackageCode",
          server_time: "ServerTime",
        }),
        host: client.baseUrl,
      };
    },
  );

  tool(
    "exact_online_list_divisions",
    false,
    "The divisions (companies) the logged-in user can reach, with number, name, VAT number and status.",
    "Returns the divisions (companies, 'administraties') the logged-in user has access to: division number, name, owner account, VAT number, country, currency, status (0 inactive, 1 active, 2 archived) and which one is current. An accountant sees the divisions of their clients too. Use the division number as the `division` argument of the other tools.",
    { limit: z.number().int().min(1).max(2000).optional().describe("Maximum divisions to return (default 500)") },
    async (a) => {
      const { items, truncated } = await client.list("system/Divisions", { $select: select(DIVISION) }, a.limit ?? 500);
      return { count: items.length, truncated, divisions: items.map((d) => pick(d, DIVISION)) };
    },
  );

  tool(
    "exact_online_search_accounts",
    false,
    "Find relations (customers and suppliers) by name, VAT number, code or email.",
    "Searches relations (Exact calls customers and suppliers 'accounts') by part of the name, exact VAT number, exact account code or exact email. Returns id, code, name, customer status (C customer, P prospect, S suspect, A none), supplier flag, VAT number, chamber of commerce (enterprise) number, address, language and Peppol identifier. Use it to find the account id that other tools need.",
    {
      name: z.string().min(1).optional().describe("Part of the name"),
      vat_number: z.string().min(4).optional().describe("Exact match after removing spaces and dots, e.g. BE0123456789"),
      code: z.string().min(1).optional().describe("Account code as shown in Exact, e.g. 1001"),
      email: z.string().min(3).optional(),
      only: z.enum(["customers", "suppliers"]).optional().describe("customers = customer status C; suppliers = supplier flag set"),
      include_blocked: z.boolean().optional().describe("Also return blocked relations (default false)"),
      limit: z.number().int().min(1).max(1000).optional().describe("Default 60"),
      division,
    },
    async (a) => {
      const filter = odata.and(
        a.name && `substringof(${odata.str(a.name)},Name) eq true`,
        a.vat_number && `VATNumber eq ${odata.str(normaliseVat(a.vat_number))}`,
        a.code && `Code eq ${odata.str(padAccountCode(a.code))}`,
        a.email && `Email eq ${odata.str(a.email)}`,
        a.only === "customers" && `Status eq 'C'`,
        a.only === "suppliers" && `IsSupplier eq true`,
        !a.include_blocked && `Blocked eq false`,
      );
      if (!filter) {
        // crm/Accounts has mandatory filtering: a GET without $filter is refused with HTTP 400.
        throw new Error("Give at least one of name, vat_number, code, email or only (Exact requires a filter on relations).");
      }
      const { items, truncated } = await client.list("crm/Accounts", { $select: select(ACCOUNT), $filter: filter }, a.limit ?? 60, a.division);
      return { count: items.length, truncated, accounts: items.map((r) => pick(r, ACCOUNT)) };
    },
  );

  tool(
    "exact_online_get_account",
    false,
    "One relation with all details, optionally with its open receivables and payables.",
    "Returns one relation (customer or supplier) by id: names, VAT and enterprise number, address, language, Peppol identifier, VAT codes, payment conditions, credit lines, invoice account. With include_open_items it adds the open receivable and payable items of this relation (two more API calls, needs the financial scopes).",
    {
      account_id: guid.describe("Account id from exact_online_search_accounts"),
      include_open_items: z.boolean().optional().describe("Also read open receivables and payables of this relation (default false)"),
      division,
    },
    async (a) => {
      const { items } = await client.list(
        "crm/Accounts",
        { $select: select(ACCOUNT_DETAIL), $filter: `ID eq ${odata.guid(a.account_id)}` },
        1,
        a.division,
      );
      if (!items.length) {
        throw new Error(`No relation with id ${a.account_id} in this division (or the user has no rights to see it: Exact then returns an empty list).`);
      }
      const out: Json = { account: pick(items[0], ACCOUNT_DETAIL) };
      if (a.include_open_items) {
        const q = { accountId: odata.guid(a.account_id), $select: select(OPEN_ITEM) };
        const rec = await client.list("read/financial/ReceivablesListByAccount", q, 500, a.division);
        const pay = await client.list("read/financial/PayablesListByAccount", q, 500, a.division);
        out.open_receivables = openItems(rec.items, today(), rec.truncated);
        out.open_payables = openItems(pay.items, today(), pay.truncated);
      }
      return out;
    },
  );

  const openItemShape = {
    account_id: guid.optional().describe("Only items of this relation (id from exact_online_search_accounts)"),
    min_days_overdue: z.number().int().min(0).optional().describe("Only items at least this many days past their due date"),
    limit: z.number().int().min(1).max(2000).optional().describe("Maximum items in the answer, oldest due date first (default 100)"),
    max_read: z.number().int().min(60).max(20000).optional().describe("Maximum items to read from Exact before summarising (default 3000)"),
    division,
  };
  type OpenItemArgs = { account_id?: string; min_days_overdue?: number; limit?: number; max_read?: number; division?: number };

  const openItemTool = (kind: "Receivables" | "Payables") => async (a: OpenItemArgs) => {
    const res = a.account_id
      ? await client.list(
          `read/financial/${kind}ListByAccount`,
          { accountId: odata.guid(a.account_id), $select: select(OPEN_ITEM) },
          a.max_read ?? 3000,
          a.division,
        )
      : await client.list(`read/financial/${kind}List`, { $select: select(OPEN_ITEM) }, a.max_read ?? 3000, a.division);
    return openItems(res.items, today(), res.truncated, a.min_days_overdue, a.limit ?? 100);
  };

  tool(
    "exact_online_list_receivables",
    false,
    "Open customer items (unpaid sales invoices) with days overdue, totals and ageing buckets.",
    "Returns the open receivable items (unpaid or partly paid customer invoices and collections) with customer, invoice number, invoice date, due date, open amount and days overdue, oldest due date first, plus totals per currency and ageing buckets (not due, 1-30, 31-60, 61-90, over 90 days). Use it for 'who still has to pay us' and overdue lists. Amounts keep the sign Exact returns.",
    openItemShape,
    openItemTool("Receivables"),
  );

  tool(
    "exact_online_list_payables",
    false,
    "Open supplier items (unpaid purchase invoices) with days overdue, totals and ageing buckets.",
    "Returns the open payable items (unpaid or partly paid supplier invoices and payments) with supplier, invoice number, invoice date, due date, open amount, amount already sent to the bank (in transit) and days overdue, oldest due date first, plus totals per currency and ageing buckets. Use it for 'what do we still have to pay'. Amounts keep the sign Exact returns.",
    openItemShape,
    openItemTool("Payables"),
  );

  const agingShape = {
    kind: z.enum(["receivables", "payables"]).describe("receivables = customers, payables = suppliers"),
    limit: z.number().int().min(1).max(2000).optional().describe("Maximum relations in the answer, largest total first (default 50)"),
    max_read: z.number().int().min(60).max(20000).optional().describe("Maximum relations to read before summarising (default 3000)"),
    division,
  };
  const agingTool = (kind: "Receivables" | "Payables") => async (a: { limit?: number; max_read?: number; division?: number }) => {
    const fields = [...Object.values(AGING)];
    for (const n of [1, 2, 3, 4]) fields.push(`AgeGroup${n}`, `AgeGroup${n}Amount`, `AgeGroup${n}Description`);
    const { items, truncated } = await client.list(
      `read/financial/Aging${kind}List`,
      { $select: fields.join(",") },
      a.max_read ?? 3000,
      a.division,
    );
    const groups = [1, 2, 3, 4].map((n) => ({
      group: n,
      description: trim(items.find((r) => trim(r[`AgeGroup${n}Description`]))?.[`AgeGroup${n}Description`]),
      amount: r2(items.reduce((s, r) => s + num(r[`AgeGroup${n}Amount`]), 0)),
    }));
    const rows = items
      .map((r): Json => ({
        ...pick(r, AGING),
        age_groups: [1, 2, 3, 4].map((n) => num(r[`AgeGroup${n}Amount`])),
      }))
      .sort((x, y) => Math.abs(num(y.total_amount)) - Math.abs(num(x.total_amount)));
    return {
      relations_read: items.length,
      truncated,
      total_per_currency: sumBy(items, "CurrencyCode", "TotalAmount"),
      age_groups: groups,
      note: "age_groups per relation are the amounts of age group 1 to 4, in the order of the age_groups list above. The age group limits are set in Exact.",
      relations: rows.slice(0, a.limit ?? 50),
    };
  };

  tool(
    "exact_online_get_aging",
    false,
    "Outstanding amounts per customer or per supplier, split over Exact's four age groups.",
    "Returns the outstanding amount per relation split over the four age groups configured in Exact (with their descriptions), largest total first, plus the totals per age group. kind 'receivables' covers customers, 'payables' covers suppliers. Cheaper than reading every open item; use it for a credit control overview or to see which suppliers are owed most and for how long.",
    agingShape,
    (a) => agingTool(a.kind === "payables" ? "Payables" : "Receivables")(a),
  );

  tool(
    "exact_online_get_outstanding_overview",
    false,
    "Totals of outstanding and overdue invoices, to receive and to pay, in one call.",
    "Returns per currency the number and total amount of invoices still to be received and still to be paid, and how much of each is overdue. One API call; use it for a quick cash position before drilling into receivables or payables.",
    { division },
    async (a) => {
      const { items } = await client.list("read/financial/OutstandingInvoicesOverview", {}, 60, a.division);
      return {
        per_currency: items.map((r) =>
          pick(r, {
            currency: "CurrencyCode",
            receivable_count: "OutstandingReceivableInvoiceCount",
            receivable_amount: "OutstandingReceivableInvoiceAmount",
            receivable_overdue_count: "OverdueReceivableInvoiceCount",
            receivable_overdue_amount: "OverdueReceivableInvoiceAmount",
            payable_count: "OutstandingPayableInvoiceCount",
            payable_amount: "OutstandingPayableInvoiceAmount",
            payable_overdue_count: "OverduePayableInvoiceCount",
            payable_overdue_amount: "OverduePayableInvoiceAmount",
          }),
        ),
      };
    },
  );

  tool(
    "exact_online_list_sales_invoices",
    false,
    "Sales invoices from the invoicing module by date, status, customer or number.",
    "Returns sales invoices made in Exact's invoicing module: number, date, due date, status (10 draft, 20 open, 50 processed), type (8020 invoice, 8021 credit note, 8023 direct invoice, 8024 direct credit note), customer, amounts including and excluding VAT, payment reference. Newest first. Without dates it reads the last 90 days. Invoices booked directly in the ledger are not here: use exact_online_list_sales_entries for those.",
    {
      date_from: date.optional().describe("Invoice date from (default: 90 days ago, unless invoice_number is given)"),
      date_to: date.optional(),
      status: z.enum(["draft", "open", "processed"]).optional(),
      customer_id: guid.optional().describe("Account id of the customer that receives the invoice"),
      invoice_number: z.number().int().optional(),
      limit: z.number().int().min(1).max(5000).optional().describe("Default 100"),
      division,
    },
    async (a) => {
      const from = a.date_from ?? (a.invoice_number === undefined ? addDays(today(), -90) : undefined);
      const filter = odata.and(
        between("InvoiceDate", from, a.date_to),
        a.status && `Status eq ${{ draft: 10, open: 20, processed: 50 }[a.status]}`,
        a.customer_id && `InvoiceTo eq ${odata.guid(a.customer_id)}`,
        a.invoice_number !== undefined && `InvoiceNumber eq ${a.invoice_number}`,
      );
      const { items, truncated } = await client.list(
        "salesinvoice/SalesInvoices",
        { $select: select(SALES_INVOICE), $filter: filter },
        a.limit ?? 100,
        a.division,
      );
      const rows = items.map((r) => pick(r, SALES_INVOICE)).sort((x, y) => String(y.invoice_date ?? "").localeCompare(String(x.invoice_date ?? "")));
      return {
        date_from: from,
        date_to: a.date_to,
        count: rows.length,
        truncated,
        total_incl_vat_per_currency: sumBy(items, "Currency", "AmountFC"),
        invoices: rows,
      };
    },
  );

  tool(
    "exact_online_get_sales_invoice",
    false,
    "One sales invoice with its lines (items, quantities, prices, VAT).",
    "Returns one sales invoice from the invoicing module by id, with header (customer, dates, status, totals, payment reference, remarks) and all lines (item, description, quantity, unit price, net price, amount excluding VAT, VAT code, percentage and amount). Get the id from exact_online_list_sales_invoices.",
    { invoice_id: guid, division },
    async (a) => {
      const head = await client.list(
        "salesinvoice/SalesInvoices",
        { $select: select(SALES_INVOICE, ["Remarks", "DeliverToName", "SalespersonFullName", "AmountDiscount", "Created", "Modified"]), $filter: `InvoiceID eq ${odata.guid(a.invoice_id)}` },
        1,
        a.division,
      );
      if (!head.items.length) throw new Error(`No sales invoice with id ${a.invoice_id} in this division.`);
      const lines = await client.list(
        "salesinvoice/SalesInvoiceLines",
        { $select: select(SALES_INVOICE_LINE), $filter: `InvoiceID eq ${odata.guid(a.invoice_id)}` },
        1000,
        a.division,
      );
      const h = head.items[0];
      return {
        invoice: {
          ...pick(h, SALES_INVOICE),
          ...pick(h, { remarks: "Remarks", deliver_to: "DeliverToName", salesperson: "SalespersonFullName", discount_amount: "AmountDiscount", created: "Created", modified: "Modified" }),
        },
        lines: lines.items.map((l) => pick(l, SALES_INVOICE_LINE)).sort((x, y) => num(x.line_number) - num(y.line_number)),
        lines_truncated: lines.truncated,
      };
    },
  );

  const entryShape = (party: string) => ({
    date_from: date.optional().describe("Entry (invoice) date from (default: 90 days ago, unless entry_number is given)"),
    date_to: date.optional(),
    [`${party}_id`]: guid.optional().describe(`Account id of the ${party}`),
    status: z.enum(["open", "processed"]).optional().describe("open = 20, processed = 50"),
    entry_number: z.number().int().optional(),
    limit: z.number().int().min(1).max(5000).optional().describe("Default 100"),
    division,
  });

  const entryTool = (kind: "sales" | "purchase") => async (a: Json) => {
    const map = kind === "sales" ? SALES_ENTRY : PURCHASE_ENTRY;
    const partyField = kind === "sales" ? "Customer" : "Supplier";
    const partyId: string | undefined = a[kind === "sales" ? "customer_id" : "supplier_id"];
    const from = a.date_from ?? (a.entry_number === undefined ? addDays(today(), -90) : undefined);
    const filter = odata.and(
      between("EntryDate", from, a.date_to),
      partyId && `${partyField} eq ${odata.guid(partyId)}`,
      a.status && `Status eq ${a.status === "open" ? 20 : 50}`,
      a.entry_number !== undefined && `EntryNumber eq ${a.entry_number}`,
    );
    const resource = kind === "sales" ? "salesentry/SalesEntries" : "purchaseentry/PurchaseEntries";
    const { items, truncated } = await client.list(resource, { $select: select(map), $filter: filter }, a.limit ?? 100, a.division);
    const rows = items.map((r) => pick(r, map)).sort((x, y) => String(y.entry_date ?? "").localeCompare(String(x.entry_date ?? "")));
    return {
      date_from: from,
      date_to: a.date_to,
      count: rows.length,
      truncated,
      total_incl_vat_default_currency: r2(items.reduce((s, r) => s + num(r.AmountDC), 0)),
      total_vat_default_currency: r2(items.reduce((s, r) => s + num(r.VATAmountDC), 0)),
      entries: rows,
    };
  };

  tool(
    "exact_online_list_sales_entries",
    false,
    "Sales invoices and credit notes as booked in the ledger, by date, customer or status.",
    "Returns sales entries: the financial bookings of sales invoices (type 20) and sales credit notes (type 21), whether they come from the invoicing module or were entered by the bookkeeper. Per entry: number, date, due date, customer, amount including VAT, VAT amount, journal, reporting year and period, status. Newest first, with totals. Without dates it reads the last 90 days. Use it for revenue questions in any Exact package.",
    entryShape("customer"),
    entryTool("sales"),
  );

  tool(
    "exact_online_list_purchase_entries",
    false,
    "Purchase invoices and credit notes as booked in the ledger, by date, supplier or status.",
    "Returns purchase entries: the financial bookings of purchase invoices (type 30) and purchase credit notes (type 31). Per entry: number, date, due date, supplier, amount including VAT, VAT amount, supplier's reference, journal, reporting year and period, status (5 rejected, 20 open, 50 processed). Newest first, with totals. Without dates it reads the last 90 days. Use it for cost and supplier questions.",
    entryShape("supplier"),
    entryTool("purchase"),
  );

  const entryDetailTool = (kind: "sales" | "purchase") => async (a: { entry_id: string; division?: number }) => {
    const map = kind === "sales" ? SALES_ENTRY : PURCHASE_ENTRY;
    const base = kind === "sales" ? "salesentry/SalesEntr" : "purchaseentry/PurchaseEntr";
    const idFilter = `EntryID eq ${odata.guid(a.entry_id)}`;
    const head = await client.list(`${base}ies`, { $select: select(map), $filter: idFilter }, 1, a.division);
    if (!head.items.length) throw new Error(`No ${kind} entry with id ${a.entry_id} in this division.`);
    const lineMap = kind === "purchase" ? { ...ENTRY_LINE, vat_non_deductible_percentage: "VATNonDeductiblePercentage", private_use_percentage: "PrivateUsePercentage" } : ENTRY_LINE;
    const lines = await client.list(`${base}yLines`, { $select: select(lineMap), $filter: idFilter }, 1000, a.division);
    return {
      entry: pick(head.items[0], map),
      lines: lines.items.map((l) => pick(l, lineMap)).sort((x, y) => num(x.line_number) - num(y.line_number)),
      lines_truncated: lines.truncated,
    };
  };

  tool(
    "exact_online_get_entry",
    false,
    "One sales or purchase entry with its ledger lines (G/L account, amount, VAT code).",
    "Returns one sales entry or purchase entry by id with header and lines: G/L account code and name, description, amount excluding VAT, VAT code, percentage, base and VAT amount, cost center and project (and for purchases the non-deductible VAT percentage). Use it to see how an invoice was booked. Get the id from exact_online_list_sales_entries or exact_online_list_purchase_entries.",
    { kind: z.enum(["sales", "purchase"]), entry_id: guid, division },
    (a) => entryDetailTool(a.kind)(a),
  );

  tool(
    "exact_online_list_gl_accounts",
    false,
    "The chart of accounts (G/L accounts) with code, name, type and VAT code.",
    "Returns the general ledger accounts of the division: code, description, balance type (B balance sheet, W profit and loss), balance side (D debit, C credit), type (for example 12 bank, 20 accounts receivable, 22 accounts payable, 24 VAT, 110 revenue), linked VAT code and blocked flag. Belgian divisions follow the PCMN/MAR numbering, so code_prefix '6' gives costs and '7' revenue. Use it to translate account numbers into names and to find account codes.",
    {
      code_prefix: z.string().min(1).optional().describe("Only accounts whose code starts with this, e.g. 61 or 7"),
      search: z.string().min(1).optional().describe("Only accounts whose description contains this text"),
      balance_type: z.enum(["balance_sheet", "profit_loss"]).optional(),
      include_blocked: z.boolean().optional().describe("Default false"),
      max_read: z.number().int().min(60).max(10000).optional().describe("Maximum accounts to read (default 3000)"),
      division,
    },
    async (a) => {
      const filter = odata.and(
        a.balance_type && `BalanceType eq '${a.balance_type === "balance_sheet" ? "B" : "W"}'`,
        !a.include_blocked && `IsBlocked eq false`,
      );
      const { items, truncated } = await client.list(
        "financial/GLAccounts",
        { $select: select(GL_ACCOUNT), $filter: filter },
        a.max_read ?? 3000,
        a.division,
      );
      const needle = a.search?.toLowerCase();
      const rows = items
        .map((r) => pick(r, GL_ACCOUNT))
        .filter((r) => (!a.code_prefix || String(r.code ?? "").startsWith(a.code_prefix)) && (!needle || String(r.description ?? "").toLowerCase().includes(needle)))
        .sort((x, y) => String(x.code ?? "").localeCompare(String(y.code ?? "")));
      return { accounts_read: items.length, truncated, count: rows.length, gl_accounts: rows };
    },
  );

  tool(
    "exact_online_list_transaction_lines",
    false,
    "Ledger lines (all journals) by date or period, G/L account, relation, journal or entry number.",
    "Returns financial transaction lines from every journal (sales, purchase, bank, cash, general): date, year and period, journal, entry number, G/L account, relation, description, amount in the default currency and in the transaction currency, VAT code and amounts, invoice number, status (20 open, 50 processed). Includes the sum of the amounts read. Filter by a date range or by financial year and period (both together), and by G/L account code, relation, journal or entry number. Without any period it reads the last 90 days. Use it for 'what was booked on account 613000' or to inspect one entry.",
    {
      date_from: date.optional().describe("Entry date from"),
      date_to: date.optional(),
      financial_year: z.number().int().min(1990).max(2100).optional().describe("Must be combined with financial_period"),
      financial_period: z.number().int().min(0).max(99).optional().describe("Must be combined with financial_year"),
      gl_account_code: z.string().min(1).optional().describe("Exact G/L account code, e.g. 613000"),
      account_id: guid.optional().describe("Relation (customer or supplier) id"),
      journal_code: z.string().min(1).optional().describe("Journal code from exact_online_list_journals"),
      entry_number: z.number().int().optional(),
      status: z.enum(["open", "processed"]).optional(),
      limit: z.number().int().min(1).max(20000).optional().describe("Default 300"),
      division,
    },
    async (a) => {
      if ((a.financial_year === undefined) !== (a.financial_period === undefined)) {
        throw new Error("Exact only filters on financial_year and financial_period together: give both or neither.");
      }
      const hasPeriod = a.financial_year !== undefined || a.entry_number !== undefined || a.date_from !== undefined || a.date_to !== undefined;
      const from = a.date_from ?? (hasPeriod ? undefined : addDays(today(), -90));
      const filter = odata.and(
        between("Date", from, a.date_to),
        a.financial_year !== undefined && `FinancialYear eq ${a.financial_year} and FinancialPeriod eq ${a.financial_period}`,
        a.gl_account_code && `GLAccountCode eq ${odata.str(a.gl_account_code)}`,
        a.account_id && `Account eq ${odata.guid(a.account_id)}`,
        a.journal_code && `JournalCode eq ${odata.str(a.journal_code)}`,
        a.entry_number !== undefined && `EntryNumber eq ${a.entry_number}`,
        a.status && `Status eq ${a.status === "open" ? 20 : 50}`,
      );
      const { items, truncated } = await client.list(
        "financialtransaction/TransactionLines",
        { $select: select(TRANSACTION_LINE), $filter: filter },
        a.limit ?? 300,
        a.division,
      );
      const rows = items.map((r) => pick(r, TRANSACTION_LINE)).sort((x, y) => String(x.date ?? "").localeCompare(String(y.date ?? "")));
      const amounts = items.map((r) => num(r.AmountDC));
      return {
        date_from: from,
        date_to: a.date_to,
        count: rows.length,
        truncated,
        sum_amount_default_currency: r2(amounts.reduce((s, v) => s + v, 0)),
        sum_positive_amounts: r2(amounts.filter((v) => v > 0).reduce((s, v) => s + v, 0)),
        sum_negative_amounts: r2(amounts.filter((v) => v < 0).reduce((s, v) => s + v, 0)),
        lines: rows,
      };
    },
  );

  tool(
    "exact_online_get_trial_balance",
    false,
    "Debit, credit and balance per G/L account and per PCMN class for a reporting year.",
    "Returns a trial balance built from Exact's ReportingBalance service for one reporting year, optionally limited to a range of periods: per G/L account the debit total, credit total and balance, plus totals per first digit of the account code (the Belgian PCMN/MAR class: 6 costs, 7 revenue). Open and processed entries are both included. Exact returns one row per account, period, cost center and cost unit at 60 rows per call, so a full year on a large ledger costs many calls; narrow it with periods, balance_type or code_prefix output filtering. Use it for 'trial balance', 'costs per class' and 'revenue this year'.",
    {
      year: z.number().int().min(1990).max(2100).optional().describe("Reporting year (default: the current calendar year)"),
      period_from: z.number().int().min(0).max(99).optional(),
      period_to: z.number().int().min(0).max(99).optional(),
      balance_type: z.enum(["balance_sheet", "profit_loss"]).optional().describe("Only balance sheet (B) or profit and loss (W) accounts"),
      code_prefix: z.string().min(1).optional().describe("Only show accounts whose code starts with this (class totals still cover everything read)"),
      include_accounts: z.boolean().optional().describe("Include the per-account rows (default true)"),
      max_rows: z.number().int().min(60).max(60000).optional().describe("Maximum ReportingBalance rows to read (default 6000, i.e. up to 100 calls)"),
      division,
    },
    async (a) => {
      const year = a.year ?? Number(today().slice(0, 4));
      const filter = odata.and(
        `ReportingYear eq ${year}`,
        a.period_from !== undefined && `ReportingPeriod ge ${a.period_from}`,
        a.period_to !== undefined && `ReportingPeriod le ${a.period_to}`,
        a.balance_type && `BalanceType eq '${a.balance_type === "balance_sheet" ? "B" : "W"}'`,
      );
      const { items, truncated } = await client.list(
        "financial/ReportingBalance",
        {
          $select: "GLAccountCode,GLAccountDescription,BalanceType,ReportingYear,ReportingPeriod,Amount,AmountDebit,AmountCredit,Count,Status",
          $filter: filter,
        },
        a.max_rows ?? 6000,
        a.division,
      );
      const perAccount = new Map<string, Json>();
      const perClass = new Map<string, Json>();
      const periods = new Set<number>();
      let debit = 0;
      let credit = 0;
      for (const r of items) {
        const code = trim(r.GLAccountCode) ?? "";
        if (typeof r.ReportingPeriod === "number") periods.add(r.ReportingPeriod);
        const acc = perAccount.get(code) ?? { code, description: trim(r.GLAccountDescription), balance_type: r.BalanceType, debit: 0, credit: 0, balance: 0, transactions: 0 };
        acc.debit += num(r.AmountDebit);
        acc.credit += num(r.AmountCredit);
        acc.balance += num(r.Amount);
        acc.transactions += num(r.Count);
        perAccount.set(code, acc);
        const cls = code.slice(0, 1) || "?";
        const c = perClass.get(cls) ?? { class: cls, name: PCMN_CLASSES[cls], debit: 0, credit: 0, balance: 0 };
        c.debit += num(r.AmountDebit);
        c.credit += num(r.AmountCredit);
        c.balance += num(r.Amount);
        perClass.set(cls, c);
        debit += num(r.AmountDebit);
        credit += num(r.AmountCredit);
      }
      const round = (o: Json) => clean({ ...o, debit: r2(o.debit), credit: r2(o.credit), balance: r2(o.balance) });
      const accounts = [...perAccount.values()]
        .filter((x) => !a.code_prefix || x.code.startsWith(a.code_prefix))
        .sort((x, y) => x.code.localeCompare(y.code))
        .map(round);
      return {
        year,
        periods_found: [...periods].sort((x, y) => x - y),
        rows_read: items.length,
        truncated,
        total_debit: r2(debit),
        total_credit: r2(credit),
        per_class: [...perClass.values()].sort((x, y) => x.class.localeCompare(y.class)).map(round),
        account_count: accounts.length,
        ...(a.include_accounts === false ? {} : { accounts }),
        note: "debit, credit and balance are the sums of AmountDebit, AmountCredit and Amount as Exact reports them for the rows read. When truncated is true the totals are incomplete: narrow the periods or raise max_rows.",
      };
    },
  );

  tool(
    "exact_online_get_profit_loss_overview",
    false,
    "Revenue, costs and result for the current period and year against the previous year.",
    "Returns Exact's profit and loss overview: revenue, costs and result for the current financial year and current period, and the same for the previous year and the same period last year. One API call. Exact determines the current period from today's date and the financial period setup. Use it for 'how are we doing this year compared to last year'.",
    { division },
    async (a) => {
      const { items } = await client.list("read/financial/ProfitLossOverview", {}, 60, a.division);
      return {
        overview: items.map((r) =>
          pick(r, {
            currency: "CurrencyCode",
            current_year: "CurrentYear",
            current_period: "CurrentPeriod",
            revenue_current_year: "RevenueCurrentYear",
            costs_current_year: "CostsCurrentYear",
            result_current_year: "ResultCurrentYear",
            revenue_current_period: "RevenueCurrentPeriod",
            costs_current_period: "CostsCurrentPeriod",
            result_current_period: "ResultCurrentPeriod",
            previous_year: "PreviousYear",
            previous_year_period: "PreviousYearPeriod",
            revenue_previous_year: "RevenuePreviousYear",
            costs_previous_year: "CostsPreviousYear",
            result_previous_year: "ResultPreviousYear",
            revenue_previous_year_period: "RevenuePreviousYearPeriod",
            costs_previous_year_period: "CostsPreviousYearPeriod",
            result_previous_year_period: "ResultPreviousYearPeriod",
          }),
        ),
      };
    },
  );

  tool(
    "exact_online_list_bank_entries",
    false,
    "Bank statements booked in Exact: journal, period, opening and closing balance, status.",
    "Returns bank entries (the headers of bank statements booked in bank and payment service journals): entry number, journal, financial year and period, opening balance, closing balance, currency and status (20 open, 50 processed). Without a year it reads the current calendar year. Use it to check the latest booked bank balance per journal, then exact_online_list_bank_entry_lines for the movements.",
    {
      financial_year: z.number().int().min(1990).max(2100).optional().describe("Default: the current calendar year"),
      financial_period: z.number().int().min(0).max(99).optional(),
      journal_code: z.string().min(1).optional().describe("Bank journal code from exact_online_list_journals"),
      status: z.enum(["open", "processed"]).optional(),
      limit: z.number().int().min(1).max(5000).optional().describe("Default 200"),
      division,
    },
    async (a) => {
      const year = a.financial_year ?? Number(today().slice(0, 4));
      const filter = odata.and(
        `FinancialYear eq ${year}`,
        a.financial_period !== undefined && `FinancialPeriod eq ${a.financial_period}`,
        a.journal_code && `JournalCode eq ${odata.str(a.journal_code)}`,
        a.status && `Status eq ${a.status === "open" ? 20 : 50}`,
      );
      const { items, truncated } = await client.list(
        "financialtransaction/BankEntries",
        { $select: select(BANK_ENTRY), $filter: filter },
        a.limit ?? 200,
        a.division,
      );
      const rows = items
        .map((r) => pick(r, BANK_ENTRY))
        .sort((x, y) => num(y.financial_period) - num(x.financial_period) || num(y.entry_number) - num(x.entry_number));
      return { financial_year: year, count: rows.length, truncated, bank_entries: rows };
    },
  );

  tool(
    "exact_online_list_bank_entry_lines",
    false,
    "Bank statement lines: date, amount, description, linked relation and G/L account.",
    "Returns the lines of booked bank statements: date, description, amount, linked relation (if any), G/L account and Exact's own reference. Filter by one bank entry, a date range or a relation. Without entry_id or dates it reads the last 90 days. With only_without_relation it keeps only lines that are not linked to a customer or supplier. Use it to look up a payment or to review bank movements.",
    {
      entry_id: guid.optional().describe("Bank entry id from exact_online_list_bank_entries"),
      date_from: date.optional(),
      date_to: date.optional(),
      account_id: guid.optional().describe("Relation id"),
      only_without_relation: z.boolean().optional().describe("Keep only lines without a linked relation (filtered after reading)"),
      limit: z.number().int().min(1).max(10000).optional().describe("Maximum lines to read (default 300)"),
      division,
    },
    async (a) => {
      const from = a.date_from ?? (a.entry_id || a.date_to ? undefined : addDays(today(), -90));
      const filter = odata.and(
        a.entry_id && `EntryID eq ${odata.guid(a.entry_id)}`,
        between("Date", from, a.date_to),
        a.account_id && `Account eq ${odata.guid(a.account_id)}`,
      );
      const { items, truncated } = await client.list(
        "financialtransaction/BankEntryLines",
        { $select: select(BANK_ENTRY_LINE), $filter: filter },
        a.limit ?? 300,
        a.division,
      );
      const rows = items
        .map((r) => pick(r, BANK_ENTRY_LINE))
        .filter((r) => !a.only_without_relation || !r.account_id)
        .sort((x, y) => String(y.date ?? "").localeCompare(String(x.date ?? "")));
      return {
        date_from: from,
        date_to: a.date_to,
        lines_read: items.length,
        truncated,
        count: rows.length,
        sum_amount: r2(rows.reduce((s, r) => s + num(r.amount), 0)),
        lines: rows,
      };
    },
  );

  tool(
    "exact_online_search_items",
    false,
    "Find items (products and services) by code or description, with prices, VAT code and stock.",
    "Searches items by exact code or part of the description. Returns code, description, item group, unit, standard sales price, standard cost price, sales VAT code, sales/purchase/stock flags and quantity in stock. Use it to find the item id needed for an invoice line or to answer price and stock questions.",
    {
      code: z.string().min(1).optional().describe("Exact item code"),
      description: z.string().min(1).optional().describe("Part of the description"),
      only_sales_items: z.boolean().optional(),
      only_stock_items: z.boolean().optional(),
      limit: z.number().int().min(1).max(5000).optional().describe("Default 60"),
      division,
    },
    async (a) => {
      const filter = odata.and(
        a.code && `Code eq ${odata.str(a.code)}`,
        a.description && `substringof(${odata.str(a.description)},Description) eq true`,
        a.only_sales_items && `IsSalesItem eq true`,
        a.only_stock_items && `IsStockItem eq true`,
      );
      if (!filter) {
        // logistics/Items has mandatory filtering: a GET without $filter is refused with HTTP 400.
        throw new Error("Give at least one of code, description, only_sales_items or only_stock_items (Exact requires a filter on items).");
      }
      const { items, truncated } = await client.list("logistics/Items", { $select: select(ITEM), $filter: filter }, a.limit ?? 60, a.division);
      return { count: items.length, truncated, items: items.map((r) => pick(r, ITEM)) };
    },
  );

  tool(
    "exact_online_list_vat_codes",
    false,
    "The VAT codes of the division with description, type and usage flags.",
    "Returns the VAT codes defined in the division: code, description, calculation type, whether it is for sales, purchases or both (S, P, B), reverse-charge flag, EU sales listing flag, VAT listing exclusion and blocked flag. VAT codes differ per division, so read them before interpreting VAT codes on entries. The percentages are not included; ledger and invoice lines carry the percentage that was applied.",
    { include_blocked: z.boolean().optional().describe("Default false"), division },
    async (a) => {
      const { items, truncated } = await client.list(
        "vat/VATCodes",
        { $select: select(VAT_CODE), $filter: a.include_blocked ? undefined : `IsBlocked eq false` },
        1000,
        a.division,
      );
      const rows = items.map((r) => pick(r, VAT_CODE)).sort((x, y) => String(x.code ?? "").localeCompare(String(y.code ?? "")));
      return { count: rows.length, truncated, vat_codes: rows };
    },
  );

  tool(
    "exact_online_list_journals",
    false,
    "The journals (sales, purchase, bank, cash, general) with code, type and bank account.",
    "Returns the journals of the division: code, description, type (cash, bank, payment service, sales, return invoice, purchase, received return invoice, general journal), currency, linked G/L account and, for bank journals, IBAN and bank name. Use the codes to filter transaction lines and bank entries, and as the journal of a new sales invoice.",
    { division },
    async (a) => {
      const { items, truncated } = await client.list("financial/Journals", { $select: select(JOURNAL) }, 1000, a.division);
      const rows = items
        .map((r): Json => {
          const j = pick(r, JOURNAL);
          return clean({ ...j, type: JOURNAL_TYPES[j.type_code as number] });
        })
        .sort((x, y) => String(x.code ?? "").localeCompare(String(y.code ?? "")));
      return { count: rows.length, truncated, journals: rows };
    },
  );

  tool(
    "exact_online_list_financial_periods",
    false,
    "The financial periods with start and end date, so you know how the fiscal year is cut.",
    "Returns the financial periods of the division with year, period number, start date and end date. A financial year can differ from the calendar year. Use it to translate 'last quarter' or 'this fiscal year' into the year and period numbers that other tools filter on.",
    { year: z.number().int().min(1990).max(2100).optional().describe("Only this financial year"), division },
    async (a) => {
      const { items, truncated } = await client.list(
        "financial/FinancialPeriods",
        { $select: select(PERIOD), $filter: a.year !== undefined ? `FinYear eq ${a.year}` : undefined },
        2000,
        a.division,
      );
      const rows = items.map((r) => pick(r, PERIOD)).sort((x, y) => num(x.year) - num(y.year) || num(x.period) - num(y.period));
      return { count: rows.length, truncated, periods: rows };
    },
  );

  // ===================== WRITE TOOLS (only with EXACT_ONLINE_ALLOW_WRITE=1) =====================

  tool(
    "exact_online_create_account",
    true,
    "Create a relation (customer and/or supplier).",
    "creates a new relation (account) in the division with a name and optional VAT number, enterprise number, email, phone, address and language, as a customer, a supplier or both. Search by VAT number first to avoid duplicates. Returns the new id and code.",
    {
      name: z.string().min(1),
      is_customer: z.boolean().optional().describe("Sets customer status C (default true)"),
      is_supplier: z.boolean().optional().describe("Default false"),
      vat_number: z.string().optional().describe("e.g. BE0123456789"),
      chamber_of_commerce: z.string().optional().describe("Enterprise (KBO/BCE) number"),
      email: z.string().optional(),
      phone: z.string().optional(),
      address_line1: z.string().optional(),
      postcode: z.string().optional(),
      city: z.string().optional(),
      country: z.string().length(2).optional().describe("Two-letter country code, e.g. BE"),
      language: z.string().min(2).max(5).optional().describe("Language code, e.g. NL or FR"),
      division,
    },
    async (a) => {
      const created = await client.create(
        "crm/Accounts",
        clean({
          Name: a.name,
          Status: a.is_customer === false ? undefined : "C",
          IsSupplier: a.is_supplier ? true : undefined,
          VATNumber: a.vat_number ? normaliseVat(a.vat_number) : undefined,
          ChamberOfCommerce: a.chamber_of_commerce,
          Email: a.email,
          Phone: a.phone,
          AddressLine1: a.address_line1,
          Postcode: a.postcode,
          City: a.city,
          Country: a.country?.toUpperCase(),
          Language: a.language?.toUpperCase(),
        }),
        a.division,
      );
      return { created: "account", id: created.ID, code: trim(created.Code), name: created.Name };
    },
  );

  tool(
    "exact_online_create_sales_invoice",
    true,
    "Create an open sales invoice with item lines for a customer (not printed, sent or booked).",
    "creates a new sales invoice in the invoicing module for a customer, in a sales journal, with one or more item lines. The invoice is created with status open (20): it is not printed, not sent to the customer and not booked in the ledger; that happens when someone processes it in Exact. Returns the invoice id and number. Find the customer with exact_online_search_accounts, items with exact_online_search_items and the journal with exact_online_list_journals.",
    {
      customer_id: guid.describe("Account id of the customer who orders (OrderedBy)"),
      journal_code: z.string().min(1).describe("Code of a sales journal"),
      description: z.string().optional(),
      your_ref: z.string().optional().describe("The customer's reference"),
      lines: z
        .array(
          z.object({
            item_id: guid.describe("Item id from exact_online_search_items"),
            quantity: z.number().optional().describe("Default 1"),
            unit_price: z.number().optional().describe("Price per unit excluding VAT; default is the item's price in Exact"),
            description: z.string().optional(),
            vat_code: z.string().optional().describe("Default is the VAT code Exact derives from the item and customer"),
          }),
        )
        .min(1),
      division,
    },
    async (a) => {
      const created = await client.create(
        "salesinvoice/SalesInvoices",
        clean({
          OrderedBy: a.customer_id,
          Journal: a.journal_code,
          Description: a.description,
          YourRef: a.your_ref,
          SalesInvoiceLines: a.lines.map((l) =>
            clean({ Item: l.item_id, Quantity: l.quantity ?? 1, UnitPrice: l.unit_price, Description: l.description, VATCode: l.vat_code }),
          ),
        }),
        a.division,
      );
      return {
        created: "sales_invoice",
        id: created.InvoiceID,
        invoice_number: created.InvoiceNumber,
        status_code: created.Status,
        amount_incl_vat: created.AmountFC,
      };
    },
  );

  return registered;
}

/** Slim open items, add days overdue, sort by due date and summarise. */
function openItems(items: Json[], today: string, truncated: boolean, minDaysOverdue?: number, limit = 100) {
  const all = items.map((r) => {
    const row = pick(r, OPEN_ITEM);
    const overdue = typeof row.due_date === "string" ? daysBetween(row.due_date, today) : 0;
    return { ...row, days_overdue: overdue > 0 ? overdue : 0 };
  });
  const rows = all
    .filter((r) => minDaysOverdue === undefined || r.days_overdue >= minDaysOverdue)
    .sort((x, y) => String((x as Json).due_date ?? "").localeCompare(String((y as Json).due_date ?? "")));
  const buckets: Record<string, number> = { not_due: 0, "1_30": 0, "31_60": 0, "61_90": 0, over_90: 0 };
  const totals: Record<string, number> = {};
  let overdueTotal = 0;
  for (const r of rows as Json[]) {
    const amount = num(r.amount);
    buckets[ageBucket(r.days_overdue)] = r2(buckets[ageBucket(r.days_overdue)] + amount);
    const cur = r.currency || "EUR";
    totals[cur] = r2((totals[cur] ?? 0) + amount);
    if (r.days_overdue > 0) overdueTotal = r2(overdueTotal + amount);
  }
  return {
    as_of: today,
    items_read: items.length,
    truncated,
    count: rows.length,
    total_per_currency: totals,
    overdue_amount: overdueTotal,
    amount_per_age_bucket: buckets,
    items: rows.slice(0, limit),
    items_omitted: Math.max(0, rows.length - limit),
  };
}

/** Static list of every tool (read and write), for docs and mcp.json. */
export function allToolSpecs(client: ExactOnlineClient): ToolSpec[] {
  const fake = { registerTool: () => undefined } as unknown as McpServer;
  registerTools(fake, client, { allowWrite: true });
  return [...TOOL_SPECS];
}

export const SERVER_NAME = "belgian-mcp-exact-online";
export const SERVER_VERSION = "0.1.0";

/** One MCP server instance with all tools registered (write tools only when allowWrite). */
export function createServer(client: ExactOnlineClient, opts: ToolOptions): McpServer {
  const server = new McpServer(
    { name: SERVER_NAME, version: SERVER_VERSION },
    {
      instructions:
        "Exact Online (accounting and ERP, Belgian environment). Data lives per division (company): call exact_online_get_current_user " +
        "or exact_online_list_divisions first and pass `division` when the user means another company. Ids are GUIDs; find them with " +
        "exact_online_search_accounts and exact_online_search_items. Exact allows 60 calls per minute and 5,000 per day per division, so prefer the summary tools " +
        "(outstanding overview, aging, profit and loss overview, trial balance) over reading long lists. " +
        (opts.allowWrite ? "Write tools are enabled: confirm with the user before creating anything." : "Read-only mode."),
    },
  );
  registerTools(server, client, opts);
  return server;
}
