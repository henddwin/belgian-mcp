import crypto from "node:crypto";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { TwikeyClient, configFromEnv } from "./client.js";

export const SERVER_INFO = { name: "belgian-mcp-twikey", version: "0.1.0" };

export const INSTRUCTIONS =
  "Access to one company's Twikey account: SEPA direct debit mandates, the transactions collected on them, invoices, " +
  "payment links, customers, subscriptions and collection batches. Amounts are EUR with a decimal point. " +
  "Read-only unless the operator set TWIKEY_ALLOW_WRITE=1; write tools then exist and their description starts with \"Writes:\". " +
  "Lookup tools (search, get, list) are rate limited per minute by Twikey, so ask for one object at a time and do not loop over many. " +
  "Feed tools exist only with TWIKEY_ENABLE_FEEDS=1; they hand out changes since the previous read and move the feed position of this API key. " +
  "Start with twikey_check_connection if you are unsure the connection works.";

// One Twikey client per process: keeps the 24-hour session token across requests.
let shared: TwikeyClient | null = null;
export function sharedTwikeyClient(): TwikeyClient {
  if (!shared) shared = new TwikeyClient(configFromEnv());
  return shared;
}

export function createServer(twikey: TwikeyClient = sharedTwikeyClient()): McpServer {
  const server = new McpServer(SERVER_INFO, { instructions: INSTRUCTIONS });
  registerTools(server, twikey);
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
// A feed read changes nothing in the account, but it moves the feed position of the API key.
const FEED = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true } as const;
const WRITE = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true } as const;
const WRITE_DESTRUCTIVE = { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: true } as const;

const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD")
  .describe("Date as YYYY-MM-DD");
const amount = z.number().describe("Amount in EUR with a decimal point, e.g. 49.95");
const language = z.enum(["en", "nl", "nl_nl", "fr", "fr_fr", "de", "it", "pt", "es"]);

const MANDATE_STATES = [
  "PREPARED",
  "SIGNED",
  "EXPIRED",
  "CANCELLED",
  "SIGNED_PENDING_DEBTOR_BANK",
  "REFUSED_BY_DEBTOR_BANK",
  "REQUIRES_MORE_SIGNATURES",
  "PRINT",
  "PENDING_MERCHANT_APPROVAL",
  "PENDING_VALIDATION",
] as const;

function rateLimit(headers: Headers) {
  const remaining = headers.get("X-Rate-Limit-Remaining");
  return remaining === null ? undefined : { remainingThisMinute: Number(remaining) };
}

/** Twikey returns the mandate as an ISO 20022-style "Mndt" object. This flattens it into plain field names. */
export function normalizeMandate(m: any) {
  if (!m || typeof m !== "object") return null;
  const attributes: Record<string, unknown> = {};
  for (const kv of Array.isArray(m.SplmtryData) ? m.SplmtryData : []) {
    if (kv && typeof kv.Key === "string") attributes[kv.Key] = kv.Value ?? null;
  }
  const party = (p: any) =>
    p
      ? {
          name: p.Nm ?? null,
          address: p.PstlAdr?.AdrLine ?? null,
          zip: p.PstlAdr?.PstCd ?? null,
          city: p.PstlAdr?.TwnNm ?? null,
          country: p.PstlAdr?.Ctry ?? p.CtryOfRes ?? null,
          enterpriseNumber: p.Id ?? null,
          email: p.CtctDtls?.EmailAdr ?? null,
          customerNumber: p.CtctDtls?.Othr ?? null,
        }
      : null;
  return {
    mandateNumber: m.MndtId ?? null,
    type: m.LclInstrm ?? null,
    sequenceType: m.Ocrncs?.SeqTp ?? null,
    frequency: m.Ocrncs?.Frqcy ?? null,
    validFrom: m.Ocrncs?.Drtn?.FrDt ?? null,
    maxAmount: m.MaxAmt ?? null,
    creditorSchemeId: m.CdtrSchmeId ?? null,
    creditor: party(m.Cdtr),
    debtor: party(m.Dbtr),
    iban: m.DbtrAcct ?? null,
    bic: m.DbtrAgt?.FinInstnId?.BICFI ?? null,
    bank: m.DbtrAgt?.FinInstnId?.Nm ?? null,
    contract: m.RfrdDoc ?? null,
    attributes,
  };
}

/** One message of the mandate feed: a new signed mandate, an amendment (AmdmntRsn) or a cancellation (CxlRsn). */
export function normalizeMandateEvent(msg: any) {
  const kind = msg?.CxlRsn ? "cancelled" : msg?.AmdmntRsn ? "updated" : "signed";
  const rsn = msg?.CxlRsn ?? msg?.AmdmntRsn;
  return {
    event: kind,
    eventTime: msg?.EvtTime ?? null,
    mandateNumber: msg?.Mndt?.MndtId ?? msg?.OrgnlMndtId ?? null,
    originalMandateNumber: msg?.OrgnlMndtId ?? null,
    reason: rsn?.Rsn ?? null,
    initiatedBy: rsn?.Orgtr?.Nm ?? null,
    mandate: normalizeMandate(msg?.Mndt),
  };
}

function summarizeTransactions(entries: any[]) {
  const byState: Record<string, { count: number; amount: number }> = {};
  for (const e of entries) {
    const state = typeof e?.state === "string" ? e.state : "OPEN";
    const row = (byState[state] ??= { count: 0, amount: 0 });
    row.count += 1;
    row.amount = Math.round((row.amount + (Number(e?.amount) || 0)) * 100) / 100;
  }
  return byState;
}

