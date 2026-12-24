import crypto from "node:crypto";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { BancontactClient, BancontactError, configFromEnv } from "./client.js";

export const SERVER_INFO = { name: "belgian-mcp-bancontact-payconiq", version: "0.1.0" };

export const INSTRUCTIONS =
  "Access to one Bancontact Pro product (the merchant API formerly called Payconiq by Bancontact): mobile QR payments paid with " +
  "the Bancontact Pay app or Wero. Read-only unless the operator set BANCONTACT_PAYCONIQ_ALLOW_WRITE=1; tools whose " +
  "description starts with 'Writes:' create, cancel or refund real payments, so confirm with the user first. " +
  "All amounts in the API are integer euro cents; results also carry the amount in euro. Only EUR exists. " +
  "One API key covers one product (payment profile), so payments of other products of the same merchant are not visible. " +
  "Payouts and refunds need signed requests (JWS) that many merchants have not set up; those tools then return a clear error. " +
  "Start with bancontact_payconiq_get_connection_status if you are unsure the connection works.";

let shared: BancontactClient | null = null;
export function sharedClient(): BancontactClient {
  if (!shared) shared = new BancontactClient(configFromEnv());
  return shared;
}

export function createServer(client: BancontactClient = sharedClient()): McpServer {
  const server = new McpServer(SERVER_INFO, { instructions: INSTRUCTIONS });
  registerTools(server, client);
  return server;
}

// ---------- constants from the vendor documentation ----------

/** MerchantPaymentStatus enum of the Payment V3 API. */
export const PAYMENT_STATUSES = [
  "PENDING",
  "IDENTIFIED",
  "AUTHORIZED",
  "AUTHORIZATION_FAILED",
  "SUCCEEDED",
  "FAILED",
  "CANCELLED",
  "EXPIRED",
  "PENDING_MERCHANT_ACKNOWLEDGEMENT",
  "VOIDED",
] as const;

/** Statuses that never change again ("API Errors, Statuses, and Responses" guide). */
export const FINAL_STATUSES = new Set(["AUTHORIZATION_FAILED", "SUCCEEDED", "FAILED", "CANCELLED", "EXPIRED", "VOIDED"]);

export const PAY_HOST = "https://pay.bancontact.net";
export const QR_GENERATOR = "https://qrcodegenerator.api.bancontact.net/qrcode";

// ---------- helpers ----------

const eur = (cents: unknown): number | null => (typeof cents === "number" && Number.isFinite(cents) ? Math.round(cents) / 100 : null);
const str = (v: unknown): string | null => (typeof v === "string" && v !== "" ? v : null);
const href = (v: any): string | null => str(v?.href);

const brusselsDay = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Brussels", year: "numeric", month: "2-digit", day: "2-digit" });
/** Calendar day in Belgium (YYYY-MM-DD) of an ISO timestamp. */
export function belgianDay(iso: string): string | null {
  const t = Date.parse(iso);
  return Number.isNaN(t) ? null : brusselsDay.format(new Date(t));
}

/** Accepts YYYY-MM-DD (expanded to the start or end of that day in UTC) or a full ISO date-time. */
export function toDateTime(value: string, endOfDay: boolean): string {
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return `${value}T${endOfDay ? "23:59:59.999" : "00:00:00.000"}Z`;
  const t = Date.parse(value);
  if (Number.isNaN(t)) throw new BancontactError(`"${value}" is not a date. Use YYYY-MM-DD or an ISO date-time such as 2026-12-15T08:00:00.000Z.`);
  return new Date(t).toISOString();
}

function ok(data: unknown) {
  return { content: [{ type: "text" as const, text: JSON.stringify(data, null, 1) }] };
}
function fail(e: unknown) {
  const message = e instanceof Error ? e.message : String(e);
  return { content: [{ type: "text" as const, text: JSON.stringify({ error: message }) }], isError: true };
}

const READ_ONLY = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true } as const;
const LOCAL_ONLY = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false } as const;
const WRITE_CREATE = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true } as const;
const WRITE_DESTRUCTIVE = { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true } as const;

// ---------- normalizers (field names from the OpenAPI schemas) ----------

