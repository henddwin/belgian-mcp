// Tool definitions. Every endpoint used here comes from the OpenAPI specifications published in the Banqup
// API Explorer (https://docs.btx.banqup.com/docs/api-explorer-LD/start): documents_core,
// documents_payment, network_core, network_documents, payments_reconciliation, product_catalog,
// workspace_space and workspace_partner.
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { BanqupError, type BanqupClient, type Query } from "./client.js";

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

// Document status codes, from the purchase and sales invoice flow guides:
// https://docs.btx.banqup.com/docs/api-guides/e-invoicing/purchase-invoice-flow and .../sales-invoice-flow
export const DOCUMENT_STATUSES = [
  "DRAFT",
  "AWAITING_VALIDATION",
  "VALIDATING",
  "VALIDATED",
  "INVALID",
  "FULLY_APPROVED",
  "REFUSED",
  "DISPUTED",
  "CANCELED",
] as const;
export const PAY_STATUSES = ["UNPAID", "PLANNED_PAID", "PARTIALLY_PAID", "FULLY_PAID", "IN_TRANSIT", "WONT_BE_PAID"] as const;
export const DELIVERY_STATUSES = ["READY_TO_SEND", "SENDING", "SENT", "RECEIVED", "DELIVERY_FAILED", "DELIVERY_REJECTED"] as const;
/** Payment statuses that mean money is still expected. */
const OPEN_PAY = ["UNPAID", "PARTIALLY_PAID", "PLANNED_PAID", "IN_TRANSIT"];
/** Document statuses that are not real invoices (yet, or any more). */
const NOT_BOOKED = new Set(["DRAFT", "CANCELED", "INVALID"]);
const FOLDERS = ["PURCHASES", "SALES", "DRAFTS", "INBOX", "STATEMENTS", "FILES"] as const;
const DOCUMENT_INCLUDES = [
  "lines",
  "tasks",
  "connections",
  "timestamps",
  "rawData",
  "rawLines",
  "processingData",
  "validationData",
  "customCategories",
  "balanceOffsets",
] as const;
const CREDIT_CATEGORIES = new Set(["CREDIT_NOTE", "SELF_BILLED_CREDIT_NOTE"]);
const REFUSE_REASONS = [
  "INCORRECT_VAT_RATE",
  "NON_COMPLIANT",
  "INCORRECT_RECIPIENT",
  "UNKNOWN_TRANSACTION",
  "UNKNOWN_ISSUER",
  "CONTRACT_TERMINATED",
  "DUPLICATE_INVOICE",
  "INVALID_ORDER_NUMBER",
  "MISSING_REFERENCE",
  "INCORRECT_TOTAL_AMOUNT",
  "CALCULATION_ERROR",
  "DUPLICATE_DOCUMENT",
  "INVALID_ROUTING_ADDRESS",
] as const;
const DISPUTE_REASONS = [
  "OTHER",
  "BANK_DETAILS_MISMATCH",
  "INCORRECT_VAT_RATE",
  "MISSING_CONTRACT_REFERENCE",
  "MISSING_LEGAL_NOTICES",
  "WRONG_LEGAL_ENTITY",
  "TRANSACTION_INCOMPLETE",
  "UNKNOWN_ISSUER",
  "CONTRACT_TERMINATED",
  "DUPLICATE_INVOICING",
  "PURCHASE_ORDER_ERROR",
  "RECIPIENT_ESTABLISHMENT_ERROR",
  "ROUTING_CODE_ERROR",
  "SPECIFIC_REFERENCE_ERROR",
  "UNIT_PRICE_MISMATCH",
  "INCORRECT_DISCOUNT",
  "QUANTITY_MISMATCH",
  "WRONG_ITEM_BILLED",
  "PAYMENT_TERMS_ERROR",
  "DEFECTIVE_ITEM",
  "INCOMPLETE_DELIVERY",
  "MISSING_ATTACHMENTS",
  "INCORRECT_TOTAL_AMOUNT",
  "CALCULATION_ERROR",
  "DUPLICATE_DOCUMENT",
  "INVALID_ROUTING_ADDRESS",
] as const;
const PAYMENT_METHODS = [
  "BANK_TRANSFER",
  "CREDIT_CARD",
  "DEBIT_CARD",
  "DIRECT_DEBIT",
  "CHEQUE",
  "DRAFT",
  "CASH",
  "STANDING_AGREEMENT",
  "PARTNER_CLEARING",
  "OTHER",
] as const;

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

function clean<T extends Json>(o: T): T {
  for (const k of Object.keys(o)) {
    const v = o[k];
    if (v === undefined || v === null || v === "" || (Array.isArray(v) && v.length === 0)) delete o[k];
    else if (typeof v === "object" && !Array.isArray(v) && Object.keys(v).length === 0) delete o[k];
  }
  return o;
}