function feedResult(key: string, items: any[], headers: Headers) {
  const last = headers.get("X-LAST");
  return {
    [key]: items,
    returned: items.length,
    last: last ?? null,
    more: items.length > 0,
    note:
      items.length > 0
        ? "Call again to read the next batch; stop when a call returns nothing. To re-read from a known point later, pass that call's `last` value as resume_after."
        : "No changes since the previous read of this feed with this API key.",
  };
}

const resumeAfter = z
  .string()
  .regex(/^\d+$/)
  .optional()
  .describe("Sequence id to resume after (the `last` value of an earlier call, sent as X-RESUME-AFTER). Leave empty to continue from where this API key stopped.");

// ---------- tools ----------

export const READ_TOOL_NAMES = [
  "twikey_check_connection",
  "twikey_search_mandates",
  "twikey_get_mandate",
  "twikey_list_transactions",
  "twikey_export_transactions",
  "twikey_get_invoice",
  "twikey_get_payment_link",
  "twikey_get_customer",
  "twikey_list_subscriptions",
  "twikey_get_subscription",
  "twikey_list_collections",
] as const;

export const FEED_TOOL_NAMES = [
  "twikey_read_mandate_feed",
  "twikey_read_transaction_feed",
  "twikey_read_invoice_feed",
  "twikey_read_invoice_payment_feed",
  "twikey_read_payment_link_feed",
] as const;

export const WRITE_TOOL_NAMES = [
  "twikey_create_mandate_invite",
  "twikey_cancel_mandate",
  "twikey_create_transaction",
  "twikey_create_invoice",
  "twikey_send_invoice_action",
  "twikey_create_payment_link",
] as const;

export const TOOL_NAMES = [...READ_TOOL_NAMES, ...FEED_TOOL_NAMES, ...WRITE_TOOL_NAMES] as const;