export function normalizePayment(p: any) {
  const status = str(p?.status);
  return {
    paymentId: str(p?.paymentId),
    status,
    final: status ? FINAL_STATUSES.has(status) : null,
    amountCents: typeof p?.amount === "number" ? p.amount : null,
    amountEur: eur(p?.amount),
    currency: str(p?.currency),
    createdAt: str(p?.createdAt),
    // GetPaymentResponse calls it expireAt, PaymentCreateResponse calls it expiresAt.
    expiresAt: str(p?.expireAt) ?? str(p?.expiresAt),
    succeededAt: str(p?.succeededAt),
    description: str(p?.description),
    message: str(p?.message),
    reference: str(p?.reference),
    bulkId: str(p?.bulkId),
    debtor: p?.debtor ? { firstName: str(p.debtor.name), ibanMasked: str(p.debtor.iban) } : null,
    creditor: p?.creditor
      ? {
          profileId: str(p.creditor.profileId),
          merchantId: str(p.creditor.merchantId),
          name: str(p.creditor.name),
          iban: str(p.creditor.iban),
          callbackUrl: str(p.creditor.callbackUrl),
        }
      : null,
    links: {
      self: href(p?._links?.self),
      deeplink: href(p?._links?.deeplink),
      qrcode: href(p?._links?.qrcode),
      checkout: href(p?._links?.checkout),
    },
  };
}
export type Payment = ReturnType<typeof normalizePayment>;

function pageInfo(r: any) {
  return {
    page: typeof r?.number === "number" ? r.number : null,
    returned: typeof r?.size === "number" ? r.size : null,
    totalPages: typeof r?.totalPages === "number" ? r.totalPages : null,
    totalElements: typeof r?.totalElements === "number" ? r.totalElements : null,
  };
}

export function normalizePayout(p: any) {
  return {
    payoutId: str(p?.payoutId),
    status: str(p?.payoutStatus),
    payoutDate: str(p?.payoutDate),
    bulkId: str(p?.bulkId),
    iban: str(p?.iban),
    merchantId: str(p?.merchantId),
    currency: str(p?.payoutCurrency),
    totalPayments: typeof p?.totalPayments === "number" ? p.totalPayments : null,
    totalRefunds: typeof p?.totalRefunds === "number" ? p.totalRefunds : null,
    totalPaymentAmountCents: p?.totalPaymentAmount ?? null,
    totalPaymentAmountEur: eur(p?.totalPaymentAmount),
    totalRefundAmountCents: p?.totalRefundAmount ?? null,
    totalRefundAmountEur: eur(p?.totalRefundAmount),
    payoutAmountCents: p?.payoutAmount ?? null,
    payoutAmountEur: eur(p?.payoutAmount),
  };
}

export function normalizeTransaction(t: any) {
  return {
    ...(t?.refundId !== undefined ? { refundId: str(t.refundId) } : {}),
    paymentId: str(t?.paymentId),
    payoutId: str(t?.payoutId),
    paymentProfileId: str(t?.paymentProfileId),
    merchantName: str(t?.merchantName),
    channel: str(t?.paymentChannel),
    amountCents: typeof t?.amount === "number" ? t.amount : null,
    amountEur: eur(t?.amount),
    currency: str(t?.currency),
    reference: str(t?.reference),
    description: str(t?.description),
    transactionDate: str(t?.transactionDate),
  };
}

export function normalizeRefund(r: any) {
  return {
    refundId: str(r?.refundId),
    paymentId: str(r?.paymentId),
    status: str(r?.status),
    amountCents: typeof r?.amount === "number" ? r.amount : null,
    amountEur: eur(r?.amount),
    currency: str(r?.currency),
    description: str(r?.description),
    creationDate: str(r?.creationDate),
  };
}

/** Totals per status, plus what was actually collected (SUCCEEDED). */
export function summarize(payments: Payment[]) {
  const byStatus: Record<string, { count: number; amountCents: number; amountEur: number }> = {};
  const byDay: Record<string, { succeededCount: number; succeededCents: number; succeededEur: number; otherCount: number }> = {};
  for (const p of payments) {
    const s = p.status ?? "UNKNOWN";
    const row = (byStatus[s] ??= { count: 0, amountCents: 0, amountEur: 0 });
    row.count += 1;
    row.amountCents += p.amountCents ?? 0;
    row.amountEur = row.amountCents / 100;
    const day = (p.createdAt && belgianDay(p.createdAt)) || "unknown";
    const d = (byDay[day] ??= { succeededCount: 0, succeededCents: 0, succeededEur: 0, otherCount: 0 });
    if (s === "SUCCEEDED") {
      d.succeededCount += 1;
      d.succeededCents += p.amountCents ?? 0;
      d.succeededEur = d.succeededCents / 100;
    } else {
      d.otherCount += 1;
    }
  }
  const succeeded = byStatus.SUCCEEDED ?? { count: 0, amountCents: 0, amountEur: 0 };
  return {
    payments: payments.length,
    succeededCount: succeeded.count,
    succeededCents: succeeded.amountCents,
    succeededEur: succeeded.amountEur,
    byStatus,
    byBelgianDay: Object.fromEntries(Object.entries(byDay).sort(([a], [b]) => a.localeCompare(b))),
  };
}