/** Banqup sends amounts as strings ("1100", "18.02"). */
function num(v: unknown): number | undefined {
  if (v === undefined || v === null || v === "") return undefined;
  const n = typeof v === "number" ? v : Number(v);
  return Number.isFinite(n) ? n : undefined;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

function add(acc: Record<string, number>, key: string, amount: number | undefined) {
  if (amount === undefined) return;
  acc[key] = round2((acc[key] ?? 0) + amount);
}

/** `(document=A OR document=B) AND (pay=X)`, the status DSL of the documents list (`status[ql]`). */
export function statusQl(groups: Record<string, readonly string[] | undefined>): string | undefined {
  const parts = Object.entries(groups)
    .filter(([, v]) => v && v.length)
    .map(([k, v]) => `(${v!.map((s) => `${k}=${s}`).join(" OR ")})`);
  return parts.length ? parts.join(" AND ") : undefined;
}

/** Belgian enterprise number: 10 digits. Accepts "BE 0400.282.475", "0400282475", "400282475". */
export function belgianEnterpriseNumber(input: string): string | undefined {
  const digits = input.replace(/^\s*BE/i, "").replace(/[^0-9]/g, "");
  const ten = digits.length === 9 ? `0${digits}` : digits;
  if (!/^[01]\d{9}$/.test(ten)) return undefined;
  const check = 97 - (Number(ten.slice(0, 8)) % 97);
  return check === Number(ten.slice(8)) ? ten : undefined;
}

// ---------- slim mappers (keep answers small; full records via the get_* tools) ----------

function slimParty(p?: Json) {
  if (!p) return undefined;
  const ids = p.globalIdentifiers ?? {};
  return clean({
    name: p.legalName ?? p.tradeName,
    vat: ids["be:vat"] ?? Object.entries(ids).find(([k]) => k.endsWith(":vat"))?.[1],
    enterprise_number: ids["be:en"],
    peppol_id: ids["global:participantId"],
    country: p.address?.country,
  });
}

function slimDocument(d: Json, today?: string) {
  const m: Json = d.metadata ?? {};
  const t: Json = m.documentTotals ?? {};
  const pay = d.status?.pay;
  const open = pay === undefined || OPEN_PAY.includes(pay);
  const overdue = today && m.dueDate && open && !NOT_BOOKED.has(d.status?.document) ? daysBetween(m.dueDate, today) : undefined;
  const reference = (m.paymentMeans ?? []).map((p: Json) => p?.paymentReference?.value).find(Boolean);
  return clean({
    id: d.id,
    folder: d.folder,
    category: d.category,
    number: m.documentNumber,
    issue_date: m.issueDate,
    due_date: m.dueDate,
    days_overdue: overdue !== undefined && overdue > 0 ? overdue : undefined,
    status: clean({ document: d.status?.document, pay, delivery: d.status?.delivery }),
    supplier: slimParty(m.supplier),
    customer: slimParty(m.customer),
    currency: m.currencyCode,
    net_amount: num(t.netAmount),
    vat_amount: num(t.vatAmount),
    gross_amount: num(t.grossAmount),
    payable_amount: num(t.payableAmount),
    payment_reference: reference,
    purchase_order_reference: m.purchaseOrderReference,
    description: d.description,
    source: d.source,
    tags: d.tags,
    connections: (d.connections ?? []).map((c: Json) => clean({ id: c.id, name: c.displayName, relation: c.relationType })),
    created_at: d.timestamps?.createdAt,
    updated_at: d.timestamps?.updatedAt,
  });
}

function slimLine(l: Json) {
  const x: Json = l.data ?? {};
  return clean({
    sequence: l.sequence,
    name: x.productIdentifiers?.itemName,
    description: x.productIdentifiers?.itemDescription,
    item_id: x.productIdentifiers?.itemId,
    quantity: num(x.quantity),
    unit: x.unit,
    unit_net_price: num(x.pricing?.itemNetPrice),
    net_amount: num(x.netAmount),
    vat_percentage: num(x.vatDetails?.vatPercentage),
    vat_category: x.vatDetails?.vatCategory,
    vat_amount: num(x.vatDetails?.vatAmount),
    currency: x.currency,
  });
}

function slimPartner(c: Json) {
  const ids: Json = c.globalIdentifiers ?? {};
  const a: Json = c.addresses?.main ?? {};
  return clean({
    id: c.id,
    type: c.type,
    name: c.legalName ?? c.tradeName ?? [c.firstName, c.lastName].filter(Boolean).join(" "),
    trade_name: c.tradeName && c.tradeName !== c.legalName ? c.tradeName : undefined,
    alias: c.alias,
    account_id: c.assignedAccountId,
    relation_types: c.relationTypes,
    vat: ids["be:vat"] ?? Object.entries(ids).find(([k]) => k.endsWith(":vat"))?.[1],
    enterprise_number: ids["be:en"],
    peppol_id: ids["global:participantId"],
    emails: ids["global:email"],
    phones: ids["global:phoneNumber"],
    city: a.townName ?? a.city,
    postcode: a.postCode ?? a.postalCode,
    country: a.country && String(a.country).length === 2 ? a.country : (a.countryCode ?? a.country),
    connection_status: c.connectionStatus,
    active: c.active,
    tags: c.tags,
    delivery_channels: (c.connectors ?? []).map((k: Json) => clean({ name: k.name, active: k.active })),
  });
}

function slimPaymentAccount(p: Json) {
  return clean({
    id: p.id,
    identifier: p.identifier,
    scheme: p.scheme,
    bic: p.bank?.identifier,
    currency: p.currency,
    country: p.country,
  });
}

// ---------- shared schemas ----------

const uuid = z.string().min(1).describe("Banqup UUID");
const spaceId = z
  .string()
  .optional()
  .describe("Space id (UUID) from banqup_list_spaces. Optional when BANQUP_SPACE_ID is set or the app can see exactly one space.");
const limit = (def: number, max: number) =>
  z.number().int().min(1).max(max).optional().describe(`Max results to return (default ${def}, max ${max})`);
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD");

const documentFilters = {
  space_id: spaceId,
  date_from: date.optional().describe("Issue date on or after, YYYY-MM-DD"),
  date_to: date.optional().describe("Issue date on or before, YYYY-MM-DD"),
  due_before: date.optional().describe("Due date on or before, YYYY-MM-DD"),
  partner_name: z.string().optional().describe("Customer or supplier name contains (case-insensitive)"),
  partner_id: z.string().optional().describe("Business partner (connection) id from banqup_search_business_partners"),
  number: z.string().optional().describe("Document number contains (case-insensitive)"),
  document_status: z.array(z.enum(DOCUMENT_STATUSES)).optional().describe("Any of these document statuses"),
  payment_status: z.array(z.enum(PAY_STATUSES)).optional().describe("Any of these payment statuses"),
  min_amount: z.number().optional().describe("Gross amount (VAT included) at least"),
  max_amount: z.number().optional().describe("Gross amount (VAT included) at most"),
  include_credit_notes: z.boolean().optional().describe("Also return credit notes (default true)"),
  limit: limit(50, 500),
};

// ---------- registration ----------

export const TOOL_SPECS: ToolSpec[] = [];

export function registerTools(server: McpServer, client: BanqupClient, opts: ToolOptions): string[] {
  const today = opts.today ?? brusselsToday;
  const registered: string[] = [];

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
          return ok(await handler(args));
        } catch (e) {
          return fail(e);
        }
      }) as any,
    );
    registered.push(name);
  }

  // ----- spaces -----

  const spaces = () =>
    client.cached("spaces", LOOKUP_TTL, async () => (await client.list<Json>("/workspace/space/v2/spaces", "spaces", {}, 200)).items);

  /** The space to work in: the argument, else BANQUP_SPACE_ID, else the only space the app can see. */
  async function space(arg?: string): Promise<string> {
    const chosen = arg || client.defaultSpaceId;
    if (chosen) return encodeURIComponent(chosen);
    const all = await spaces();
    if (all.length === 1) return encodeURIComponent(all[0].id);
    if (all.length === 0) {
      throw new BanqupError(
        "This app cannot see any Banqup space. A space administrator has to add the app id under Settings > External applications in Banqup.",
      );
    }
    throw new BanqupError(
      `This app can see ${all.length} spaces. Pass space_id (or set BANQUP_SPACE_ID). Spaces: ` +
        all.map((s) => `${s.name} [${s.type}] = ${s.id}`).join("; "),
    );
  }

  const id = (v: string) => encodeURIComponent(v);

  // ----- documents -----

  function documentQuery(folder: "SALES" | "PURCHASES", a: Json, extra: Query = {}): Query {
    const categories = a.include_credit_notes === false ? "INVOICE,SELF_BILLED_INVOICE" : "INVOICE,CREDIT_NOTE,SELF_BILLED_INVOICE,SELF_BILLED_CREDIT_NOTE";
    return {
      folder,
      category: categories,
      "issueDate[gte]": a.date_from,
      "issueDate[lte]": a.date_to,
      "dueDate[lte]": a.due_before,
      "connectionName[icont]": a.partner_name,
      [folder === "SALES" ? "connections[customer].id[in]" : "connections[supplier].id[in]"]: a.partner_id,
      "documentNumber[icont]": a.number,
      "status[ql]": statusQl({ document: a.document_status, pay: a.payment_status }),
      "grossAmount[gte]": a.min_amount,
      "grossAmount[lte]": a.max_amount,
      include: ["connections", "timestamps"],
      sortBy: "issueDate.desc",
      ...extra,
    };
  }

  async function listDocuments(folder: "SALES" | "PURCHASES", a: Json, extra: Query = {}) {
    const s = await space(a.space_id);
    const res = await client.list<Json>(`/documents/core/transaction/v2/spaces/${s}/documents`, "documents", documentQuery(folder, a, extra), a.limit ?? 50);
    const t = today();
    return { total: res.total, truncated: res.truncated, documents: res.items.map((d) => slimDocument(d, t)) };
  }

  async function openItems(folder: "SALES" | "PURCHASES", a: Json) {
    const s = await space(a.space_id);
    const res = await client.list<Json>(
      `/documents/core/transaction/v2/spaces/${s}/documents`,
      "documents",
      documentQuery(folder, { ...a, payment_status: OPEN_PAY }, { sortBy: "dueDate.asc" }),
      a.limit ?? 200,
    );
    const t = today();
    const rows = res.items.filter((d) => !NOT_BOOKED.has(d.status?.document)).map((d) => slimDocument(d, t));
    const totals: Record<string, number> = {};
    const overdue: Record<string, number> = {};
    const ageing: Record<string, Record<string, number>> = {};
    for (const r of rows) {
      const sign = CREDIT_CATEGORIES.has(r.category) ? -1 : 1;
      const amount = r.payable_amount ?? r.gross_amount;
      if (amount === undefined) continue;
      const cur = r.currency ?? "EUR";
      add(totals, cur, sign * amount);
      const days = r.days_overdue ?? 0;
      if (days > 0) add(overdue, cur, sign * amount);
      const bucket = days <= 0 ? "not_due" : days <= 30 ? "1_30" : days <= 60 ? "31_60" : days <= 90 ? "61_90" : "90_plus";
      add((ageing[cur] ??= {}), bucket, sign * amount);
    }
    return {
      as_of: t,
      count: rows.length,
      truncated: res.truncated,
      total_payable: totals,
      total_overdue: overdue,
      ageing,
      note:
        "Amounts are the payable amount on the document (credit notes count negative). For PARTIALLY_PAID documents the part already paid is not subtracted: " +
        "see banqup_list_document_payments.",
      documents: rows,
    };
  }

  // ===================== READ TOOLS =====================

  tool(
    "banqup_list_spaces",
    false,
    "Spaces (companies or partner workspaces) this app can access. Use to check the connection and find space ids.",
    "Returns the Banqup spaces this app was granted access to: id, name, type (BUSINESS or PARTNER), status, region and entity id. Use it first to check the connection and to pick a space_id when there is more than one.",
    {},
    async () => {
      const all = await spaces();
      return {
        count: all.length,
        default_space_id: client.defaultSpaceId,
        spaces: all.map((s) => clean({ id: s.id, name: s.name, type: s.type, status: s.status, region: s.region, entity_id: s.entityId, access: s.accessType })),
      };
    },
  );

  tool(
    "banqup_get_space",
    false,
    "One space with its company (entity) details, identifiers, address and VAT registration.",
    "Returns one space with the company behind it: legal name, country, identifiers (enterprise and VAT number), address, locale, and the tax registration of the space when Banqup has one. Use it to answer who the account belongs to.",
    { space_id: spaceId },
    async (a) => {
      const s = await space(a.space_id);
      const [detail, tax] = await Promise.all([
        client.get<Json>(`/workspace/space/v2/spaces/${s}`, { include: ["timestamps"] }),
        // 204 (no body) when the space has no tax information
        client.get<Json | undefined>(`/workspace/space/v2/spaces/${s}/taxInfo`),
      ]);
      return clean({
        id: detail.id,
        name: detail.name,
        type: detail.type,
        status: detail.status,
        region: detail.region,
        is_default: detail.isDefault,
        identifiers: detail.globalIdentifiers,
        address: detail.addresses?.main,
        entity: detail.entity
          ? clean({
              id: detail.entity.id,
              name: detail.entity.name,
              country: detail.entity.countryCode,
              verified: detail.entity.verified,
              locale: detail.entity.locale,
              identifiers: detail.entity.globalIdentifiers,
              address: detail.entity.addresses?.main,
              settings: detail.entity.settings,
            })
          : undefined,
        tax: tax
          ? clean({ small_enterprise: tax.smallEnterprise, registration: tax.taxRegistration, corporate_id: tax.corporateId })
          : undefined,
        created_at: detail.timestamps?.createdAt,
      });
    },
  );

  tool(
    "banqup_list_sales_invoices",
    false,
    "Sales invoices and credit notes by date, customer, number, document status, payment status or amount.",
    "Returns sales invoices and credit notes, newest first: number, dates, customer, amounts, document status, payment status and delivery status (SENT, RECEIVED, DELIVERY_FAILED, ...). Use it for questions about what was invoiced, to whom, and whether an invoice was delivered over Peppol or email.",
    documentFilters,
    async (a) => listDocuments("SALES", a),
  );

  tool(
    "banqup_list_purchase_invoices",
    false,
    "Purchase invoices and credit notes by date, supplier, number, document status, payment status or amount.",
    "Returns purchase invoices and credit notes received in Banqup (over Peppol, by email or uploaded), newest first: number, dates, supplier, amounts, document status and payment status. Use document_status AWAITING_VALIDATION or VALIDATED to find invoices that still need review or approval.",
    documentFilters,
    async (a) => listDocuments("PURCHASES", a),
  );

  const openFilters = {
    space_id: spaceId,
    partner_name: documentFilters.partner_name,
    partner_id: documentFilters.partner_id,
    due_before: documentFilters.due_before,
    limit: limit(200, 1000),
  };

  tool(
    "banqup_list_open_receivables",
    false,
    "Unpaid sales invoices, oldest due first, with days overdue, totals and ageing buckets.",
    "Returns sales invoices that are not fully paid (UNPAID, PARTIALLY_PAID, PLANNED_PAID, IN_TRANSIT), oldest due date first, with days overdue, the total still to receive, the total overdue and ageing buckets (not due, 1-30, 31-60, 61-90, 90+ days). Drafts, cancelled and invalid documents are left out. Use it for 'who still owes us money'.",
    openFilters,
    async (a) => openItems("SALES", a),
  );

  tool(
    "banqup_list_open_payables",
    false,
    "Unpaid purchase invoices, oldest due first, with days overdue, totals and ageing buckets.",
    "Returns purchase invoices that are not fully paid, oldest due date first, with days overdue, the total still to pay, the total overdue and ageing buckets. The document status tells whether an invoice is still in review (AWAITING_VALIDATION, VALIDATED, DISPUTED) or approved for payment (FULLY_APPROVED). Use it for 'what do we still have to pay'.",
    openFilters,
    async (a) => openItems("PURCHASES", a),
  );

  tool(
    "banqup_search_documents",
    false,
    "Any document type in any folder (quotes, orders, delivery notes, receipts, statements, files), with free filters.",
    "Searches documents of any category in any folder (PURCHASES, SALES, DRAFTS, INBOX, STATEMENTS, FILES). Use it for quotes, purchase orders, delivery notes, receipts, statements and drafts, or when you need Banqup's query language (ql), for example metadata.documentNumber[icont]=\"2026\" AND category=\"QUOTE\". For invoices prefer banqup_list_sales_invoices and banqup_list_purchase_invoices.",
    {
      space_id: spaceId,
      folder: z.array(z.enum(FOLDERS)).optional().describe("One or more folders"),
      category: z
        .array(z.string())
        .optional()
        .describe(
          "Document categories, e.g. INVOICE, CREDIT_NOTE, QUOTE, PURCHASE_ORDER, ORDER_CONFIRMATION, DELIVERY_NOTE, GOODS_RECEIVED_NOTE, INVOICE_REMINDER, RECEIPT, STATEMENT, FILE, OTHER",
        ),
      date_from: date.optional().describe("Issue date on or after"),
      date_to: date.optional().describe("Issue date on or before"),
      partner_name: z.string().optional().describe("Customer or supplier name contains"),
      number: z.string().optional().describe("Document number contains"),
      tags: z.array(z.string()).optional().describe("Documents carrying any of these tags"),
      ql: z.string().optional().describe("Banqup query language expression over document fields (case-sensitive operators such as [eq], [icont], [gte], [in])"),
      updated_since: z.string().optional().describe("Only documents updated at or after this ISO date-time, e.g. 2026-12-01T00:00:00Z"),
      sort_by: z
        .enum(["issueDate.desc", "issueDate.asc", "dueDate.asc", "dueDate.desc", "createdAt.desc", "updatedAt.desc", "grossAmount.desc", "documentNumber.asc"])
        .optional(),
      limit: limit(50, 500),
    },
    async (a) => {
      const s = await space(a.space_id);
      const res = await client.list<Json>(
        `/documents/core/transaction/v2/spaces/${s}/documents`,
        "documents",
        {
          folder: a.folder,
          category: a.category,
          "issueDate[gte]": a.date_from,
          "issueDate[lte]": a.date_to,
          "connectionName[icont]": a.partner_name,
          "documentNumber[icont]": a.number,
          "tags[in]": a.tags,
          "updatedAt[gte]": a.updated_since,
          ql: a.ql,
          include: ["connections", "timestamps"],
          sortBy: a.sort_by ?? "createdAt.desc",
        },
        a.limit ?? 50,
      );
      const t = today();
      return { total: res.total, truncated: res.truncated, documents: res.items.map((d) => slimDocument(d, t)) };
    },
  );

  tool(
    "banqup_get_document",
    false,
    "One document with parties, totals, VAT per rate, payment details, lines, statuses and matched payments.",
    "Returns one document in full: supplier and customer with identifiers, dates, totals, VAT breakdown per rate, payment means (IBAN, structured reference), line items, the three statuses (document, pay, delivery), linked business partners and the payments matched to it. Set include_validation to see why a document failed validation.",
    {
      document_id: uuid,
      space_id: spaceId,
      include_validation: z.boolean().optional().describe("Also return validation results (default false)"),
    },
    async (a) => {
      const s = await space(a.space_id);
      const include = ["lines", "connections", "timestamps", "balanceOffsets", ...(a.include_validation ? ["validationData"] : [])];
      const d = await client.get<Json>(`/documents/core/transaction/v2/spaces/${s}/documents/${id(a.document_id)}`, { include });
      const m: Json = d.metadata ?? {};
      return clean({
        ...slimDocument(d, today()),
        invoice_type_code: m.invoiceType,
        buyer_reference: m.buyerReference,
        contract_reference: m.contractReference,
        payment_terms: m.paymentTerms,
        supplier_detail: m.supplier,
        customer_detail: m.customer,
        totals: m.documentTotals,
        vat_details: m.vatDetails,
        payment_means: m.paymentMeans,
        referenced_invoices: m.invoiceReferences,
        notes: m.notes,
        lines: (d.lines ?? []).map(slimLine),
        matched_payments: (d.balanceOffsets ?? []).map(slimOffset),
        read_only: d.readOnly,
        external_key: d.externalKey,
        retention_until: d.retentionTime,
        validation: a.include_validation ? d.validationData : undefined,
      });
    },
  );

  tool(
    "banqup_list_document_files",
    false,
    "The files behind a document: representations (PDF, UBL XML) and attachments, with ids for download.",
    "Returns the files of one document: its representations (the PDF and the structured XML such as Peppol UBL; `main` marks the leading one, `original` the file as received) and its attachments, each with id, file name, content type and size. Use the ids with banqup_download_document_file.",
    { document_id: uuid, space_id: spaceId },
    async (a) => {
      const s = await space(a.space_id);
      const base = `/documents/core/transaction/v1/spaces/${s}/documents/${id(a.document_id)}`;
      const [reps, atts] = await Promise.all([
        client.list<Json>(`${base}/representations`, "document_representations", {}, 100),
        client.list<Json>(`${base}/attachments`, "documentAttachments", {}, 100),
      ]);
      return {
        representations: reps.items.map((r) =>
          clean({ id: r.id, type: r.type, filename: r.filename, content_type: r.contentType, size: r.size, main: r.main, original: r.original, created_at: r.createdAt }),
        ),
        attachments: atts.items.map((r) =>
          clean({ id: r.id, filename: r.filename, description: r.description, content_type: r.contentType, size: r.fileSize, status: r.status, created_at: r.createdAt }),
        ),
      };
    },
  );

  tool(
    "banqup_download_document_file",
    false,
    "Content of one representation or attachment: XML as text, PDF and other binaries as base64.",
    "Downloads one file of a document (ids from banqup_list_document_files). XML, JSON and text come back as text (for example the Peppol UBL invoice); PDFs and images come back base64-encoded. Files larger than max_bytes are refused with their size, so nothing is cut off silently.",
    {
      document_id: uuid,
      file_id: uuid.describe("Representation id or attachment id"),
      kind: z.enum(["representation", "attachment"]).optional().describe("Default representation"),
      space_id: spaceId,
      max_bytes: z.number().int().min(1).max(5_000_000).optional().describe("Refuse larger files (default 1,000,000)"),
    },
    async (a) => {
      const s = await space(a.space_id);
      const part = a.kind === "attachment" ? "attachments" : "representations";
      const file = await client.getBinary(`/documents/core/transaction/v1/spaces/${s}/documents/${id(a.document_id)}/${part}/${id(a.file_id)}/content`);
      const max = a.max_bytes ?? 1_000_000;
      if (file.bytes.length > max) {
        throw new BanqupError(`The file is ${file.bytes.length} bytes, larger than max_bytes (${max}). Raise max_bytes (up to 5,000,000) to download it.`);
      }
      const head = file.bytes.subarray(0, 64).toString("utf8").trimStart();
      const textual = /xml|json|text\//i.test(file.contentType) || head.startsWith("<?xml") || head.startsWith("<");
      return textual
        ? { content_type: file.contentType, bytes: file.bytes.length, encoding: "utf8", text: file.bytes.toString("utf8") }
        : { content_type: file.contentType, bytes: file.bytes.length, encoding: "base64", base64: file.bytes.toString("base64") };
    },
  );

  function slimOffset(o: Json) {
    return clean({
      id: o.id,
      amount: num(o.amount?.value),
      currency: o.amount?.currency,
      type: o.offsetType,
      match_status: o.aggregationStatus,
      payment_id: o.payment?.id,
      payment_reference: o.payment?.reference,
      payment_status: o.payment?.status,
      created_at: o.createdAt,
    });
  }

  tool(
    "banqup_list_document_payments",
    false,
    "Payments matched to one document (balance offsets): amount, match status, payment reference.",
    "Returns the payments Banqup has matched to one document (its balance offsets): amount, full or partial, how the match was made (PROPOSED, AUTO_CONFIRMED, USER_CONFIRMED, REJECTED) and the payment reference. Use it to see how much of a partially paid invoice was received or paid.",
    { document_id: uuid, space_id: spaceId },
    async (a) => {
      const s = await space(a.space_id);
      const res = await client.get<Json>(`/documents/payment/pay/v1/spaces/${s}/documents/${id(a.document_id)}/balanceOffsets`);
      const offsets = (res?.balanceOffsets ?? []).map(slimOffset);
      const confirmed: Record<string, number> = {};
      for (const o of offsets) if (o.match_status === "AUTO_CONFIRMED" || o.match_status === "USER_CONFIRMED") add(confirmed, o.currency ?? "EUR", o.amount);
      return { count: offsets.length, confirmed_total: confirmed, payments: offsets };
    },
  );

  tool(
    "banqup_summarise_invoices",
    false,
    "Totals for a period: net, VAT and gross per month, per VAT rate and per customer or supplier.",
    "Adds up sales or purchase invoices with an issue date in a period: net, VAT and gross per currency, per month, per VAT rate and for the largest customers or suppliers. Credit notes count negative; drafts, cancelled and invalid documents are left out. Use it for turnover, purchases or VAT questions over a month, quarter or year. It reads up to max_documents documents and says so when there are more.",
    {
      direction: z.enum(["sales", "purchases"]),
      date_from: date.describe("Issue date on or after, YYYY-MM-DD"),
      date_to: date.describe("Issue date on or before, YYYY-MM-DD"),
      space_id: spaceId,
      max_documents: z.number().int().min(1).max(5000).optional().describe("Default 2000"),
    },
    async (a) => {
      const folder = a.direction === "sales" ? "SALES" : "PURCHASES";
      const s = await space(a.space_id);
      const res = await client.list<Json>(
        `/documents/core/transaction/v2/spaces/${s}/documents`,
        "documents",
        {
          folder,
          category: "INVOICE,CREDIT_NOTE,SELF_BILLED_INVOICE,SELF_BILLED_CREDIT_NOTE",
          "issueDate[gte]": a.date_from,
          "issueDate[lte]": a.date_to,
          sortBy: "issueDate.asc",
        },
        a.max_documents ?? 2000,
      );
      type Sum = { net: number; vat: number; gross: number; documents: number };
      const zero = (): Sum => ({ net: 0, vat: 0, gross: 0, documents: 0 });
      const bump = (x: Sum, net = 0, vat = 0, gross = 0, n = 1) => {
        x.net = round2(x.net + net);
        x.vat = round2(x.vat + vat);
        x.gross = round2(x.gross + gross);
        x.documents += n;
      };
      const totals: Record<string, Sum> = {};
      const perMonth: Record<string, Sum> = {};
      const perRate: Record<string, { net: number; vat: number }> = {};
      const perPartner: Record<string, Sum> = {};
      let counted = 0;
      let skipped = 0;
      for (const d of res.items) {
        if (NOT_BOOKED.has(d.status?.document)) {
          skipped++;
          continue;
        }
        counted++;
        const m: Json = d.metadata ?? {};
        const sign = CREDIT_CATEGORIES.has(d.category) ? -1 : 1;
        const cur = m.currencyCode ?? "EUR";
        const t: Json = m.documentTotals ?? {};
        const net = sign * (num(t.netAmount) ?? 0);
        const vat = sign * (num(t.vatAmount) ?? 0);
        const gross = sign * (num(t.grossAmount) ?? 0);
        bump((totals[cur] ??= zero()), net, vat, gross);
        bump((perMonth[`${String(m.issueDate ?? "").slice(0, 7) || "unknown"} ${cur}`] ??= zero()), net, vat, gross);
        const party = a.direction === "sales" ? m.customer : m.supplier;
        bump((perPartner[`${party?.legalName ?? party?.tradeName ?? "unknown"} (${cur})`] ??= zero()), net, vat, gross);
        for (const v of (m.vatDetails ?? []) as Json[]) {
          const key = `${v.vatPercentage ?? "?"}% ${v.vatCategory ?? ""} ${cur}`.replace(/\s+/g, " ").trim();
          const r = (perRate[key] ??= { net: 0, vat: 0 });
          r.net = round2(r.net + sign * (num(v.netAmount) ?? 0));
          r.vat = round2(r.vat + sign * (num(v.vatAmount) ?? 0));
        }
      }
      const top = Object.entries(perPartner)
        .sort((x, y) => Math.abs(y[1].gross) - Math.abs(x[1].gross))
        .slice(0, 15);
      return {
        direction: a.direction,
        period: { from: a.date_from, to: a.date_to },
        documents_counted: counted,
        documents_skipped_draft_cancelled_invalid: skipped,
        truncated: res.truncated,
        total_matching: res.total,
        totals,
        per_month: perMonth,
        per_vat_rate: perRate,
        [a.direction === "sales" ? "top_customers" : "top_suppliers"]: Object.fromEntries(top),
      };
    },
  );

  tool(
    "banqup_search_business_partners",
    false,
    "Customers and suppliers by name, VAT or enterprise number, country or relation type.",
    "Returns business partners (customers and suppliers; 'connections' in the API): id, name, VAT and enterprise number, Peppol participant id, emails, city, relation types and active delivery channels. `search` matches part of a name, alias, account id or identifier. Use it to find the partner id for other tools.",
    {
      space_id: spaceId,
      search: z.string().optional().describe("Part of a name, alias, account id or identifier (VAT, enterprise number)"),
      relation_type: z.enum(["CUSTOMER", "SUPPLIER", "ACCOUNTANT", "PARTNER", "GROUP"]).optional(),
      country: z.string().length(2).optional().describe("ISO country code of the address, e.g. BE"),
      tags: z.array(z.string()).optional().describe("Partners carrying any of these tags"),
      limit: limit(50, 500),
    },
    async (a) => {
      const s = await space(a.space_id);
      const res = await client.list<Json>(
        `/network/core/transaction/v3/spaces/${s}/connections`,
        "connections",
        {
          "search[cont]": a.search,
          relationTypes: a.relation_type,
          countryCode: a.country?.toUpperCase(),
          tags: a.tags,
          sortBy: "name.asc",
        },
        a.limit ?? 50,
      );
      return { total: res.total, truncated: res.truncated, partners: res.items.map(slimPartner) };
    },
  );

  tool(
    "banqup_get_business_partner",
    false,
    "One customer or supplier with identifiers, address, bank accounts and delivery channels (Peppol, email).",
    "Returns one business partner in full: identifiers, addresses, tags, metadata, bank accounts, and the delivery channels configured for it (Peppol with its participant id and supported document types, email). Use it to check how invoices will reach a customer or which IBAN is on file for a supplier.",
    { partner_id: uuid.describe("Business partner (connection) id"), space_id: spaceId },
    async (a) => {
      const s = await space(a.space_id);
      const c = await client.get<Json>(`/network/core/transaction/v3/spaces/${s}/connections/${id(a.partner_id)}`, { include: ["paymentAccounts"] });
      return clean({
        ...slimPartner(c),
        business_type: c.businessType,
        identifiers: c.globalIdentifiers,
        addresses: c.addresses,
        metadata: c.metadata,
        payment_accounts: (c.paymentAccounts ?? []).map(slimPaymentAccount),
        delivery_channels: (c.connectors ?? []).map((k: Json) =>
          clean({
            name: k.name,
            active: k.active,
            email: k.settings?.email,
            peppol_participant_id: k.settings?.matches?.participantId?.value ?? k.settings?.peppolID,
            document_types: (k.settings?.matches?.docTypes ?? []).length || undefined,
          }),
        ),
        created_at: c.createdAt,
      });
    },
  );

  tool(
    "banqup_lookup_peppol_participant",
    false,
    "Whether a company is registered on Peppol, by Belgian enterprise number or another identifier. Partner-level endpoint; access for business apps unverified.",
    "Checks an identifier against Peppol and returns, per identifier, the Peppol participant id (for Belgium 0208:<enterprise number>), whether it is already registered as a receiver, on which platform when known, and whether it can still be registered. Give a Belgian enterprise or VAT number, or raw identifiers such as {\"nl:kvk\": \"87654321\"}. Banqup documents this endpoint for partner-level use; an app without that permission gets a 403.",
    {
      enterprise_number: z.string().optional().describe("Belgian enterprise (KBO/BCE) or VAT number, any formatting, e.g. BE 0400.282.475"),
      identifiers: z
        .record(z.string(), z.union([z.string(), z.array(z.string())]))
        .optional()
        .describe("Raw Banqup global identifiers, e.g. {\"be:en\": \"0400282475\"} or {\"global:gln\": [\"7182913726182\"]}"),
    },
    async (a) => {
      const body: Json = { ...(a.identifiers ?? {}) };
      if (a.enterprise_number) {
        const en = belgianEnterpriseNumber(a.enterprise_number);
        if (!en) throw new BanqupError(`"${a.enterprise_number}" is not a valid Belgian enterprise number (10 digits, modulo 97 check).`);
        body["be:en"] = en;
      }
      if (!Object.keys(body).length) throw new BanqupError("Give enterprise_number or identifiers.");
      const res = await client.request<Json[]>("POST", "/network/documents/v1/spaces/connectors/peppol/lookup", { body, idempotent: true });
      return {
        looked_up: body,
        participants: (res ?? []).map((p) =>
          clean({
            identifier_key: p.globalidentifierKey,
            participant_id: p.participantId,
            scheme: p.schemaId,
            registered: p.registered,
            registrable: p.registrable,
            platform: p.platform,
            send_only: p.sendOnly,
          }),
        ),
      };
    },
  );

  tool(
    "banqup_list_products",
    false,
    "Products and services from the product catalogues: name, price, VAT rate, unit.",
    "Returns products and services from all product catalogues of the space: name, description, category (GOODS or SERVICE), price with its indicator (NET or GROSS), VAT percentage, unit code and whether it is active. Use it to look up prices or items before drafting an invoice.",
    {
      space_id: spaceId,
      search: z.string().optional().describe("Search term"),
      active: z.boolean().optional().describe("Only active (true) or only inactive (false) products"),
      limit: limit(100, 500),
    },
    async (a) => {
      const s = await space(a.space_id);
      const res = await client.list<Json>(`/product/catalog/v1/spaces/${s}/products`, "products", { search: a.search, active: a.active, sortBy: "name.asc" }, a.limit ?? 100);
      return {
        total: res.total,
        truncated: res.truncated,
        products: res.items.map((p) =>
          clean({
            id: p.id,
            catalog_id: p.catalogId,
            name: p.productDetails?.itemName,
            description: p.productDetails?.itemDescription,
            category: p.productDetails?.itemCategory,
            price: p.pricingDetails?.itemPrice,
            price_indicator: p.pricingDetails?.priceIndicator,
            vat_percentage: p.vatDetails?.vatPercentage,
            unit: p.unit,
            active: p.active,
            notes: p.notes,
          }),
        ),
      };
    },
  );

  tool(
    "banqup_list_clients",
    false,
    "For accountants: the clients of a partner space, with status and identifiers.",
    "For accounting firms and other partners: returns the clients managed from a partner space, with id, name, status, identifiers, main contact and installed connectors (for example Peppol). The space must be of type PARTNER and the app needs the client_read permission. Use the client id with banqup_list_client_documents.",
    {
      partner_space_id: spaceId.describe("Partner space id. Optional when BANQUP_SPACE_ID is the partner space."),
      name: z.string().optional().describe("Filter by client name"),
      status: z.array(z.string()).optional().describe("Client statuses, e.g. ACTIVE, DRAFT"),
      limit: limit(100, 1000),
    },
    async (a) => {
      const s = await space(a.partner_space_id);
      const res = await client.list<Json>(`/workspace/partner/v2/spaces/${s}/clients`, "clients", { name: a.name, status: a.status, sortBy: "name.asc" }, a.limit ?? 100);
      return {
        total: res.total,
        truncated: res.truncated,
        clients: res.items.map((c) =>
          clean({
            id: c.id,
            name: c.name,
            status: c.status,
            identifiers: c.identifiers,
            city: c.addresses?.main?.townName,
            country: c.addresses?.main?.country,
            contact: c.contacts?.[0] ? clean({ name: [c.contacts[0].firstName, c.contacts[0].lastName].filter(Boolean).join(" "), email: c.contacts[0].email }) : undefined,
            connectors: (c.spaceExtensions ?? []).filter((e: Json) => e.category === "CONNECTOR").map((e: Json) => `${e.name}:${e.status}`),
          }),
        ),
      };
    },
  );

  tool(
    "banqup_list_client_documents",
    false,
    "For accountants: invoices and other documents in one client's space, filtered by date, folder or status.",
    "For accounting firms: returns the documents in the business space of one client (id from banqup_list_clients), newest first, with the same fields as the invoice lists. Use it to collect a client's sales and purchase invoices for a period. Needs the client_read permission on that client.",
    {
      client_id: uuid.describe("Client id from banqup_list_clients"),
      partner_space_id: spaceId.describe("Partner space id. Optional when BANQUP_SPACE_ID is the partner space."),
      folder: z.enum(["SALES", "PURCHASES"]).optional(),
      date_from: date.optional().describe("Issue date on or after"),
      date_to: date.optional().describe("Issue date on or before"),
      document_status: z.array(z.enum(DOCUMENT_STATUSES)).optional(),
      payment_status: z.array(z.enum(PAY_STATUSES)).optional(),
      limit: limit(100, 1000),
    },
    async (a) => {
      const s = await space(a.partner_space_id);
      const res = await client.list<Json>(
        `/workspace/partner/v2/spaces/${s}/clients/${id(a.client_id)}/documents`,
        "documents",
        {
          folder: a.folder,
          "issueDate[gte]": a.date_from,
          "issueDate[lte]": a.date_to,
          "status[ql]": statusQl({ document: a.document_status, pay: a.payment_status }),
          sortBy: "issueDate.desc",
        },
        a.limit ?? 100,
      );
      const t = today();
      return { total: res.total, truncated: res.truncated, documents: res.items.map((d) => slimDocument(d, t)) };
    },
  );

  // ===================== WRITE TOOLS (only with BANQUP_ALLOW_WRITE=1) =====================

  const action = async (a: { space_id?: string; document_id: string }, verb: string, body?: Json) => {
    const s = await space(a.space_id);
    await client.request("POST", `/documents/core/v1/spaces/${s}/documents/${id(a.document_id)}:${verb}`, { body });
    return { accepted: verb, document_id: a.document_id, note: "Banqup processes this asynchronously. Read the document again to see the new status." };
  };

  tool(
    "banqup_approve_document",
    true,
    "Approve a purchase invoice (or other document) so it can be paid.",
    "approves a document, usually a purchase invoice, so that it becomes FULLY_APPROVED and can be paid. Banqup validates the document first when that has not happened yet. The call is accepted asynchronously. It does not pay anything.",
    { document_id: uuid, space_id: spaceId },
    async (a) => action(a, "approve"),
  );

  tool(
    "banqup_refuse_document",
    "destructive",
    "Refuse a received invoice with a reason. The supplier can be informed of the refusal.",
    "refuses a received document (a business decision that it will not be paid as it is) with one of Banqup's reason codes. The refusal can be reported back to the sender through the delivery network, so confirm with the user first. A refused document can later be brought back with banqup_resolve_document.",
    { document_id: uuid, reason: z.enum(REFUSE_REASONS), space_id: spaceId },
    async (a) => action(a, "refuse", { reason: a.reason }),
  );

  tool(
    "banqup_dispute_document",
    true,
    "Put a received invoice in dispute with a reason, pending discussion with the supplier.",
    "marks a received document as disputed (a temporary hold while you sort things out with the sender) with one of Banqup's reason codes; use reason OTHER with other_reason for free text. The dispute can be reported back to the sender, so confirm with the user first.",
    { document_id: uuid, reason: z.enum(DISPUTE_REASONS), other_reason: z.string().optional().describe("Free text, with reason OTHER"), space_id: spaceId },
    async (a) => action(a, "dispute", clean({ reason: a.reason, otherReason: a.other_reason })),
  );

  tool(
    "banqup_resolve_document",
    true,
    "Resolve a refused, disputed, approved or cancelled invoice back to VALIDATED.",
    "resolves an invoice or credit note that is REFUSED, DISPUTED, FULLY_APPROVED or CANCELED back to document status VALIDATED, so it can be reviewed and approved again. Banqup answers 409 for any other status. The change is applied asynchronously.",
    { document_id: uuid, space_id: spaceId },
    async (a) => action(a, "resolve"),
  );

  tool(
    "banqup_send_document",
    "destructive",
    "Send a sales document to the customer over Peppol or email. This reaches a third party and cannot be undone.",
    "sends a sales document (invoice, credit note, quote) to the customer. The document must have document status VALIDATED: Banqup answers 409 (DOCUMENT_NOT_VALIDATED or VALIDATION_IN_PROGRESS) otherwise, and also 409 when it is already sending, sent or received. Banqup runs its compliance check and delivers through the first viable channel of the customer, or through `channel` when given (422 when that channel is not active for the customer). If no channel can deliver it, Banqup still accepts the call and marks the delivery as failed (NO_VIABLE_CONNECTOR). This reaches a third party and cannot be undone: always confirm the document number, customer and amount with the user first. The call is accepted asynchronously; check the delivery status with banqup_get_document afterwards.",
    {
      document_id: uuid,
      channel: z.enum(["peppol", "email"]).optional().describe("Force this delivery channel instead of the customer's first usable one"),
      space_id: spaceId,
    },
    async (a) => {
      const s = await space(a.space_id);
      const body = a.channel ? { connectorOverride: { name: a.channel, namespace: "com.unifiedpost.btx.connectors" } } : undefined;
      await client.request("POST", `/documents/core/v2/spaces/${s}/documents/${id(a.document_id)}:send`, { body });
      return {
        accepted: "send",
        document_id: a.document_id,
        note: "Accepted for delivery, not yet delivered. The delivery status moves to SENT or RECEIVED, or to DELIVERY_FAILED or DELIVERY_REJECTED.",
      };
    },
  );

  tool(
    "banqup_mark_document_paid",
    true,
    "Record that an invoice was paid outside Banqup (amount, date, method). Does not move money.",
    "records that a document was paid outside Banqup: amount, payment date, method and reference. It only changes the payment status in Banqup; no money moves. With share_with_partner the payment status is also shared with the other party, which is off unless you ask for it.",
    {
      document_id: uuid,
      amount: z.number().positive().describe("Amount paid, in the document currency"),
      payment_date: date.describe("YYYY-MM-DD"),
      method: z.enum(PAYMENT_METHODS).optional().describe("Default BANK_TRANSFER"),
      reference: z.string().optional().describe("Payment reference number"),
      comment: z.string().optional(),
      share_with_partner: z.boolean().optional().describe("Share the payment status with the other party (default false)"),
      space_id: spaceId,
    },
    async (a) => {
      const s = await space(a.space_id);
      await client.request("POST", `/payments/reconciliation/documents/v1/spaces/${s}/documents/${id(a.document_id)}:markAsPaid`, {
        body: clean({
          comment: a.comment,
          paymentAmount: a.amount.toFixed(2),
          paymentDate: a.payment_date,
          paymentReferenceNumber: a.reference,
          paymentMethod: a.method ?? "BANK_TRANSFER",
          sharePaymentStatus: a.share_with_partner ?? false,
        }),
      });
      return { marked_paid: a.document_id, amount: a.amount, payment_date: a.payment_date };
    },
  );

  tool(
    "banqup_create_business_partner",
    true,
    "Create a customer or supplier (business) with identifiers and address.",
    "creates a business partner (a company you sell to or buy from). For a Belgian company give the enterprise number: Banqup then derives the VAT number and the Peppol participant id and activates the delivery channels it supports. Returns the new partner id and its delivery channels. Search first with banqup_search_business_partners to avoid duplicates.",
    {
      legal_name: z.string().min(1),
      relation_type: z.enum(["CUSTOMER", "SUPPLIER"]),
      enterprise_number: z.string().optional().describe("Belgian enterprise (KBO/BCE) number, any formatting"),
      vat_number: z.string().optional().describe("VAT number with country prefix, e.g. BE0400282475 or NL123456789B01"),
      country: z.string().length(2).describe("ISO country code of the address, e.g. BE"),
      street: z.string().optional(),
      building_number: z.string().optional(),
      postcode: z.string().optional(),
      city: z.string().optional(),
      email: z.string().email().optional().describe("Address invoices can be emailed to"),
      trade_name: z.string().optional(),
      business_type: z.enum(["ENTERPRISE", "GOVERNMENT", "PRIVATE_PERSON"]).optional().describe("Default ENTERPRISE"),
      tags: z.array(z.string()).optional(),
      space_id: spaceId,
    },
    async (a) => {
      const s = await space(a.space_id);
      const country = a.country.toUpperCase();
      const ids: Json = {};
      if (a.enterprise_number) {
        const en = belgianEnterpriseNumber(a.enterprise_number);
        if (!en) throw new BanqupError(`"${a.enterprise_number}" is not a valid Belgian enterprise number (10 digits, modulo 97 check).`);
        ids["be:en"] = en;
        ids["be:vat"] = `BE${en}`;
      }
      if (a.vat_number) {
        const vat = a.vat_number.replace(/[\s.]/g, "").toUpperCase();
        if (!/^[A-Z]{2}[A-Z0-9]{2,}$/.test(vat)) throw new BanqupError(`"${a.vat_number}" is not a VAT number with a country prefix.`);
        ids[`${vat.slice(0, 2).toLowerCase()}:vat`] = vat;
      }
      if (a.email) ids["global:email"] = [a.email];
      const res = await client.request<Json>("POST", `/network/core/business/v4/spaces/${s}/network/connections`, {
        body: {
          type: "BUSINESS",
          businessType: a.business_type ?? "ENTERPRISE",
          legalName: a.legal_name,
          tradeName: a.trade_name ?? a.legal_name,
          relationTypes: [a.relation_type],
          globalIdentifiers: ids,
          addresses: { main: clean({ streetName: a.street, buildingNumber: a.building_number, postCode: a.postcode, townName: a.city, country }) },
          tags: a.tags ?? [],
          metadata: {},
          active: true,
        },
      });
      return { created: "business_partner", ...slimPartner(res ?? {}) };
    },
  );

  return registered;
}