export function registerTools(server: McpServer, twikey: TwikeyClient) {
  // ===================== READ TOOLS =====================

  server.registerTool(
    "twikey_check_connection",
    {
      title: "Check the Twikey connection",
      description:
        "Logs in with the API key and returns the Twikey company id (merchant id), the API host and whether write and feed tools are enabled. " +
        "Use first to test the setup, or when another tool reports a login problem.",
      inputSchema: {},
      annotations: READ_ONLY,
    },
    async () => {
      try {
        await twikey.login();
        return ok({
          connected: true,
          merchantId: twikey.merchantId,
          apiUrl: twikey.config.apiUrl,
          environment: /\.beta\.twikey\.com$/.test(new URL(twikey.config.apiUrl).hostname) ? "beta (test)" : "production",
          writesEnabled: twikey.config.allowWrite,
          feedsEnabled: twikey.config.enableFeeds,
        });
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    "twikey_search_mandates",
    {
      title: "Search mandates",
      description:
        "Finds mandates (direct debit agreements) by customer number, email or IBAN. Returns per mandate: mandate number, type (CORE, B2B, ...), state, " +
        "suspended flag, sign date, IBAN, BIC, contract number, template id (ct) and custom attributes, up to 500 per page. " +
        "Only SIGNED mandates are returned unless you pass another state. Use it to answer \"does this customer have an active mandate\". Rate limited.",
      inputSchema: {
        customer_number: z.string().max(50).optional().describe("Your customer number in Twikey. Wins over email when both are given."),
        email: z.string().max(70).optional().describe("Customer email. A plus sign in the address is not supported by Twikey."),
        iban: z.string().max(35).optional().describe("IBAN on the mandate, without spaces"),
        state: z.enum(MANDATE_STATES).optional().describe("Mandate state to return. Default SIGNED."),
        page: z.number().int().min(0).optional().describe("Page number, starting at 0"),
      },
      annotations: READ_ONLY,
    },
    async (a) => {
      try {
        if (!a.customer_number && !a.email && !a.iban) throw new Error("Give at least one of customer_number, email or iban.");
        const res = await twikey.request("GET", "/creditor/mandate/query", {
          query: { customerNumber: a.customer_number, email: a.email, iban: a.iban?.replace(/\s+/g, ""), state: a.state, page: a.page },
        });
        const contracts: any[] = res.body?.Contracts ?? [];
        return ok({ mandates: contracts, returned: contracts.length, links: res.body?._links ?? null, rateLimit: rateLimit(res.headers) });
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    "twikey_get_mandate",
    {
      title: "Get one mandate",
      description:
        "Returns one mandate by its mandate number: state, whether it can be collected on, type, debtor name, address, email and customer number, " +
        "IBAN and bank, contract, signer details and custom attributes. Use it before creating a transaction or when a customer asks about their mandate. Rate limited.",
      inputSchema: {
        mandate_number: z.string().min(1).max(35).describe("Mandate reference (mndtId), e.g. MNDT123"),
        include_unsigned: z.boolean().optional().describe("Also return mandates that are not signed yet (force=true). Default false."),
      },
      annotations: READ_ONLY,
    },
    async (a) => {
      try {
        const res = await twikey.request("GET", "/creditor/mandate/detail", {
          query: { mndtId: a.mandate_number, force: a.include_unsigned ? true : undefined },
        });
        const collectable = res.headers.get("X-COLLECTABLE");
        return ok({
          state: res.headers.get("X-STATE"),
          collectable: collectable === null ? null : collectable === "true",
          ...normalizeMandate(res.body?.Mndt),
          rateLimit: rateLimit(res.headers),
        });
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    "twikey_list_transactions",
    {
      title: "List transactions of a mandate, or look one up",
      description:
        "Returns direct debit transactions by transaction id, by your reference, or all transactions on one mandate, optionally only those in one state. " +
        "Per transaction: id, mandate number, amount, message, reference, date, state (OPEN, PAID, ERROR), final flag, bank error code and text, " +
        "booked date, amount already paid, collection batch id and the dunning payment link if there is one. Also returns totals per state. " +
        "Use it for \"did this customer's debit succeed\" or \"what is still unpaid on this mandate\". It is a snapshot; rate limited.",
      inputSchema: {
        transaction_id: z.string().optional().describe("Twikey transaction id"),
        reference: z.string().optional().describe("Your own reference (ref) given when the transaction was created"),
        mandate_number: z.string().max(35).optional().describe("Mandate reference (mndtId): returns all transactions on that mandate"),
        state: z
          .enum(["OPEN", "PAID", "ERROR", "UNPAID"])
          .optional()
          .describe("OPEN = not yet sent or no bank feedback yet, PAID, ERROR = failed, UNPAID = open or failed"),
      },
      annotations: READ_ONLY,
    },
    async (a) => {
      try {
        if (!a.transaction_id && !a.reference && !a.mandate_number) throw new Error("Give at least one of transaction_id, reference or mandate_number.");
        const res = await twikey.request("GET", "/creditor/transaction/detail", {
          query: { id: a.transaction_id, ref: a.reference, mndtId: a.mandate_number, state: a.state, include: ["collection", "lastupdate", "link"] },
        });
        const entries: any[] = res.body?.Entries ?? [];
        return ok({ transactions: entries, returned: entries.length, byState: summarizeTransactions(entries), rateLimit: rateLimit(res.headers) });
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    "twikey_export_transactions",
    {
      title: "Export transactions in id order",
      description:
        "Returns created transactions in ascending id order starting from a given transaction id, optionally for one mandate, with their current state, " +
        "amount, message, reference, dates, subscription id and collection batch id. The answer includes next_from_id for the following page. " +
        "Use it for a bulk export or to pick up transactions that subscriptions created; for one customer use twikey_list_transactions. Rate limited.",
      inputSchema: {
        from_id: z.number().int().min(0).describe("Transaction id to start from. Twikey answers err_not_found when this id does not exist in the account."),
        mandate_number: z.string().max(35).optional().describe("Only transactions on this mandate (mndtId)"),
      },
      annotations: READ_ONLY,
    },
    async (a) => {
      try {
        const res = await twikey.request("GET", "/creditor/transaction/query", { query: { fromId: a.from_id, mndtId: a.mandate_number } });
        const entries: any[] = res.body?.Entries ?? [];
        const next: string | undefined = res.body?._links?.next;
        const nextId = next ? new URLSearchParams(next.split("?")[1] ?? "").get("fromId") : null;
        return ok({
          transactions: entries,
          returned: entries.length,
          byState: summarizeTransactions(entries),
          next_from_id: nextId ? Number(nextId) : null,
          rateLimit: rateLimit(res.headers),
        });
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    "twikey_get_invoice",
    {
      title: "Get one invoice",
      description:
        "Returns one invoice by its Twikey id (UUID) or by invoice number: number, title, remittance, your reference, amount, date, due date, " +
        "state (BOOKED = open, PENDING = payment in progress, PAID, EXPIRED = past due, ARCHIVED), the customer-facing payment URL, the payment attempts " +
        "(method, result, date), reminder level, last bank error and the customer. Use it for \"is invoice X paid, and how\". Rate limited.",
      inputSchema: {
        invoice: z.string().min(1).describe("Invoice UUID or invoice number"),
      },
      annotations: READ_ONLY,
    },
    async (a) => {
      try {
        const res = await twikey.request("GET", `/creditor/invoice/${encodeURIComponent(a.invoice)}`, {
          query: { include: ["lastpayment", "meta", "customer"] },
        });
        return ok({ invoice: res.body, rateLimit: rateLimit(res.headers) });
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    "twikey_get_payment_link",
    {
      title: "Get the status of a payment link",
      description:
        "Returns payment links by link id, by your reference, or the link attached to a transaction id: id, amount, title (msg), reference, " +
        "state (created, started, pending, declined, paid, expired), whether the URL is still active, payment method, linked invoice or transaction, " +
        "creation and expiry times and refunds. Use it for \"did the customer pay the link we sent\". Rate limited.",
      inputSchema: {
        link_id: z.string().optional().describe("Payment link id"),
        reference: z.string().optional().describe("Your reference (ref / remittance) given when the link was created"),
        transaction_id: z.string().optional().describe("Transaction id, to find the payment link created for a failed direct debit"),
      },
      annotations: READ_ONLY,
    },
    async (a) => {
      try {
        if (!a.link_id && !a.reference && !a.transaction_id) throw new Error("Give one of link_id, reference or transaction_id.");
        const res = await twikey.request("GET", "/creditor/payment/link", {
          query: { id: a.link_id, ref: a.reference, tx: a.transaction_id, include: ["meta", "refunds"] },
        });
        // The reference shows a bare array; the official Python client reads an object with "Links". Both are accepted.
        const body = res.body;
        const links: any[] = Array.isArray(body) ? body : Array.isArray(body?.Links) ? body.Links : Array.isArray(body?.links) ? body.links : body ? [body] : [];
        return ok({ paymentLinks: links, returned: links.length, rateLimit: rateLimit(res.headers) });
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    "twikey_get_customer",
    {
      title: "Get one customer",
      description:
        "Returns one customer by customer number: name, email, mobile, address, language, and when set the company name, enterprise number (coc), " +
        "VAT number, Peppol address and preferred delivery channel. Use it to check contact details before sending an invoice or invite. Rate limited.",
      inputSchema: {
        customer_number: z.string().min(1).max(50).describe("Your customer number in Twikey"),
      },
      annotations: READ_ONLY,
    },
    async (a) => {
      try {
        const res = await twikey.request("GET", `/creditor/customer/${encodeURIComponent(a.customer_number)}`);
        return ok({ customer: res.body, rateLimit: rateLimit(res.headers) });
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    "twikey_list_subscriptions",
    {
      title: "List subscriptions",
      description:
        "Returns subscriptions (recurring amounts that Twikey turns into transactions), filtered by mandate, customer number and state. " +
        "Per subscription: id, state, amount, message, reference, recurrence (1w, 1m, 3m, ...), start, last and next run dates, runs so far, " +
        "stopAfter, plan and mandate number. Use it for \"which recurring charges does this customer have\" or \"what runs next\". Rate limited.",
      inputSchema: {
        mandate_number: z.string().max(35).optional().describe("Mandate reference (mndtId)"),
        customer_number: z.string().max(50).optional().describe("Your customer number in Twikey"),
        state: z.enum(["active", "suspended", "cancelled", "closed"]).optional(),
        page: z.number().int().min(0).optional().describe("Page number when there is more than one page"),
        include_customer: z.boolean().optional().describe("Add the customer object to every subscription. Default false."),
      },
      annotations: READ_ONLY,
    },
    async (a) => {
      try {
        const res = await twikey.request("GET", "/creditor/subscription/query", {
          query: {
            mndtId: a.mandate_number,
            customerNumber: a.customer_number,
            state: a.state,
            page: a.page,
            include: a.include_customer ? ["customer"] : undefined,
          },
        });
        const subs: any[] = res.body?.Subscriptions ?? [];
        return ok({ subscriptions: subs, returned: subs.length, links: res.body?._links ?? null, rateLimit: rateLimit(res.headers) });
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    "twikey_get_subscription",
    {
      title: "Get one subscription",
      description:
        "Returns one subscription by mandate number and subscription reference: state, amount, message, recurrence, start, last and next run dates, " +
        "runs so far, stopAfter and plan. Use it when you already know the reference. Rate limited.",
      inputSchema: {
        mandate_number: z.string().min(1).max(35).describe("Mandate reference (mndtId) the subscription runs on"),
        reference: z.string().min(1).describe("The subscription's unique reference on that mandate"),
      },
      annotations: READ_ONLY,
    },
    async (a) => {
      try {
        const res = await twikey.request(
          "GET",
          `/creditor/subscription/${encodeURIComponent(a.mandate_number)}/${encodeURIComponent(a.reference)}`,
          { query: { include: ["customer"] } },
        );
        return ok({ subscription: res.body, rateLimit: rateLimit(res.headers) });
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    "twikey_list_collections",
    {
      title: "List collection batches",
      description:
        "Returns the direct debit batches (collections) Twikey generated for the bank, 50 per page: id, payment information id (pmtinfid), template id (ct), " +
        "number of transactions (tx), total amount, status (sent, archived, cancelled), requested collection date, generation date and progress. " +
        "Use it for \"what did we send to the bank this week, and for how much\". Rate limited.",
      inputSchema: {
        status: z.enum(["sent", "archived", "cancelled"]).optional(),
        generated: isoDate.optional().describe("Batches created on this date (YYYY-MM-DD)"),
        requested_collection_date: isoDate.optional().describe("Batches with this requested collection date (YYYY-MM-DD)"),
        from: isoDate.optional().describe("Batches created from this date, inclusive (YYYY-MM-DD)"),
        until: isoDate.optional().describe("Batches created until this date, exclusive (YYYY-MM-DD). Default today."),
        template_id: z.number().int().optional().describe("Profile / template id (ct)"),
        page: z.number().int().min(0).optional().describe("Page number, starting at 0"),
      },
      annotations: READ_ONLY,
    },
    async (a) => {
      try {
        const res = await twikey.request("GET", "/creditor/collect/query", {
          query: {
            status: a.status,
            generated: a.generated,
            reqcolldt: a.requested_collection_date,
            from: a.from,
            until: a.until,
            ct: a.template_id,
            page: a.page,
          },
        });
        const collections: any[] = res.body?.collections ?? [];
        const total = Math.round(collections.reduce((s, c) => s + (Number(c?.amount) || 0), 0) * 100) / 100;
        return ok({
          collections,
          returned: collections.length,
          totalAmount: total,
          links: res.body?._links ?? null,
          rateLimit: rateLimit(res.headers),
        });
      } catch (e) {
        return fail(e);
      }
    },
  );

  // ===================== FEED TOOLS (TWIKEY_ENABLE_FEEDS=1) =====================
  // A feed hands out what changed since the previous read with the same API key. Reading it moves that position,
  // so these tools exist only when the operator confirmed the key is not shared with another integration.

  if (twikey.config.enableFeeds) {
    const feedHeaders = (resume_after?: string) => ({ "X-RESUME-AFTER": resume_after });
    const FEED_WARNING =
      " Feed: this moves the feed position of the API key, so another system reading feeds with the same key would miss these changes. " +
      "Keep calling until nothing comes back.";

    server.registerTool(
      "twikey_read_mandate_feed",
      {
        title: "Read the mandate feed",
        description:
          "Returns the mandates that were signed, updated or cancelled since the previous read: event type, time, mandate number, reason and who initiated it, " +
          "plus the full mandate (debtor, IBAN, attributes) for new and updated ones. Use it for \"which mandates were signed or cancelled recently\"." +
          FEED_WARNING,
        inputSchema: {
          resume_after: resumeAfter,
          types: z
            .array(z.enum(["CORE", "B2B", "CREDITCARD", "CONTRACT", "IDENT"]))
            .optional()
            .describe("Contract types to include (X-TYPES header). Default CORE, B2B and CREDITCARD."),
        },
        annotations: FEED,
      },
      async (a) => {
        try {
          const res = await twikey.request("GET", "/creditor/mandate", {
            query: { include: ["mandate", "person", "signature", "plan", "cancelled_mandate"] },
            headers: { ...feedHeaders(a.resume_after), "X-TYPES": a.types?.length ? a.types.join(",") : undefined },
          });
          const messages: any[] = res.body?.Messages ?? [];
          return ok(feedResult("events", messages.map(normalizeMandateEvent), res.headers));
        } catch (e) {
          return fail(e);
        }
      },
    );

    server.registerTool(
      "twikey_read_transaction_feed",
      {
        title: "Read the transaction feed",
        description:
          "Returns the transactions that got bank feedback since the previous read: id, mandate number, amount, message, reference, state (PAID or ERROR), " +
          "final flag (ERROR with final true needs manual action), bank error code and text, booked date, collection batch, dunning steps taken and the dunning payment link. " +
          "Use it for \"which direct debits were paid or bounced since last time\"." +
          FEED_WARNING,
        inputSchema: { resume_after: resumeAfter },
        annotations: FEED,
      },
      async (a) => {
        try {
          const res = await twikey.request("GET", "/creditor/transaction", {
            query: { include: ["collection", "lastupdate", "action", "link", "stage", "seq"] },
            headers: feedHeaders(a.resume_after),
          });
          const entries: any[] = res.body?.Entries ?? [];
          return ok({ ...feedResult("transactions", entries, res.headers), byState: summarizeTransactions(entries) });
        } catch (e) {
          return fail(e);
        }
      },
    );

    server.registerTool(
      "twikey_read_invoice_feed",
      {
        title: "Read the invoice feed",
        description:
          "Returns the invoices whose state changed since the previous read, in their latest state: id, number, title, remittance, amount, date, due date, " +
          "state (BOOKED, PENDING, PAID, EXPIRED, ARCHIVED), payment URL, payment attempts, reminder level and customer. " +
          "Use it for \"which invoices were paid or expired since last time\"." +
          FEED_WARNING,
        inputSchema: { resume_after: resumeAfter },
        annotations: FEED,
      },
      async (a) => {
        try {
          const res = await twikey.request("GET", "/creditor/invoice", {
            query: { include: ["lastpayment", "meta", "customer"] },
            headers: feedHeaders(a.resume_after),
          });
          return ok(feedResult("invoices", res.body?.Invoices ?? [], res.headers));
        } catch (e) {
          return fail(e);
        }
      },
    );

    server.registerTool(
      "twikey_read_invoice_payment_feed",
      {
        title: "Read the invoice payment feed",
        description:
          "Returns payment events on invoices since the previous read: event type (payment, payment_failure, refund, refund_failure), time, amount, currency, " +
          "the invoice (id, number, your reference), the gateway (bank or PSP) and details such as source (direct_debit, card, bank_transfer, payment_link, manual), " +
          "mandate number and error category. Use it for cash reconciliation of invoices. Payment plans are not in this feed." +
          FEED_WARNING,
        inputSchema: { resume_after: resumeAfter },
        annotations: FEED,
      },
      async (a) => {
        try {
          const res = await twikey.request("GET", "/creditor/invoice/payment/feed", { headers: feedHeaders(a.resume_after) });
          return ok(feedResult("payments", res.body?.Payments ?? [], res.headers));
        } catch (e) {
          return fail(e);
        }
      },
    );

    server.registerTool(
      "twikey_read_payment_link_feed",
      {
        title: "Read the payment link feed",
        description:
          "Returns the payment links that changed since the previous read: id, amount, title (msg), reference, state, customer, linked invoice or transaction, " +
          "payment method and times. Only paid links are returned unless include_unpaid is true. Use it for \"which payment links were paid since last time\"." +
          FEED_WARNING,
        inputSchema: {
          resume_after: resumeAfter,
          include_unpaid: z.boolean().optional().describe("Also return updates that are not payments (created, started, declined, expired). Default false."),
        },
        annotations: FEED,
      },
      async (a) => {
        try {
          const res = await twikey.request("GET", "/creditor/payment/link/feed", {
            query: { all: a.include_unpaid ? true : undefined, include: ["customer", "meta", "time", "refunds"] },
            headers: feedHeaders(a.resume_after),
          });
          // The reference shows a bare array without includes and an object with "links" when customer/meta/time are sideloaded.
          // The official Python client reads "Links" on the status call, so that spelling is accepted too.
          const links: any[] = Array.isArray(res.body) ? res.body : (res.body?.links ?? res.body?.Links ?? []);
          return ok(feedResult("paymentLinks", links, res.headers));
        } catch (e) {
          return fail(e);
        }
      },
    );
  }

  // ===================== WRITE TOOLS (TWIKEY_ALLOW_WRITE=1) =====================

  if (twikey.config.allowWrite) {
    const idempotencyKey = z
      .string()
      .max(64)
      .optional()
      .describe("Idempotency-Key header. Reuse the same value when you retry the same request so it cannot be created twice. A random one is used when empty.");

    server.registerTool(
      "twikey_create_mandate_invite",
      {
        title: "Invite a customer to sign a mandate",
        description:
          "Writes: prepares an unsigned mandate for a customer and returns its mandate number, the signing URL and its short key. " +
          "Nothing is collected until the customer signs. With send_invite Twikey itself emails (or posts a letter to) the customer, so that sends to a third party. " +
          "With check_existing an existing collectable mandate is returned instead of a new invite.",
        inputSchema: {
          template_id: z.number().int().describe("Profile / template id (ct) the mandate is based on. Found in Twikey under Settings > Profiles."),
          customer_number: z.string().max(50).optional().describe("Your customer number (strongly advised)"),
          email: z.string().max(70).optional(),
          firstname: z.string().max(50).optional(),
          lastname: z.string().max(50).optional(),
          company_name: z.string().max(140).optional().describe("Required for B2B profiles"),
          enterprise_number: z.string().max(50).optional().describe("Enterprise number (coc), e.g. the KBO/BCE number 0123456749"),
          vat_number: z.string().max(50).optional().describe("VAT number, e.g. BE0123456749"),
          language: language.optional(),
          mobile: z.string().max(50).optional().describe("International format, e.g. +32499123445"),
          address: z.string().max(70).optional().describe("Street and number. Twikey needs address, city, zip and country together."),
          city: z.string().max(50).optional(),
          zip: z.string().max(12).optional(),
          country: z.string().length(2).optional().describe("ISO country code, e.g. BE"),
          iban: z.string().max(35).optional(),
          bic: z.string().max(11).optional().describe("Only needed when Twikey cannot derive it from the IBAN"),
          mandate_number: z.string().max(34).optional().describe("Your own mandate number, when the template does not generate one"),
          contract_number: z.string().max(35).optional(),
          check_existing: z.boolean().optional().describe("When true and a collectable mandate already exists for this customer and template, return that one instead of a new invite."),
          reminder_days: z.number().int().min(1).optional().describe("Send a reminder when not signed after this many days"),
          send_invite: z
            .enum(["email", "letter", "letterWithMandate"])
            .optional()
            .describe("Let Twikey send the invite itself: by email, by letter, or by letter including the mandate. Leave empty to only get the URL."),
        },
        annotations: WRITE,
      },
      async (a) => {
        try {
          const res = await twikey.request("POST", "/creditor/invite", {
            form: {
              ct: a.template_id,
              l: a.language,
              iban: a.iban?.replace(/\s+/g, ""),
              bic: a.bic,
              mandateNumber: a.mandate_number,
              customerNumber: a.customer_number,
              email: a.email,
              lastname: a.lastname,
              firstname: a.firstname,
              mobile: a.mobile,
              address: a.address,
              city: a.city,
              zip: a.zip,
              country: a.country,
              companyName: a.company_name,
              coc: a.enterprise_number,
              vatno: a.vat_number,
              contractNumber: a.contract_number,
              check: a.check_existing ? true : undefined,
              reminderDays: a.reminder_days,
              sendInvite: a.send_invite === "email" ? true : a.send_invite,
            },
          });
          return ok({ invite: res.body, inviteSentByTwikey: a.send_invite ?? null });
        } catch (e) {
          return fail(e);
        }
      },
    );

    server.registerTool(
      "twikey_cancel_mandate",
      {
        title: "Cancel a mandate",
        description:
          "Writes: cancels a mandate for good. No new direct debits can be collected on it afterwards and the customer has to sign a new mandate to pay by direct debit again. " +
          "The cancellation can be forwarded to the customer's bank. With notify_customer Twikey emails the customer. Confirm with the user before calling.",
        inputSchema: {
          mandate_number: z.string().min(1).max(35).describe("Mandate reference (mndtId)"),
          reason: z.string().min(1).max(200).describe("Reason of cancellation, stored on the mandate"),
          notify_customer: z.boolean().optional().describe("Email the customer about the cancellation. Default false."),
        },
        annotations: WRITE_DESTRUCTIVE,
      },
      async (a) => {
        try {
          const res = await twikey.request("DELETE", "/creditor/mandate", {
            query: { mndtId: a.mandate_number, rsn: a.reason, notify: a.notify_customer ? true : undefined },
          });
          return ok({ cancelled: true, mandateNumber: a.mandate_number, httpStatus: res.status, response: res.body });
        } catch (e) {
          return fail(e);
        }
      },
    );

    server.registerTool(
      "twikey_create_transaction",
      {
        title: "Create a direct debit transaction",
        description:
          "Writes: money movement. Adds a direct debit transaction on a signed mandate; Twikey sends it to the bank with the next collection " +
          "(automatically or when someone triggers the collection) and the amount is then debited from the customer's account. " +
          "Returns the created transaction with its id. Confirm mandate, amount and message with the user before calling.",
        inputSchema: {
          mandate_number: z.string().min(1).max(35).describe("Mandate reference (mndtId) to debit"),
          amount: amount,
          message: z
            .string()
            .min(1)
            .max(140)
            .describe("Text on the customer's bank statement. SEPA characters only. In Belgium a 12-digit value with a valid checksum is treated as a structured message (OGM)."),
          reference: z.string().optional().describe("Your own reference (ref), e.g. the invoice number"),
          date: isoDate.optional().describe("Transaction date. Default now."),
          requested_collection_date: isoDate.optional().describe("Date to debit on (reqcolldt). Default as soon as possible."),
          place: z.string().optional(),
          idempotency_key: idempotencyKey,
        },
        annotations: WRITE,
      },
      async (a) => {
        try {
          if (a.amount <= 0) throw new Error("amount must be greater than 0.");
          const res = await twikey.request("POST", "/creditor/transaction", {
            headers: { "Idempotency-Key": a.idempotency_key ?? crypto.randomUUID() },
            form: {
              mndtId: a.mandate_number,
              amount: a.amount,
              message: a.message,
              ref: a.reference,
              date: a.date,
              reqcolldt: a.requested_collection_date,
              place: a.place,
            },
          });
          const entries: any[] = res.body?.Entries ?? [];
          return ok({ created: entries.length > 0, transaction: entries[0] ?? null, response: entries.length ? undefined : res.body });
        } catch (e) {
          return fail(e);
        }
      },
    );

    const customerShape = z.object({
      customerNumber: z.string().max(50).optional(),
      email: z.string().max(70).optional(),
      firstname: z.string().max(50).optional(),
      lastname: z.string().max(50).optional(),
      companyName: z.string().max(140).optional(),
      coc: z.string().max(50).optional().describe("Enterprise number (KBO/BCE)"),
      vatno: z.string().max(50).optional().describe("VAT number"),
      l: z.string().max(2).optional().describe("Customer language, e.g. nl or fr"),
      address: z.string().max(70).optional(),
      city: z.string().max(50).optional(),
      zip: z.string().max(50).optional(),
      country: z.string().length(2).optional(),
      mobile: z.string().max(50).optional(),
      peppol: z.string().max(50).optional().describe("Peppol address, e.g. 9925:BE0123456749"),
    });
    const lineShape = z.object({
      code: z.string().optional(),
      description: z.string(),
      quantity: z.number(),
      uom: z.string().max(3).optional().describe("Unit of measure code. Default C62 (one)."),
      unitprice: z.number().min(0),
      vatrate: z.number().min(0).max(100).describe("VAT rate in percent, e.g. 21, 12, 6 or 0"),
      vatcode: z.string().optional().describe("Peppol VAT category code. Default S (standard). Others: Z, E, AE, K, G, O."),
      discount: z.number().min(0).optional(),
    });

    server.registerTool(
      "twikey_create_invoice",
      {
        title: "Create an invoice",
        description:
          "Writes: money movement possible. Registers an invoice (or a credit note, with a negative amount) in Twikey and returns its id, state and payment URL. " +
          "When the customer has an active mandate Twikey collects the invoice by direct debit automatically unless manual is true. " +
          "Depending on the account settings Twikey may also send the invoice to the customer. " +
          "If the invoice number already exists Twikey returns the existing invoice. Confirm number, customer, amount and dates with the user before calling.",
        inputSchema: {
          number: z.string().min(1).max(50).describe("Invoice number"),
          amount: z.number().describe("Total amount in EUR including VAT. Negative for a credit note."),
          date: isoDate.describe("Invoice date (YYYY-MM-DD)"),
          due_date: isoDate.describe("Due date (YYYY-MM-DD)"),
          title: z.string().max(140).optional().describe("Message to the customer; generated from the number when empty"),
          remittance: z
            .string()
            .max(140)
            .optional()
            .describe("Payment reference. In Belgium a 12-digit value with a valid checksum is treated as a structured message (OGM)."),
          reference: z.string().optional().describe("Your internal reference (ref)"),
          template_id: z.number().int().optional().describe("Profile / template id (ct). Default: the customer's or the account default."),
          locale: language.optional().describe("Language of the invoice"),
          customer_number: z.string().optional().describe("Existing customer by customer number (customerByRef)"),
          customer_mandate_number: z.string().optional().describe("Existing customer by mandate number (customerByDocument)"),
          customer: customerShape.optional().describe("Customer details; needs customerNumber or email. Use when the customer may not exist yet."),
          manual: z.boolean().optional().describe("true = do not collect automatically by direct debit"),
          related_invoice_number: z.string().optional().describe("For a credit note: the invoice number it credits"),
          po_number: z.string().optional().describe("The buyer's purchase order number"),
          email: z.string().max(70).optional().describe("Send this one invoice to a different email address"),
          pdf_url: z.string().url().optional().describe("Direct URL of the invoice PDF; Twikey downloads it"),
          lines: z.array(lineShape).optional().describe("Invoice lines. Needed for a valid Peppol / UBL invoice. Their total must match amount."),
        },
        annotations: WRITE,
      },
      async (a) => {
        try {
          const refs = [a.customer_number, a.customer_mandate_number, a.customer].filter((x) => x !== undefined);
          if (refs.length !== 1) throw new Error("Give exactly one of customer_number, customer_mandate_number or customer.");
          if (a.customer && !a.customer.customerNumber && !a.customer.email) throw new Error("customer needs customerNumber or email.");
          const body: Record<string, unknown> = {
            number: a.number,
            title: a.title,
            remittance: a.remittance,
            ref: a.reference,
            ct: a.template_id,
            amount: a.amount,
            date: a.date,
            duedate: a.due_date,
            locale: a.locale,
            customer: a.customer,
            customerByRef: a.customer_number,
            customerByDocument: a.customer_mandate_number,
            manual: a.manual,
            relatedInvoiceNumber: a.related_invoice_number,
            poNumber: a.po_number,
            email: a.email,
            pdfUrl: a.pdf_url,
            lines: a.lines,
          };
          for (const k of Object.keys(body)) if (body[k] === undefined) delete body[k];
          const res = await twikey.request("POST", "/creditor/invoice", { json: body });
          return ok({ invoice: res.body });
        } catch (e) {
          return fail(e);
        }
      },
    );

    server.registerTool(
      "twikey_send_invoice_action",
      {
        title: "Send, remind or re-offer an invoice",
        description:
          "Writes: sends to the customer or prepares a new debit. Runs one action on an existing invoice: send it (by the customer's preferred channel, email, SMS, Peppol or letter), " +
          "send a reminder (email or SMS; each email reminder raises the reminder level, 1 to 4), or reoffer = create a new direct debit transaction for it on the customer's mandate. " +
          "Returns confirmation only. Refunds and payment plans are not available through this tool. Confirm with the user before calling.",
        inputSchema: {
          invoice_id: z.string().min(1).describe("Invoice UUID (the id from twikey_get_invoice)"),
          action: z
            .enum(["send", "email", "sms", "peppol", "letter", "reminder", "smsreminder", "reoffer"])
            .describe("send = customer's delivery preference (falls back to the account default); letter = paper mail; reoffer = new direct debit transaction, still to be sent with the next collection"),
        },
        annotations: WRITE,
      },
      async (a) => {
        try {
          const res = await twikey.request("POST", `/creditor/invoice/${encodeURIComponent(a.invoice_id)}/action`, { form: { type: a.action } });
          return ok({ done: true, invoiceId: a.invoice_id, action: a.action, httpStatus: res.status });
        } catch (e) {
          return fail(e);
        }
      },
    );

    server.registerTool(
      "twikey_create_payment_link",
      {
        title: "Create a payment link",
        description:
          "Writes: creates a one-off payment link (Bancontact, cards, iDEAL | Wero and other methods of the connected payment provider) and returns its id, amount and URL. " +
          "The customer pays when they open the URL. With send_invite Twikey itself emails or texts the link to the customer, so that sends to a third party. " +
          "Can be tied to an open invoice (invoice_number) or to a failed direct debit (transaction_reference); paying the link then marks that item as paid.",
        inputSchema: {
          title: z.string().min(1).max(140).describe("Message the customer sees on the payment page and bank statement"),
          amount: amount,
          remittance: z.string().optional().describe("Payment reference for reconciliation; the title is used when empty"),
          customer_number: z.string().max(50).optional().describe("Your customer number (strongly advised)"),
          email: z.string().max(70).optional().describe("Customer email. Needed for send_invite."),
          firstname: z.string().max(50).optional(),
          lastname: z.string().max(50).optional(),
          company_name: z.string().max(140).optional(),
          enterprise_number: z.string().max(50).optional().describe("Enterprise number (coc)"),
          language: language.optional(),
          mobile: z.string().max(50).optional().describe("Needed, together with email, for send_invite = sms"),
          template_id: z.number().int().optional().describe("Profile / template id (ct)"),
          redirect_url: z.string().url().optional().describe("Where the customer lands after paying (http or https)"),
          expiry: isoDate.optional().describe("Last day the link can be paid"),
          invoice_number: z.string().optional().describe("Pay this booked or expired invoice (full or partial amount)"),
          transaction_reference: z.string().optional().describe("Reference (ref) of a failed direct debit transaction to pay through this link (txref)"),
          method: z
            .enum(["bancontact", "mastercard", "visa", "american_express", "inghomepay", "kbc", "belfius", "paypal", "googlepay", "applepay", "banktrans", "paybybank"])
            .optional()
            .describe("Skip the method choice and go straight to this method"),
          send_invite: z.enum(["email", "sms"]).optional().describe("Let Twikey send the link itself. Leave empty to only get the URL."),
          idempotency_key: idempotencyKey,
        },
        annotations: WRITE,
      },
      async (a) => {
        try {
          if (a.amount <= 0) throw new Error("amount must be greater than 0.");
          if (!a.customer_number && !a.email && !a.lastname && !a.company_name) {
            throw new Error("Give at least a customer_number, an email or a name.");
          }
          if (a.send_invite && !a.email) throw new Error("send_invite needs the customer's email.");
          if (a.send_invite === "sms" && !a.mobile) throw new Error("send_invite = sms needs the customer's mobile number.");
          const res = await twikey.request("POST", "/creditor/payment/link", {
            headers: { "Idempotency-Key": a.idempotency_key ?? crypto.randomUUID() },
            form: {
              customerNumber: a.customer_number,
              email: a.email,
              lastname: a.lastname,
              firstname: a.firstname,
              companyName: a.company_name,
              coc: a.enterprise_number,
              l: a.language,
              mobile: a.mobile,
              ct: a.template_id,
              title: a.title,
              remittance: a.remittance,
              amount: a.amount,
              redirectUrl: a.redirect_url,
              expiry: a.expiry,
              invoice: a.invoice_number,
              txref: a.transaction_reference,
              method: a.method,
              sendInvite: a.send_invite,
            },
          });
          return ok({ paymentLink: res.body, inviteSentByTwikey: a.send_invite ?? null });
        } catch (e) {
          return fail(e);
        }
      },
    );
  }
}