/** Belgian structured communication (+++123/4567/89002+++): 12 digits, the last two are the first ten modulo 97 (0 becomes 97). */
export function parseStructuredCommunication(input: string): { digits: string; valid: boolean } | null {
  const looksStructured = /^\s*(\+\+\+|\*\*\*)\s*\d{3}\/\d{4}\/\d{5}\s*(\+\+\+|\*\*\*)\s*$/.test(input);
  if (!looksStructured) return null;
  const digits = input.replace(/\D/g, "");
  const check = Number(BigInt(digits.slice(0, 10)) % 97n) || 97;
  return { digits, valid: check === Number(digits.slice(10)) };
}

export interface QrLinkInput {
  profileId: string;
  amountCents?: number;
  description?: string;
  reference?: string;
  format?: "PNG" | "SVG";
  size?: "S" | "M" | "L" | "XL";
}

/** Fixed (template) QR link for invoices, receipts and top-ups, built as the Invoice and On a Receipt guides describe. */
export function buildQrLink(input: QrLinkInput) {
  const notes: string[] = [];
  let reference = input.reference;
  if (reference !== undefined) {
    const ogm = parseStructuredCommunication(reference);
    if (ogm) {
      reference = ogm.digits;
      notes.push("The structured communication was reduced to its 12 digits, as the Invoice guide asks.");
      if (!ogm.valid) notes.push("Warning: the check digits of this structured communication are not valid (modulo 97).");
    }
  }
  const params: string[] = [];
  if (input.description !== undefined) params.push(`D=${encodeURIComponent(input.description)}`);
  if (input.amountCents !== undefined) params.push(`A=${input.amountCents}`);
  if (reference !== undefined) params.push(`R=${encodeURIComponent(reference)}`);
  const payUrl = `${PAY_HOST}/t/1/${encodeURIComponent(input.profileId)}${params.length ? `?${params.join("&")}` : ""}`;
  const format = input.format ?? "PNG";
  const q = [`f=${format}`];
  if (format === "PNG") q.push(`s=${input.size ?? "L"}`);
  else if (input.size) notes.push("Size only applies to PNG; it was left out for SVG.");
  q.push(`c=${encodeURIComponent(payUrl)}`);
  return {
    payUrl,
    qrImageUrl: `${QR_GENERATOR}?${q.join("&")}`,
    amountCents: input.amountCents ?? null,
    amountEur: eur(input.amountCents),
    reference: reference ?? null,
    notes,
  };
}

/** Adds f (format) and s (size) to the QR image link of a payment. */
export function sizedQr(qrcode: string | null, format?: "PNG" | "SVG", size?: "S" | "M" | "L" | "XL"): string | null {
  if (!qrcode || (!format && !size)) return qrcode;
  const u = new URL(qrcode);
  if (format) u.searchParams.set("f", format);
  if (size && (format ?? "PNG") === "PNG") u.searchParams.set("s", size);
  return u.toString();
}

// ---------- input schemas ----------

const paymentId = z.string().length(24).describe("Bancontact Pro payment ID (24 characters)");
const amountCents = z
  .number()
  .int()
  .min(1)
  .max(999_999_999_999)
  .describe("Amount in euro CENTS as a whole number: 1250 means EUR 12.50");
const dateOrDateTime = z.string().min(10).describe("YYYY-MM-DD (UTC day) or an ISO date-time such as 2026-12-15T08:00:00.000Z");
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD").describe("Date as YYYY-MM-DD");
const httpsUrl = z.string().url().max(2048).startsWith("https://", "Must start with https://");
const statusEnum = z.enum(PAYMENT_STATUSES);
const qrFormat = z.enum(["PNG", "SVG"]).optional().describe("QR image format (default PNG)");
const qrSize = z.enum(["S", "M", "L", "XL"]).optional().describe("QR image size, PNG only: S 180, M 250, L 400, XL 800 pixels");

export const READ_TOOL_NAMES = [
  "bancontact_payconiq_get_connection_status",
  "bancontact_payconiq_get_payment",
  "bancontact_payconiq_search_payments",
  "bancontact_payconiq_summarize_payments",
  "bancontact_payconiq_check_reference_paid",
  "bancontact_payconiq_get_refund_iban",
  "bancontact_payconiq_build_qr_link",
  "bancontact_payconiq_list_payouts",
  "bancontact_payconiq_list_payout_payments",
  "bancontact_payconiq_list_payout_refunds",
  "bancontact_payconiq_get_refund",
] as const;