/** Static list of every tool (read and write), for docs and mcp.json. */
export function allToolSpecs(client: BanqupClient): ToolSpec[] {
  const fake = { registerTool: () => undefined } as unknown as McpServer;
  registerTools(fake, client, { allowWrite: true });
  return [...TOOL_SPECS];
}

export const SERVER_NAME = "belgian-mcp-banqup";
export const SERVER_VERSION = "0.1.0";

/** One MCP server instance with all tools registered (write tools only when allowWrite). */
export function createServer(client: BanqupClient, opts: ToolOptions): McpServer {
  const server = new McpServer(
    { name: SERVER_NAME, version: SERVER_VERSION },
    {
      instructions:
        "Banqup (formerly Billtobox): e-invoicing platform for Belgian SMEs and their accountants. Everything lives in a space; " +
        "start with banqup_list_spaces. Documents have three statuses: document (DRAFT ... FULLY_APPROVED), pay (UNPAID ... FULLY_PAID) " +
        "and, for sales, delivery (SENT, RECEIVED, DELIVERY_FAILED). Customers and suppliers are 'business partners'. Amounts are in the document currency. " +
        (opts.allowWrite
          ? "Write tools are enabled: confirm with the user before approving, refusing, sending or creating anything. Sending reaches a third party."
          : "Read-only mode."),
    },
  );
  registerTools(server, client, opts);
  return server;
}