export const WRITE_TOOL_NAMES = [
  "bancontact_payconiq_create_payment",
  "bancontact_payconiq_create_pos_payment",
  "bancontact_payconiq_cancel_payment",
  "bancontact_payconiq_acknowledge_payment",
  "bancontact_payconiq_create_refund",
] as const;

export const TOOL_NAMES = [...READ_TOOL_NAMES, ...WRITE_TOOL_NAMES] as const;

interface SearchArgs {
  from?: string;
  to?: string;
  statuses?: string[];
  reference?: string;
}

function searchBody(a: SearchArgs) {
  const body: Record<string, unknown> = {};
  if (a.from) body.from = toDateTime(a.from, false);
  if (a.to) body.to = toDateTime(a.to, true);
  if (a.statuses?.length) body.paymentStatuses = a.statuses;
  if (a.reference) body.reference = a.reference;
  return body;
}

/** Walks the search pages (100 per page, the documented maximum) up to maxPages. */
async function searchAll(client: BancontactClient, a: SearchArgs, maxPages: number) {
  const body = searchBody(a);
  const payments: Payment[] = [];
  let totalElements: number | null = null;
  let totalPages = 1;
  let pagesRead = 0;
  for (let page = 0; page < totalPages && page < maxPages; page++) {
    const r = await client.call("searchPayments", { query: { page, size: 100 }, body });
    pagesRead += 1;
    totalPages = typeof r?.totalPages === "number" ? r.totalPages : 1;
    totalElements = typeof r?.totalElements === "number" ? r.totalElements : totalElements;
    const details: any[] = Array.isArray(r?.details) ? r.details : [];
    payments.push(...details.map(normalizePayment));
    if (details.length === 0) break;
  }
  return { payments, totalElements, totalPages, pagesRead, truncated: totalPages > pagesRead };
}

export function registerTools(server: McpServer, client: BancontactClient): string[] {
  const names: string[] = [];
  const cfg = client.config;

  const add = (name: string, config: any, handler: (args: any) => Promise<unknown>) => {
    names.push(name);
    server.registerTool(name, config, async (args: any) => {
      try {
        return ok(await handler(args ?? {}));
      } catch (e) {
        return fail(e);
      }
    });
  };

  // ===================== READ TOOLS =====================

  add(
    "bancontact_payconiq_get_connection_status",
    {
      title: "Connection status",
      description:
        "Tests the API key with one small payment search and returns the environment (prod or preprod), the API host, the merchant " +
        "and payment profile the key belongs to (when at least one recent payment exists), whether write tools are on and whether " +
        "signed requests (needed for payouts and refunds) are configured. Call this first when unsure the connection works.",
      inputSchema: {},
      annotations: READ_ONLY,
    },
    async () => {
      const r = await client.call("searchPayments", { query: { page: 0, size: 1 }, body: {} });
      const first = Array.isArray(r?.details) && r.details[0] ? normalizePayment(r.details[0]) : null;
      return {
        connected: true,
        environment: cfg.environment,
        apiHost: cfg.baseUrl,
        writeToolsEnabled: cfg.allowWrite,
        signedRequestsConfigured: client.jwsConfigured,
        reconciliationConfigured: client.jwsConfigured && Boolean(cfg.merchantId),
        configuredProfileId: cfg.profileId ?? null,
        merchant: first?.creditor ? { name: first.creditor.name, merchantId: first.creditor.merchantId, profileId: first.creditor.profileId } : null,
        paymentsSinceYesterday: typeof r?.totalElements === "number" ? r.totalElements : null,
        note: first ? undefined : "The key works, but there is no payment since yesterday, so the merchant name could not be read.",
      };
    },
  );

  add(
    "bancontact_payconiq_get_payment",
    {
      title: "Get one payment",
      description:
        "One payment by its ID: status (and whether that status is final), amount, description, reference, timestamps, the payer's first " +
        "name and masked IBAN, the receiving account and the QR, deeplink and checkout links. Use it to check whether a customer has paid.",
      inputSchema: { paymentId, qrFormat, qrSize },
      annotations: READ_ONLY,
    },
    async (a) => {
      const p = normalizePayment(await client.call("getPayment", { pathParams: { id: a.paymentId } }));
      return { ...p, links: { ...p.links, qrcode: sizedQr(p.links.qrcode, a.qrFormat, a.qrSize) } };
    },
  );

  add(
    "bancontact_payconiq_search_payments",
    {
      title: "Search payments",
      description:
        "One page of payments of this product, newest first, filtered by creation period, status and merchant reference, with paging " +
        "totals. Without `from` the API only looks back to yesterday, so pass `from` for older payments. Use it to list what came in; " +
        "use bancontact_payconiq_summarize_payments for totals over a period.",
      inputSchema: {
        from: dateOrDateTime.optional().describe("Created at or after this moment. Default at the API: yesterday. YYYY-MM-DD or ISO date-time."),
        to: dateOrDateTime.optional().describe("Created at or before this moment. YYYY-MM-DD (end of that UTC day) or ISO date-time."),
        statuses: z.array(statusEnum).optional().describe("Only these statuses, e.g. [\"SUCCEEDED\"]"),
        reference: z.string().max(35).optional().describe("Exact merchant reference given when the payment was created"),
        page: z.number().int().min(0).optional().describe("Zero-based page (default 0)"),
        size: z.number().int().min(1).max(100).optional().describe("Payments per page, 1 to 100 (default 25)"),
      },
      annotations: READ_ONLY,
    },
    async (a) => {
      const r = await client.call("searchPayments", { query: { page: a.page ?? 0, size: a.size ?? 25 }, body: searchBody(a) });
      const payments = (Array.isArray(r?.details) ? r.details : []).map(normalizePayment);
      return { ...pageInfo(r), payments };
    },
  );

  add(
    "bancontact_payconiq_summarize_payments",
    {
      title: "Summarize payments over a period",
      description:
        "Totals for a period: number of payments and amount per status, the amount actually collected (SUCCEEDED) and a breakdown per " +
        "Belgian calendar day. Reads up to maxPages pages of 100 payments and says so when the period holds more. Use it for " +
        "questions such as 'how much did we receive through Bancontact last week'.",
      inputSchema: {
        from: dateOrDateTime.describe("Start of the period. YYYY-MM-DD (start of that UTC day) or ISO date-time."),
        to: dateOrDateTime.optional().describe("End of the period (default now). YYYY-MM-DD (end of that UTC day) or ISO date-time."),
        statuses: z.array(statusEnum).optional().describe("Only these statuses (default all)"),
        maxPages: z.number().int().min(1).max(50).optional().describe("Pages of 100 payments to read at most (default 10)"),
      },
      annotations: READ_ONLY,
    },
    async (a) => {
      const r = await searchAll(client, a, a.maxPages ?? 10);
      return {
        from: toDateTime(a.from, false),
        to: a.to ? toDateTime(a.to, true) : null,
        ...summarize(r.payments),
        totalInPeriod: r.totalElements,
        pagesRead: r.pagesRead,
        truncated: r.truncated,
        note: r.truncated
          ? `Only the newest ${r.payments.length} of ${r.totalElements ?? "more"} payments were read. Raise maxPages or shorten the period for complete totals.`
          : undefined,
      };
    },
  );

  add(
    "bancontact_payconiq_check_reference_paid",
    {
      title: "Is this reference paid?",
      description:
        "Looks up every payment with one merchant reference (an invoice number, order number or structured communication) in a period " +
        "and returns whether one of them succeeded, the amount collected and each attempt with its status. Use it for 'has invoice X " +
        "been paid through Bancontact'.",
      inputSchema: {
        reference: z.string().min(1).max(35).describe("The reference exactly as it was sent when the payment or QR code was created"),
        from: dateOrDateTime.describe("Search payments created from this moment. YYYY-MM-DD or ISO date-time."),
        to: dateOrDateTime.optional().describe("Until this moment (default now)"),
      },
      annotations: READ_ONLY,
    },
    async (a) => {
      const ogm = parseStructuredCommunication(a.reference);
      const reference = ogm ? ogm.digits : a.reference;
      const r = await searchAll(client, { from: a.from, to: a.to, reference }, 5);
      const succeeded = r.payments.filter((p) => p.status === "SUCCEEDED");
      const paidCents = succeeded.reduce((s, p) => s + (p.amountCents ?? 0), 0);
      return {
        reference,
        paid: succeeded.length > 0,
        paidCents,
        paidEur: paidCents / 100,
        succeededPayments: succeeded.length,
        attempts: r.payments.length,
        payments: r.payments,
        note:
          succeeded.length > 1
            ? "More than one payment succeeded for this reference: check for a double payment."
            : r.payments.length === 0
              ? "No payment with this reference in the period. That does not prove non-payment: the customer may have paid by bank transfer, or the QR code carried another reference."
              : undefined,
      };
    },
  );

  add(
    "bancontact_payconiq_get_refund_iban",
    {
      title: "Payer IBAN for a manual refund",
      description:
        "The full IBAN of the customer who made a SUCCEEDED payment, so the merchant can pay money back by ordinary bank transfer. " +
        "It moves no money. The API key needs the MERCHANT_REFUND authority, otherwise Bancontact answers 403; it answers 422 when " +
        "the payment did not succeed or the payer's details are not available. The IBAN is personal data: only fetch it when a refund " +
        "is really being prepared.",
      inputSchema: { paymentId },
      annotations: READ_ONLY,
    },
    async (a) => {
      const r = await client.call("getRefundIban", { pathParams: { id: a.paymentId } });
      return { paymentId: a.paymentId, iban: str(r?.iban) };
    },
  );

  add(
    "bancontact_payconiq_build_qr_link",
    {
      title: "Build a fixed QR code link",
      description:
        "Builds, without calling the API, the payment link and the QR image link for a fixed QR code on an invoice, a receipt or a top-up " +
        "medium: amount, description and reference are baked into the link and the customer scans it with Bancontact Pay or a banking app. " +
        "Only works for a product of type On a Receipt, Top Up or (existing contracts only) Invoice; Bancontact's Invoice guide says that " +
        "product is no longer offered directly. Creates nothing at Bancontact; the payment appears once the customer pays.",
      inputSchema: {
        profileId: z.string().min(1).optional().describe("Payment profile ID (PPID) of the product. Default: BANCONTACT_PAYCONIQ_PROFILE_ID."),
        amountCents: z.number().int().min(1).max(999_999).optional().describe("Amount in euro CENTS, 1 to 999999. Leave out to let the customer type the amount."),
        description: z.string().max(35).optional().describe("Text shown to the customer, at most 35 characters"),
        reference: z.string().max(35).optional().describe("Your reference, at most 35 characters. A structured communication +++123/4567/89002+++ is reduced to its 12 digits."),
        format: qrFormat,
        size: qrSize,
      },
      annotations: LOCAL_ONLY,
    },
    async (a) => {
      const profileId = a.profileId ?? cfg.profileId;
      if (!profileId) throw new BancontactError("No payment profile ID: pass profileId or set BANCONTACT_PAYCONIQ_PROFILE_ID.");
      return buildQrLink({ ...a, profileId });
    },
  );

  add(
    "bancontact_payconiq_list_payouts",
    {
      title: "List payouts of a day",
      description:
        "The payouts (transfers from Bancontact to the merchant's bank account) created on one date: payout ID, status, IBAN, bulk ID, number " +
        "and amount of payments and refunds inside, and the net amount paid out. Data for a day is available from the next day 09:00 CET. " +
        "Needs signed requests (JWS). Use it to match a line on the bank statement.",
      inputSchema: { date: isoDate.optional().describe("Payout date YYYY-MM-DD (default at the API: today in UTC)") },
      annotations: READ_ONLY,
    },
    async (a) => {
      const r = await client.call("listPayouts", { query: { date: a.date } });
      const payouts = (Array.isArray(r?.payouts) ? r.payouts : []).map(normalizePayout);
      const totalCents = payouts.reduce((s: number, p: any) => s + (p.status === "SUCCEEDED" ? Number(p.payoutAmountCents ?? 0) : 0), 0);
      return { date: a.date ?? null, ...pageInfo(r), paidOutCents: totalCents, paidOutEur: totalCents / 100, payouts };
    },
  );

  const reconciliationInput = {
    payoutId: z.string().length(24).optional().describe("Payout ID (24 characters) from bancontact_payconiq_list_payouts"),
    startDate: isoDate.optional().describe("First day, inclusive. Needs endDate; at most 30 days apart."),
    endDate: isoDate.optional().describe("Last day, inclusive. Needs startDate."),
    page: z.number().int().min(0).optional().describe("Zero-based page of 10000 rows (default 0)"),
  };
  const reconciliationQuery = (a: any) => {
    if (Boolean(a.startDate) !== Boolean(a.endDate)) throw new BancontactError("Pass startDate and endDate together.");
    if (!a.payoutId && !a.startDate) throw new BancontactError("Pass a payoutId, or a startDate and endDate.");
    if (a.startDate && (Date.parse(a.endDate) - Date.parse(a.startDate)) / 86_400_000 > 30) {
      throw new BancontactError("startDate and endDate can be at most 30 days apart.");
    }
    return { "payout-id": a.payoutId, "start-date": a.startDate, "end-date": a.endDate, page: a.page };
  };
  const sumCents = (rows: { amountCents: number | null }[]) => rows.reduce((s, t) => s + (t.amountCents ?? 0), 0);

  add(
    "bancontact_payconiq_list_payout_payments",
    {
      title: "Payments inside a payout",
      description:
        "The succeeded payments that make up one payout, or all settled payments in a date range of at most 30 days: payment ID, payout ID, " +
        "amount, channel (ONLINE, INSTORE, INVOICE), reference, description and date, with a total. Needs signed requests (JWS). Use it to " +
        "explain a bulk payout line by line.",
      inputSchema: reconciliationInput,
      annotations: READ_ONLY,
    },
    async (a) => {
      const r = await client.call("listPayoutPayments", { query: reconciliationQuery(a) });
      const payments = (Array.isArray(r?.payments) ? r.payments : []).map(normalizeTransaction);
      const total = sumCents(payments);
      return { ...pageInfo(r), totalCents: total, totalEur: total / 100, payments };
    },
  );

  add(
    "bancontact_payconiq_list_payout_refunds",
    {
      title: "Refunds inside a payout",
      description:
        "The refunds deducted from one payout, or all refunds in a date range of at most 30 days: refund ID, payment ID, amount, reference, " +
        "description and date, with a total. Needs signed requests (JWS). Use it together with bancontact_payconiq_list_payout_payments " +
        "to reconcile a payout.",
      inputSchema: reconciliationInput,
      annotations: READ_ONLY,
    },
    async (a) => {
      const r = await client.call("listPayoutRefunds", { query: reconciliationQuery(a) });
      const refunds = (Array.isArray(r?.refunds) ? r.refunds : []).map(normalizeTransaction);
      const total = sumCents(refunds);
      return { ...pageInfo(r), totalCents: total, totalEur: total / 100, refunds };
    },
  );

  add(
    "bancontact_payconiq_get_refund",
    {
      title: "Get one refund",
      description:
        "One refund made through the refund API: status (PENDING, REFUNDED or FAILED), amount, description and creation time. Needs signed " +
        "requests (JWS). Use it after bancontact_payconiq_create_refund to see whether the money went back.",
      inputSchema: { paymentId, refundId: z.string().length(24).describe("Refund ID (24 characters)") },
      annotations: READ_ONLY,
    },
    async (a) => normalizeRefund(await client.call("getRefund", { pathParams: { paymentId: a.paymentId, refundId: a.refundId } })),
  );

  if (!cfg.allowWrite) return names;

  // ===================== WRITE TOOLS (BANCONTACT_PAYCONIQ_ALLOW_WRITE=1) =====================

  const createFields = {
    amountCents,
    description: z.string().max(140).optional().describe("Shown to the customer and on the bank statement, at most 140 characters (the first 35 reach the statement)"),
    reference: z.string().max(35).optional().describe("Your own reference (invoice or order number), at most 35 characters"),
    bulkId: z.string().max(35).optional().describe("Groups payments into one payout line, at most 35 characters"),
    callbackUrl: httpsUrl.optional().describe("HTTPS address Bancontact calls with the final status (default: the one set on the product)"),
    identifyCallbackUrl: httpsUrl.optional().describe("HTTPS address Bancontact calls when the customer scans the code"),
  };
  const createBody = (a: any) => {
    const body: Record<string, unknown> = { amount: a.amountCents, currency: "EUR" };
    for (const k of ["description", "reference", "bulkId", "callbackUrl", "identifyCallbackUrl", "returnUrl", "posId", "shopId", "shopName"]) {
      if (a[k] !== undefined) body[k] = a[k];
    }
    return body;
  };
  const created = (raw: any, a: any) => {
    const p = normalizePayment(raw);
    return {
      ...p,
      links: { ...p.links, qrcode: sizedQr(p.links.qrcode, a.qrFormat, a.qrSize) },
      next: "Show links.qrcode (an image) or open links.deeplink on the customer's phone, then poll bancontact_payconiq_get_payment until the status is final.",
    };
  };

  add(
    "bancontact_payconiq_create_payment",
    {
      title: "Create a payment request",
      description:
        "Writes: creates a real payment request for a customer to pay (money movement once the customer confirms in the Bancontact Pay " +
        "app or with Wero) and returns the payment ID, expiry time and the QR image, deeplink and, for online products, checkout link. " +
        "In-store requests expire after 2 minutes, online requests after 20 minutes. Confirm amount and reference with the user first.",
      inputSchema: {
        ...createFields,
        returnUrl: httpsUrl.optional().describe("Online Sales products (existing contracts; no longer offered directly by Bancontact): HTTPS page the customer returns to after paying"),
        qrFormat,
        qrSize,
      },
      annotations: WRITE_CREATE,
    },
    async (a) => created(await client.call("createPayment", { body: createBody(a) }), a),
  );

  add(
    "bancontact_payconiq_create_pos_payment",
    {
      title: "Send an amount to a static QR sticker",
      description:
        "Writes: creates a real payment request on a static QR code (the sticker at one till, identified by posId), so the next customer " +
        "who scans that sticker pays this amount. A pending request on the same till is replaced. Returns the payment ID and expiry " +
        "time (2 minutes). Only for a product of type Static QR. Confirm amount and till with the user first.",
      inputSchema: {
        ...createFields,
        posId: z.string().min(1).max(36).regex(/^[A-Za-z0-9]+$/, "Letters and digits only").describe("Point of sale ID printed in the sticker's QR code, e.g. POS00001"),
        shopId: z.string().max(36).optional().describe("ID of the shop"),
        shopName: z.string().max(36).optional().describe("Shop name shown to the customer, at most 36 characters"),
      },
      annotations: WRITE_CREATE,
    },
    async (a) => created(await client.call("createPosPayment", { body: createBody(a) }), a),
  );

  add(
    "bancontact_payconiq_cancel_payment",
    {
      title: "Cancel a pending payment",
      description:
        "Writes: cancels a payment request that is still PENDING or IDENTIFIED, so the customer can no longer pay it. A payment that " +
        "already succeeded cannot be cancelled; that needs a refund. Returns a confirmation.",
      inputSchema: { paymentId },
      annotations: WRITE_DESTRUCTIVE,
    },
    async (a) => {
      await client.call("cancelPayment", { pathParams: { id: a.paymentId } });
      return { paymentId: a.paymentId, cancelled: true, status: "CANCELLED" };
    },
  );

  add(
    "bancontact_payconiq_acknowledge_payment",
    {
      title: "Acknowledge a payment (void flow)",
      description:
        "Writes: confirms to Bancontact that the merchant accepts a payment waiting in PENDING_MERCHANT_ACKNOWLEDGEMENT, after which " +
        "it becomes SUCCEEDED and is paid out (money movement). Only for products with the void feature, where each payment has to be " +
        "acknowledged within 7 calendar days; a voided payment goes back to the customer automatically. Returns a confirmation.",
      inputSchema: {
        paymentId,
        amountCents: amountCents.describe("Amount of the payment in euro CENTS; must match the payment"),
        reference: z.string().max(35).optional().describe("Merchant reference of the payment"),
      },
      annotations: WRITE_CREATE,
    },
    async (a) => {
      const body: Record<string, unknown> = { currency: "EUR", amount: a.amountCents };
      if (a.reference !== undefined) body.reference = a.reference;
      await client.call("acknowledgePayment", { pathParams: { id: a.paymentId }, body });
      return { paymentId: a.paymentId, acknowledged: true, next: "Check the final status with bancontact_payconiq_get_payment." };
    },
  );

  add(
    "bancontact_payconiq_create_refund",
    {
      title: "Refund a payment",
      description:
        "Writes: sends money back to the customer (money movement, cannot be undone) for all or part of a SUCCEEDED payment. The amount " +
        "is deducted from the merchant's next payout. Returns the refund ID with status PENDING and the idempotency key that was used; " +
        "pass that same key again when retrying after an error, so the customer is never refunded twice. Needs signed requests " +
        "(JWS) and activation of the refund API by Bancontact Pro support. Confirm payment and amount with the user first.",
      inputSchema: {
        paymentId,
        amountCents: amountCents.describe("Amount to send back in euro CENTS: 1250 means EUR 12.50. May be less than the payment for a partial refund."),
        description: z.string().max(140).optional().describe("Refund description for the customer's statement"),
        idempotencyKey: z.string().min(1).max(64).optional().describe("Reuse the key of a failed attempt when retrying. Leave out for a new refund."),
      },
      annotations: WRITE_DESTRUCTIVE,
    },
    async (a) => {
      const idempotencyKey: string = a.idempotencyKey ?? crypto.randomUUID();
      const body: Record<string, unknown> = { amount: a.amountCents, currency: "EUR" };
      if (a.description !== undefined) body.description = a.description;
      let raw: any;
      try {
        raw = await client.call("createRefund", {
          pathParams: { paymentId: a.paymentId },
          headers: { "Idempotency-Key": idempotencyKey },
          body,
        });
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        throw new BancontactError(`${msg} To retry this same refund safely, pass idempotencyKey "${idempotencyKey}".`);
      }
      return {
        ...normalizeRefund(raw),
        idempotencyKey,
        next: "Refunds are processed asynchronously: check bancontact_payconiq_get_refund until the status is REFUNDED or FAILED.",
      };
    },
  );

  return names;
}
