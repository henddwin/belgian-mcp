// Tool definitions. Every endpoint used here is documented at https://documentation.myponto.com/api
// (custom integrations: https://documentation.myponto.com/developers/custom-integrations).
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { Json, PontoClient } from "./client.js";

export interface ToolOptions {
  allowWrite: boolean;
  /** today's date as YYYY-MM-DD (Europe/Brussels), injectable for tests */
  today?: () => string;
}

export interface ToolSpec {
  name: string;
  write: boolean;
  summary: string;
}

const LOOKUP_TTL = 10 * 60_000;
const DAY_MS = 86_400_000;

// ---------- small helpers ----------

function ok(result: unknown) {
  return { content: [{ type: "text" as const, text: JSON.stringify(result, null, 1) }] };
}

function fail(e: unknown) {
  return { isError: true, content: [{ type: "text" as const, text: e instanceof Error ? e.message : String(e) }] };
}

const brusselsDate = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Brussels" });

function brusselsToday(): string {
  return brusselsDate.format(new Date());
}

/** ISO date-time -> calendar date in Belgium (YYYY-MM-DD). Banks send midnight in either UTC or local time. */
export function localDate(iso?: string | null): string | undefined {
  if (!iso) return undefined;
  const t = Date.parse(iso);
  return Number.isFinite(t) ? brusselsDate.format(new Date(t)) : undefined;
}

function daysBetween(fromDate: string, toDate: string): number {
  return Math.round((Date.parse(toDate) - Date.parse(fromDate)) / DAY_MS);
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function clean<T extends Json>(o: T): T {
  for (const k of Object.keys(o)) {
    const v = o[k];
    if (v === undefined || v === null || v === "" || (Array.isArray(v) && v.length === 0)) delete o[k];
  }
  return o;
}

export function normaliseIban(s: string): string {
  return s.replace(/[\s.-]/g, "").toUpperCase();
}

/** ISO 13616 mod-97 check. */
export function isValidIban(input: string): boolean {
  const iban = normaliseIban(input);
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{10,30}$/.test(iban)) return false;
  const rearranged = iban.slice(4) + iban.slice(0, 4);
  let rest = 0;
  for (const ch of rearranged) {
    const v = ch >= "A" ? String(ch.charCodeAt(0) - 55) : ch;
    for (const d of v) rest = (rest * 10 + Number(d)) % 97;
  }
  return rest === 1;
}

/** The 12 digits of a Belgian structured communication (OGM/VCS), or undefined when the text is not one. */
export function ogmDigits(s?: string | null): string | undefined {
  if (!s) return undefined;
  const d = s.replace(/[\s+*/.-]/g, "");
  return /^\d{12}$/.test(d) ? d : undefined;
}

/** Mod-97 check: the last 2 digits equal the first 10 modulo 97 (97 when the remainder is 0). */
export function isValidOgm(digits: string): boolean {
  if (!/^\d{12}$/.test(digits)) return false;
  const check = Number(digits.slice(0, 10)) % 97 || 97;
  return check === Number(digits.slice(10));
}

export function formatOgm(digits: string): string {
  return `+++${digits.slice(0, 3)}/${digits.slice(3, 7)}/${digits.slice(7)}+++`;
}

// ---------- slim mappers (keep answers small; full records via the get_* tools) ----------

function slimAccount(a: Json, bankNames?: Map<string, string>, today?: string) {
  const at = a.attributes ?? {};
  const sync = a.meta?.latestSynchronization?.attributes;
  const bankId = a.relationships?.financialInstitution?.data?.id;
  const expires = localDate(at.authorizationExpirationExpectedAt);
  return clean({
    id: a.id,
    reference: at.reference,
    reference_type: at.referenceType,
    holder_name: at.holderName,
    description: at.description,
    product: at.product,
    subtype: at.subtype,
    currency: at.currency,
    current_balance: at.currentBalance,
    available_balance: at.availableBalance,
    balance_reference_date: at.currentBalanceReferenceDate,
    financial_institution_id: bankId,
    financial_institution: bankId ? bankNames?.get(bankId) : undefined,
    synchronized_at: a.meta?.synchronizedAt,
    latest_synchronization: sync
      ? clean({ subtype: sync.subtype, status: sync.status, errors: sync.errors, updated_at: sync.updatedAt })
      : undefined,
    authorized_at: at.authorizedAt,
    authorization_expires_at: at.authorizationExpirationExpectedAt,
    days_until_authorization_expires: expires && today ? daysBetween(today, expires) : undefined,
    availability: a.meta?.availability,
    deprecated: at.deprecated || undefined,
  });
}

export interface SlimTransaction {
  id: string;
  account_id?: string;
  date?: string;
  value_date?: string;
  amount: number;
  currency?: string;
  counterpart_name?: string;
  counterpart_reference?: string;
  remittance_information?: string;
  remittance_information_type?: string;
  structured_communication?: string;
  description?: string;
  additional_information?: string;
  [k: string]: unknown;
}

function slimTransaction(t: Json, accountId?: string): SlimTransaction {
  const at = t.attributes ?? {};
  const ogm = at.remittanceInformationType === "structured" ? ogmDigits(at.remittanceInformation) : undefined;
  return clean({
    id: t.id,
    account_id: t.relationships?.account?.data?.id ?? accountId,
    date: localDate(at.executionDate) ?? localDate(at.valueDate),
    value_date: localDate(at.valueDate),
    amount: at.amount,
    currency: at.currency,
    counterpart_name: at.counterpartName,
    counterpart_reference: at.counterpartReference,
    remittance_information: at.remittanceInformation,
    remittance_information_type: at.remittanceInformationType,
    structured_communication: ogm ? formatOgm(ogm) : undefined,
    description: at.description,
    additional_information: at.additionalInformation,
    bank_transaction_code: at.bankTransactionCode,
    proprietary_bank_transaction_code: at.proprietaryBankTransactionCode,
    purpose_code: at.purposeCode,
    end_to_end_id: at.endToEndId,
    mandate_id: at.mandateId,
    creditor_id: at.creditorId,
    fee: at.fee,
    card_reference: at.cardReference,
    internal_reference: at.internalReference,
  }) as SlimTransaction;
}

function slimBank(f: Json) {
  const at = f.attributes ?? {};
  return clean({
    id: f.id,
    name: at.name,
    bic: at.bic,
    country: at.country,
    status: at.status,
    payments_enabled: at.paymentsEnabled,
    bulk_payments_enabled: at.bulkPaymentsEnabled,
    future_dated_payments_allowed: at.futureDatedPaymentsAllowed,
    payments_product_types: at.paymentsProductTypes,
    bulk_payments_product_types: at.bulkPaymentsProductTypes,
    time_zone: at.timeZone,
    maintenance_type: at.maintenanceType,
    maintenance_from: at.maintenanceFrom,
    maintenance_to: at.maintenanceTo,
    shared_brand_name: at.sharedBrandName,
    deprecated: at.deprecated || undefined,
  });
}

function slimSync(s: Json) {
  const at = s.attributes ?? {};
  return clean({
    id: s.id,
    status: at.status,
    subtype: at.subtype,
    account_id: at.resourceId,
    errors: at.errors,
    created_at: at.createdAt,
    updated_at: at.updatedAt,
  });
}

function slimPayment(p: Json) {
  return clean({ id: p.id, type: p.type, ...(p.attributes ?? {}), redirect_link: p.links?.redirect });
}

// ---------- transaction filters ----------

export interface TxFilter {
  from?: string;
  to?: string;
  direction?: "in" | "out";
  min_amount?: number;
  max_amount?: number;
  text?: string;
  counterpart_reference?: string;
  structured_communication?: string;
}

function fold(s: unknown): string {
  return String(s ?? "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase();
}

export function matchesFilter(t: SlimTransaction, f: TxFilter): boolean {
  if (f.from && (!t.date || t.date < f.from)) return false;
  if (f.to && (!t.date || t.date > f.to)) return false;
  if (f.direction === "in" && !(t.amount > 0)) return false;
  if (f.direction === "out" && !(t.amount < 0)) return false;
  const abs = Math.abs(t.amount ?? 0);
  if (f.min_amount !== undefined && abs < f.min_amount) return false;
  if (f.max_amount !== undefined && abs > f.max_amount) return false;
  if (f.counterpart_reference) {
    if (normaliseIban(String(t.counterpart_reference ?? "")) !== normaliseIban(f.counterpart_reference)) return false;
  }
  if (f.structured_communication) {
    const wanted = ogmDigits(f.structured_communication);
    // banks deliver the reference with or without +++ and slashes, sometimes inside free text
    const have = String(t.remittance_information ?? "").replace(/[\s+*/.-]/g, "");
    if (!wanted || !have.includes(wanted)) return false;
  }
  if (f.text) {
    const hay = fold(
      [t.counterpart_name, t.counterpart_reference, t.remittance_information, t.description, t.additional_information].join(" | "),
    );
    for (const word of fold(f.text).split(/\s+/).filter(Boolean)) if (!hay.includes(word)) return false;
  }
  return true;
}

// ---------- shared schemas ----------

const uuid = z
  .string()
  .regex(/^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/, "Expected a Ponto id (UUID)");
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD");
const limit = (def: number, max: number) =>
  z.number().int().min(1).max(max).optional().describe(`Max results to return (default ${def}, max ${max})`);
const maxScan = z
  .number()
  .int()
  .min(1)
  .max(5000)
  .optional()
  .describe("Max transactions to read per account before stopping (default 1000, max 5000). The API has no date filter, so old periods need a higher value.");

// character set Ponto documents for names, remittance information and end-to-end ids
const SAFE = /^[a-zA-Z0-9/\-?:().,'+ ]*$/;
const safeText = (max: number, what: string) =>
  z
    .string()
    .min(1)
    .max(max)
    .regex(SAFE, `${what}: only letters without accents, digits, spaces and / - ? : ( ) . , ' + are accepted by the banks`);

const txFilterShape = {
  from: date.optional().describe("First booking date to include, YYYY-MM-DD (Belgian calendar date)"),
  to: date.optional().describe("Last booking date to include, YYYY-MM-DD"),
  direction: z.enum(["in", "out"]).optional().describe("in = money received (amount > 0), out = money paid (amount < 0)"),
  min_amount: z.number().min(0).optional().describe("Smallest absolute amount"),
  max_amount: z.number().min(0).optional().describe("Largest absolute amount"),
  text: z
    .string()
    .optional()
    .describe("Words that must all appear in the counterpart name, counterpart account, remittance information or description (case and accents ignored)"),
  counterpart_reference: z.string().optional().describe("Exact counterpart account, normally an IBAN; spaces are ignored"),
  structured_communication: z
    .string()
    .optional()
    .describe("Belgian structured communication (OGM/VCS), with or without +++ and slashes, e.g. +++090/9337/55493+++"),
};

const paymentShape = {
  amount: z.number().positive().describe("Amount in EUR, e.g. 59 or 1250.5"),
  creditor_name: safeText(60, "creditor_name").describe("Name of the payee (max 60 characters)"),
  creditor_iban: z.string().describe("IBAN of the payee"),
  creditor_bic: z.string().optional().describe("BIC of the payee's bank (optional)"),
  remittance_information: safeText(140, "remittance_information")
    .optional()
    .describe("Communication. For a Belgian structured communication pass the 12 digits and set remittance_information_type to structured"),
  remittance_information_type: z.enum(["structured", "unstructured"]).optional().describe("Default unstructured"),
  end_to_end_id: safeText(35, "end_to_end_id").optional().describe("Your own reference, passed on unchanged to the payee (max 35 characters)"),
};

type PaymentInput = z.infer<z.ZodObject<typeof paymentShape>>;

function paymentAttributes(p: PaymentInput): Json {
  if (!isValidIban(p.creditor_iban)) throw new Error(`creditor_iban ${p.creditor_iban} is not a valid IBAN (mod-97 check failed).`);
  let remittance = p.remittance_information;
  if (p.remittance_information_type === "structured") {
    const digits = ogmDigits(remittance);
    if (!digits || !isValidOgm(digits)) {
      throw new Error("remittance_information is not a valid Belgian structured communication (12 digits, mod-97 check).");
    }
    remittance = digits;
  }
  return clean({
    currency: "EUR",
    amount: p.amount,
    creditorName: p.creditor_name,
    creditorAccountReference: normaliseIban(p.creditor_iban),
    creditorAccountReferenceType: "IBAN",
    creditorAgent: p.creditor_bic,
    creditorAgentType: p.creditor_bic ? "BIC" : undefined,
    remittanceInformation: remittance,
    remittanceInformationType: remittance ? (p.remittance_information_type ?? "unstructured") : undefined,
    endToEndId: p.end_to_end_id,
  });
}

// ---------- registration ----------

export const TOOL_SPECS: ToolSpec[] = [];

type Hints = { destructive?: boolean };

export function registerTools(server: McpServer, client: PontoClient, opts: ToolOptions): string[] {
  const today = opts.today ?? brusselsToday;
  const registered: string[] = [];

  function tool<S extends z.ZodRawShape>(
    name: string,
    write: boolean,
    summary: string,
    description: string,
    shape: S,
    handler: (args: z.infer<z.ZodObject<S>>) => Promise<unknown>,
    hints: Hints = {},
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
          ? { readOnlyHint: false, destructiveHint: Boolean(hints.destructive), openWorldHint: true }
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

  // ----- shared lookups -----

  const bankName = (id: string) =>
    client.cached(`bank:${id}`, LOOKUP_TTL, async () => {
      const res = await client.get(`/financial-institutions/${id}`);
      return String(res?.data?.attributes?.name ?? "");
    });

  const bankNamesFor = async (accounts: Json[]) => {
    const ids = [...new Set(accounts.map((a) => a.relationships?.financialInstitution?.data?.id).filter(Boolean))] as string[];
    const names = await Promise.all(ids.map((id) => bankName(id)));
    return new Map(ids.map((id, i) => [id, names[i]]));
  };

  const allAccounts = async () => (await client.list("/accounts", 500)).items;

  /**
   * Read transactions of one account, newest page first as the API returns them, keeping those that match.
   * The API has no date filter. We stop early only when the dates seen so far were in descending order and a
   * whole page is older than `from`; otherwise we read until `scanLimit`.
   */
  async function scan(accountId: string, f: TxFilter, scanLimit: number, keep: number, kind: "transactions" | "pending-transactions" = "transactions") {
    const matches: SlimTransaction[] = [];
    let scanned = 0;
    let truncated = false;
    let descending = true;
    let previous: string | undefined;
    for await (const page of client.pages(`/accounts/${accountId}/${kind}`)) {
      let pageAllOlder = page.data.length > 0 && Boolean(f.from);
      for (const raw of page.data) {
        scanned++;
        const t = slimTransaction(raw, accountId);
        if (t.date && previous && t.date > previous) descending = false;
        if (t.date) previous = t.date;
        if (!(f.from && t.date && t.date < f.from)) pageAllOlder = false;
        if (matchesFilter(t, f)) matches.push(t);
      }
      if (pageAllOlder && descending) break;
      if (matches.length >= keep && !f.from) {
        truncated = Boolean(page.after) || matches.length > keep;
        break;
      }
      if (scanned >= scanLimit) {
        truncated = Boolean(page.after);
        break;
      }
    }
    return { matches, scanned, truncated };
  }

  const truncationNote = (truncated: boolean) =>
    truncated ? "Stopped before the end of the account history. Raise max_scan (or limit) to read further back." : undefined;

  // ===================== READ TOOLS =====================

  tool(
    "ponto_list_accounts",
    false,
    "All bank accounts of the integration with current and available balance, bank, last synchronization and totals per currency.",
    "Lists the bank accounts this Ponto integration may read: IBAN, holder, bank name, current and available balance, when the data was last synchronized with the bank, and when the bank authorization expires. Also returns the total balance per currency. Use first to check the connection, to answer 'how much money do we have', and to find the account id other tools need. Balances are as fresh as `synchronized_at`.",
    {},
    async () => {
      const accounts = await allAccounts();
      const names = await bankNamesFor(accounts);
      const rows = accounts.map((a) => slimAccount(a, names, today()));
      const totals: Record<string, { current_balance: number; available_balance: number; accounts: number }> = {};
      for (const r of rows) {
        const c = (r.currency as string) || "EUR";
        const t = (totals[c] ??= { current_balance: 0, available_balance: 0, accounts: 0 });
        t.current_balance = round2(t.current_balance + (Number(r.current_balance) || 0));
        t.available_balance = round2(t.available_balance + (Number(r.available_balance) || 0));
        t.accounts++;
      }
      return { count: rows.length, totals_per_currency: totals, accounts: rows };
    },
  );

  tool(
    "ponto_get_account",
    false,
    "One bank account with every field Ponto has: balances and their reference dates, authorization dates, last synchronization.",
    "Returns one bank account in full: balances with reference and change timestamps, product, holder, authorization dates, the latest synchronization with its errors, and the bank. Use when ponto_list_accounts is not detailed enough, for example to see why an account stopped synchronizing.",
    { account_id: uuid.describe("Account id from ponto_list_accounts") },
    async (a) => {
      const res = await client.get(`/accounts/${a.account_id}`);
      const names = await bankNamesFor([res.data]);
      return { ...slimAccount(res.data, names, today()), attributes: res.data?.attributes, meta: res.data?.meta };
    },
  );

  tool(
    "ponto_list_account_issues",
    false,
    "Accounts that need attention: bank authorization expired or expiring, failed synchronization, stale data, read-only or deprecated.",
    "Checks every account and returns only those with a problem: bank authorization already expired or expiring within `within_days`, latest synchronization ended in error (with the bank's error), data not synchronized for more than `stale_hours`, account read-only because of bank maintenance, or deprecated. Use before trusting balances, and to tell the user which accounts they must re-authorize in the Ponto dashboard.",
    {
      within_days: z.number().int().min(0).max(180).optional().describe("Warn when the authorization expires within this many days (default 14)"),
      stale_hours: z.number().int().min(1).max(720).optional().describe("Warn when the last synchronization is older than this (default 24)"),
    },
    async (a) => {
      const within = a.within_days ?? 14;
      const stale = a.stale_hours ?? 24;
      const accounts = await allAccounts();
      const names = await bankNamesFor(accounts);
      const now = Date.parse(`${today()}T12:00:00Z`);
      const flagged: Json[] = [];
      for (const raw of accounts) {
        const acc = slimAccount(raw, names, today());
        const issues: string[] = [];
        const days = acc.days_until_authorization_expires as number | undefined;
        if (days !== undefined && days < 0) issues.push(`Bank authorization expired ${-days} day(s) ago; re-authorize the account in the Ponto dashboard.`);
        else if (days !== undefined && days <= within) issues.push(`Bank authorization expires in ${days} day(s).`);
        const sync = raw.meta?.latestSynchronization?.attributes;
        if (sync?.status === "error") {
          const detail = (sync.errors ?? []).map((e: Json) => [e.code, e.detail].filter(Boolean).join(": ")).join("; ");
          issues.push(`Latest synchronization (${sync.subtype}) failed${detail ? `: ${detail}` : "."}`);
        }
        const syncedAt = raw.meta?.synchronizedAt ? Date.parse(raw.meta.synchronizedAt) : NaN;
        if (!Number.isFinite(syncedAt)) issues.push("Never synchronized.");
        else if (now - syncedAt > stale * 3_600_000) issues.push(`Not synchronized for ${Math.floor((now - syncedAt) / 3_600_000)} hours.`);
        if (raw.meta?.availability && raw.meta.availability !== "available") issues.push(`Availability is ${raw.meta.availability} (bank maintenance).`);
        if (raw.attributes?.deprecated) issues.push("Account is deprecated; it must be authorized again on the replacement bank connection.");
        if (issues.length) flagged.push({ ...acc, issues });
      }
      return { accounts_checked: accounts.length, accounts_with_issues: flagged.length, accounts: flagged };
    },
  );

  tool(
    "ponto_list_transactions",
    false,
    "Booked transactions of one account, newest first, filtered by date, direction, amount, text, counterpart IBAN or structured communication.",
    "Lists booked (settled) transactions of one bank account. Each line has the booking date, amount (negative = money out), counterpart name and account, remittance information (with the Belgian structured communication formatted as +++xxx/xxxx/xxxxx+++ when present) and description. Filters are applied by this server after reading, because the Ponto API only pages through the history; `scanned` and `truncated` tell you how far it read. Use for 'what came in this week', 'payments above X', or to look up one counterpart on one account.",
    { account_id: uuid.describe("Account id from ponto_list_accounts"), ...txFilterShape, limit: limit(50, 500), max_scan: maxScan },
    async (a) => {
      const keep = a.limit ?? 50;
      const { matches, scanned, truncated } = await scan(a.account_id, a, a.max_scan ?? 1000, keep);
      matches.sort((x, y) => String(y.date ?? "").localeCompare(String(x.date ?? "")));
      return {
        count: Math.min(matches.length, keep),
        matched: matches.length,
        scanned,
        truncated: truncated || matches.length > keep,
        note: truncationNote(truncated),
        transactions: matches.slice(0, keep),
      };
    },
  );

  tool(
    "ponto_search_transactions",
    false,
    "Search booked transactions across all accounts (or a chosen set) by text, counterpart IBAN, structured communication, amount or date.",
    "Searches booked transactions over every account of the integration at once and returns the matches, newest first, with the account each one belongs to. Use to answer 'did customer X pay', 'has invoice +++090/9337/55493+++ been paid', 'find the payment of 1,210.00 from last month'. Match a Belgian invoice on `structured_communication` first, then on amount and counterpart. Give at least one filter.",
    {
      account_ids: z.array(uuid).max(50).optional().describe("Only these accounts (default: all accounts)"),
      ...txFilterShape,
      limit: limit(50, 500),
      max_scan: maxScan,
    },
    async (a) => {
      const { account_ids, limit: lim, max_scan, ...f } = a;
      if (Object.values(f).every((v) => v === undefined || v === "")) {
        throw new Error("Give at least one filter (text, structured_communication, counterpart_reference, amount range, direction or dates).");
      }
      if (f.structured_communication && !ogmDigits(f.structured_communication)) {
        throw new Error("structured_communication must contain 12 digits, e.g. +++090/9337/55493+++.");
      }
      const keep = lim ?? 50;
      const ids = account_ids?.length ? account_ids : (await allAccounts()).map((x) => x.id as string);
      const all: SlimTransaction[] = [];
      const perAccount: Json[] = [];
      let truncated = false;
      for (const id of ids) {
        const r = await scan(id, f, max_scan ?? 1000, Number.MAX_SAFE_INTEGER);
        all.push(...r.matches);
        truncated ||= r.truncated;
        perAccount.push({ account_id: id, scanned: r.scanned, matched: r.matches.length, truncated: r.truncated });
      }
      all.sort((x, y) => String(y.date ?? "").localeCompare(String(x.date ?? "")));
      return {
        count: Math.min(all.length, keep),
        matched: all.length,
        truncated: truncated || all.length > keep,
        note: truncationNote(truncated),
        structured_communication_valid: f.structured_communication ? isValidOgm(ogmDigits(f.structured_communication)!) : undefined,
        accounts: perAccount,
        transactions: all.slice(0, keep),
      };
    },
  );

  tool(
    "ponto_get_transaction",
    false,
    "One booked transaction with all bank fields (codes, mandate, creditor id, fee, digest).",
    "Returns one booked transaction in full, including bank transaction codes, SEPA mandate and creditor id, fee, card reference and Ponto's digest. Use when a line from ponto_list_transactions needs every detail.",
    { account_id: uuid, transaction_id: uuid },
    async (a) => {
      const res = await client.get(`/accounts/${a.account_id}/transactions/${a.transaction_id}`);
      return { ...slimTransaction(res.data, a.account_id), attributes: res.data?.attributes };
    },
  );

  tool(
    "ponto_summarize_cash_flow",
    false,
    "Money in, money out and net per period (day, week or month) and per currency, with the largest counterparts.",
    "Adds up booked transactions between two dates for one account or all accounts: total received, total paid, net, number of transactions, a breakdown per day, week or month, and the top counterparts by money in and by money out. Use for 'how much came in last month', 'what did we spend per week', 'who are our biggest payers'. Transfers between the organisation's own accounts are counted on both sides; `own_account_transfers` lists them so you can exclude them.",
    {
      from: date.describe("First booking date, YYYY-MM-DD"),
      to: date.optional().describe("Last booking date, YYYY-MM-DD (default today)"),
      account_ids: z.array(uuid).max(50).optional().describe("Only these accounts (default: all accounts)"),
      group_by: z.enum(["day", "week", "month"]).optional().describe("Default month"),
      top: z.number().int().min(1).max(50).optional().describe("How many counterparts to list per side (default 10)"),
      max_scan: maxScan,
    },
    async (a) => {
      const to = a.to ?? today();
      if (to < a.from) throw new Error("`to` is before `from`.");
      const accounts = await allAccounts();
      const ownRefs = new Set(accounts.map((x) => normaliseIban(String(x.attributes?.reference ?? ""))).filter(Boolean));
      const ids = a.account_ids?.length ? a.account_ids : accounts.map((x) => x.id as string);
      const groupBy = a.group_by ?? "month";
      const bucket = (d: string) => {
        if (groupBy === "day") return d;
        if (groupBy === "month") return d.slice(0, 7);
        const t = new Date(`${d}T00:00:00Z`);
        t.setUTCDate(t.getUTCDate() - ((t.getUTCDay() + 6) % 7)); // Monday of that week
        return `week of ${t.toISOString().slice(0, 10)}`;
      };
      type Sum = { money_in: number; money_out: number; net: number; transactions: number };
      const zero = (): Sum => ({ money_in: 0, money_out: 0, net: 0, transactions: 0 });
      const add = (s: Sum, amount: number) => {
        if (amount > 0) s.money_in = round2(s.money_in + amount);
        else s.money_out = round2(s.money_out - amount);
        s.net = round2(s.net + amount);
        s.transactions++;
      };
      const totals: Record<string, Sum> = {};
      const periods: Record<string, Record<string, Sum>> = {};
      const payers = new Map<string, { counterpart: string; total: number; transactions: number }>();
      const payees = new Map<string, { counterpart: string; total: number; transactions: number }>();
      const own = { money_in: 0, money_out: 0, transactions: 0 };
      let truncated = false;
      let scanned = 0;
      for (const id of ids) {
        const r = await scan(id, { from: a.from, to }, a.max_scan ?? 1000, Number.MAX_SAFE_INTEGER);
        truncated ||= r.truncated;
        scanned += r.scanned;
        for (const t of r.matches) {
          if (typeof t.amount !== "number" || !t.date) continue;
          const cur = t.currency || "EUR";
          add((totals[cur] ??= zero()), t.amount);
          add(((periods[bucket(t.date)] ??= {})[cur] ??= zero()), t.amount);
          const ref = normaliseIban(String(t.counterpart_reference ?? ""));
          if (ref && ownRefs.has(ref)) {
            own.transactions++;
            if (t.amount > 0) own.money_in = round2(own.money_in + t.amount);
            else own.money_out = round2(own.money_out - t.amount);
          }
          const key = `${cur}|${ref || fold(t.counterpart_name) || "unknown"}`;
          const side = t.amount > 0 ? payers : payees;
          const row = side.get(key) ?? { counterpart: t.counterpart_name || ref || "unknown", total: 0, transactions: 0 };
          row.total = round2(row.total + Math.abs(t.amount));
          row.transactions++;
          side.set(key, row);
        }
      }
      const topN = (m: Map<string, { counterpart: string; total: number; transactions: number }>) =>
        [...m.entries()]
          .sort((x, y) => y[1].total - x[1].total)
          .slice(0, a.top ?? 10)
          .map(([key, v]) => ({ ...v, currency: key.split("|")[0], account: key.split("|")[1].match(/^[A-Z]{2}\d{2}/) ? key.split("|")[1] : undefined }));
      return {
        from: a.from,
        to,
        accounts: ids.length,
        scanned,
        truncated,
        note: truncationNote(truncated),
        totals_per_currency: totals,
        periods: Object.fromEntries(Object.entries(periods).sort(([x], [y]) => x.localeCompare(y))),
        top_money_in: topN(payers),
        top_money_out: topN(payees),
        own_account_transfers: own,
      };
    },
  );

  tool(
    "ponto_list_pending_transactions",
    false,
    "Transactions the bank has not finished processing yet (they already affect the available balance).",
    "Lists pending transactions of one account: not yet booked by the bank but already counted in the available balance. Not every bank delivers them; the API reference documents no capability flag for this, so an empty list does not prove there is nothing pending. They are informative only: never book them, their ids change when they become booked transactions, and the booking date can be empty. Use to explain a gap between current and available balance.",
    { account_id: uuid.describe("Account id from ponto_list_accounts"), limit: limit(50, 500) },
    async (a) => {
      const keep = a.limit ?? 50;
      const { matches, truncated } = await scan(a.account_id, {}, keep, keep, "pending-transactions");
      const sum: Record<string, number> = {};
      for (const t of matches) if (typeof t.amount === "number") sum[t.currency || "EUR"] = round2((sum[t.currency || "EUR"] ?? 0) + t.amount);
      return { count: Math.min(matches.length, keep), truncated: truncated || matches.length > keep, net_per_currency: sum, pending_transactions: matches.slice(0, keep) };
    },
  );

  tool(
    "ponto_list_financial_institutions",
    false,
    "Banks Ponto can connect to, with country, BIC and whether single, bulk and future-dated payments are supported.",
    "Lists financial institutions (banks) known to Ponto with name, BIC, country, connection status (experimental, beta, stable) and capabilities: payments, bulk payments, future-dated payments, and any ongoing or scheduled maintenance. Optional `name` and `country` filters are applied by this server. Use to check whether a bank supports payment initiation before preparing a payment.",
    {
      name: z.string().optional().describe("Part of the bank name"),
      country: z.string().length(2).optional().describe("ISO country code, e.g. BE"),
      limit: limit(100, 500),
    },
    async (a) => {
      const { items, truncated } = await client.list("/financial-institutions", 1000);
      const rows = items
        .map(slimBank)
        .filter((b) => (!a.name || fold(b.name).includes(fold(a.name))) && (!a.country || String(b.country ?? "").toUpperCase() === a.country.toUpperCase()));
      const keep = a.limit ?? 100;
      return { count: Math.min(rows.length, keep), truncated: truncated || rows.length > keep, financial_institutions: rows.slice(0, keep) };
    },
  );

  tool(
    "ponto_get_financial_institution",
    false,
    "One bank with all capabilities, accepted payment product types, maintenance window and time zone.",
    "Returns one financial institution in full: capabilities, accepted payment product types, maintenance type and window, shared brand, time zone. Use with the `financial_institution_id` of an account.",
    { financial_institution_id: uuid },
    async (a) => {
      const res = await client.get(`/financial-institutions/${a.financial_institution_id}`);
      return { ...slimBank(res.data), attributes: res.data?.attributes };
    },
  );

  tool(
    "ponto_get_synchronization",
    false,
    "Status of one synchronization with the bank: pending, running, success or error, with the bank's errors.",
    "Returns one synchronization: status (pending, running, success, error), what was synchronized (accountDetails, accountTransactions, or accountTransactionsWithUnsettled for syncs Ponto runs itself), the account, timestamps and errors. Use to poll a synchronization started with ponto_start_synchronization, or to read why the latest synchronization of an account failed (the id is in ponto_get_account).",
    { synchronization_id: uuid },
    async (a) => slimSync((await client.get(`/synchronizations/${a.synchronization_id}`)).data),
  );

  tool(
    "ponto_list_synchronization_updates",
    false,
    "Transactions that were added or changed by one synchronization.",
    "Lists the booked transactions (or, with `pending: true`, the pending transactions) that a given synchronization created or updated. Use after a synchronization succeeded to see only what is new since the previous one, instead of re-reading the account history.",
    {
      synchronization_id: uuid,
      pending: z.boolean().optional().describe("true = updated pending transactions instead of booked ones"),
      limit: limit(100, 500),
    },
    async (a) => {
      const path = `/synchronizations/${a.synchronization_id}/${a.pending ? "updated-pending-transactions" : "updated-transactions"}`;
      const { items, truncated } = await client.list(path, a.limit ?? 100);
      return { count: items.length, truncated, transactions: items.map((t) => slimTransaction(t)) };
    },
  );

  tool(
    "ponto_get_integration_scope",
    false,
    "Which services the integration may use: account information (ai) and payment initiation (pi).",
    "Returns the scopes granted to this custom integration by the access token: `ai` (account information, always present) and `pi` (payment initiation, only when the integration was created with it). Also says whether this server runs with write tools. Use to explain why payment tools are missing or refused.",
    {},
    async () => {
      const scopes = await client.scopes();
      return {
        scopes,
        account_information: scopes.includes("ai"),
        payment_initiation: scopes.includes("pi"),
        write_tools_enabled: opts.allowWrite,
      };
    },
  );

  tool(
    "ponto_get_payment",
    false,
    "Status and details of one single payment created through Ponto.",
    "Returns one payment created through this integration: status (unsigned until signed in Ponto, then the bank's status such as accepted-settlement-completed or rejected), amount, payee, remittance information and requested execution date. Use to follow up a payment after ponto_create_payment.",
    { account_id: uuid.describe("Account the payment is paid from"), payment_id: uuid },
    async (a) => slimPayment((await client.get(`/accounts/${a.account_id}/payments/${a.payment_id}`)).data),
  );

  tool(
    "ponto_get_bulk_payment",
    false,
    "Status and details of one bulk payment (batch) created through Ponto.",
    "Returns one bulk payment: status (unsigned, then the bank's status, partial-acceptance is possible), your reference, requested execution date and whether batch booking was requested. The individual lines are not returned by the API. Use to follow up after ponto_create_bulk_payment.",
    { account_id: uuid.describe("Account the bulk payment is paid from"), bulk_payment_id: uuid },
    async (a) => slimPayment((await client.get(`/accounts/${a.account_id}/bulk-payments/${a.bulk_payment_id}`)).data),
  );

  tool(
    "ponto_get_payment_request",
    false,
    "One payment request (a link someone else pays): amount, signing link, whether and when it was paid.",
    "Returns one payment request: amount, remittance information, the `signingUri` to send to the payer, `signedAt` (when the payer signed) and `closedAt`. Use to check whether a request created with ponto_create_payment_request has been paid.",
    { account_id: uuid.describe("Account that receives the money"), payment_request_id: uuid },
    async (a) => slimPayment((await client.get(`/accounts/${a.account_id}/payment-requests/${a.payment_request_id}`)).data),
  );

  // ===================== WRITE TOOLS (only with PONTO_ALLOW_WRITE=1) =====================

  tool(
    "ponto_start_synchronization",
    true,
    "Ask the bank for fresh balances or transactions of one account. Needs the present user's real IP address.",
    "starts a synchronization of one account with its bank and returns its id and status (pending). Ponto already synchronizes every account four times a day; only use this when the user is present and asks for fresher data. Ponto's terms require the real IP address of that user in `customer_ip_address`; a made-up address or a run without the user can get the integration blocked. Ponto refuses a new synchronization when one of the same subtype was created recently for that account by any integration (the API reference says 30 minutes for most banks, the custom integrations guide says 5 minutes; 10 seconds in the sandbox). Poll ponto_get_synchronization until success, then read the account again.",
    {
      account_id: uuid.describe("Account id from ponto_list_accounts"),
      subtype: z.enum(["accountDetails", "accountTransactions"]).describe("accountDetails = balances, accountTransactions = booked transactions"),
      customer_ip_address: z.string().min(3).describe("Real public IP address of the user who is present and asked for the refresh. Ask the user; never invent it."),
    },
    async (a) => {
      const res = await client.request("POST", "/synchronizations", {
        body: {
          data: {
            type: "synchronization",
            attributes: { resourceType: "account", resourceId: a.account_id, subtype: a.subtype, customerIpAddress: a.customer_ip_address },
          },
        },
      });
      return slimSync(res.data);
    },
  );

  tool(
    "ponto_create_payment",
    true,
    "Money movement: prepare one SEPA credit transfer from an account. It stays unsigned until a person signs it in Ponto.",
    "money movement. Creates one SEPA credit transfer in EUR from the given account and returns it with status `unsigned`. No money leaves until an authorised person signs it with the bank, in the Ponto dashboard or through the returned `redirect_link` when `redirect_uri` was given. Needs an integration with the payment initiation scope and a bank with payments enabled. Confirm payee, IBAN, amount and communication with the user before calling. This call is never retried automatically; check ponto_get_payment before creating it again.",
    {
      account_id: uuid.describe("Account to pay from"),
      ...paymentShape,
      requested_execution_date: date.optional().describe("Future execution date, only for banks with future_dated_payments_allowed"),
      redirect_uri: z.string().url().optional().describe("Where Ponto sends the user after signing; when given, the answer has a redirect_link to start signing and the payment is not shown in the dashboard until signed"),
    },
    async (a) => {
      const { account_id, requested_execution_date, redirect_uri, ...p } = a;
      const attributes = clean({ ...paymentAttributes(p), requestedExecutionDate: requested_execution_date, redirectUri: redirect_uri });
      const res = await client.request("POST", `/accounts/${account_id}/payments`, { body: { data: { type: "payment", attributes } } });
      return { ...slimPayment(res.data), next_step: "A person must sign this payment in Ponto before the bank executes it." };
    },
  );

  tool(
    "ponto_create_bulk_payment",
    true,
    "Money movement: prepare a batch of up to 1000 SEPA credit transfers from one account. Unsigned until a person signs it in Ponto.",
    "money movement. Creates one bulk payment (a single instruction with up to 1000 SEPA credit transfers in EUR) from the given account and returns it with status `unsigned`. No money leaves until an authorised person signs it with the bank in Ponto. Needs the payment initiation scope and a bank with bulk payments enabled. Show the user the number of lines and the total before calling. This call is never retried automatically.",
    {
      account_id: uuid.describe("Account to pay from (must be in EUR)"),
      reference: z.string().min(1).max(140).describe("Your name for the batch, shown to the user in the Ponto dashboard"),
      payments: z.array(z.object(paymentShape)).min(1).max(1000),
      requested_execution_date: date.optional().describe("Future execution date, only for banks that allow it"),
      batch_booking_preferred: z.boolean().optional().describe("Ask the bank for one booking entry for the whole batch instead of one per payment (default false)"),
      redirect_uri: z.string().url().optional().describe("Where Ponto sends the user after signing"),
    },
    async (a) => {
      const attributes = clean({
        reference: a.reference,
        redirectUri: a.redirect_uri,
        requestedExecutionDate: a.requested_execution_date,
        batchBookingPreferred: a.batch_booking_preferred,
        payments: a.payments.map((p, i) => {
          try {
            return paymentAttributes(p);
          } catch (e) {
            throw new Error(`payments[${i}]: ${e instanceof Error ? e.message : e}`);
          }
        }),
      });
      const res = await client.request("POST", `/accounts/${a.account_id}/bulk-payments`, { body: { data: { type: "bulkPayment", attributes } } });
      return {
        ...slimPayment(res.data),
        payments_sent: a.payments.length,
        total_amount: round2(a.payments.reduce((s, p) => s + p.amount, 0)),
        next_step: "A person must sign this bulk payment in Ponto before the bank executes it.",
      };
    },
  );

  tool(
    "ponto_delete_payment",
    true,
    "Delete a single payment that was created through Ponto.",
    "deletes one payment created through this integration and returns its id. Use to withdraw a payment that was prepared by mistake and is still waiting for a signature. Confirm with the user first.",
    { account_id: uuid, payment_id: uuid },
    async (a) => ({ deleted: (await client.request("DELETE", `/accounts/${a.account_id}/payments/${a.payment_id}`))?.data ?? { id: a.payment_id } }),
    { destructive: true },
  );

  tool(
    "ponto_delete_bulk_payment",
    true,
    "Delete a bulk payment that was created through Ponto.",
    "deletes one bulk payment created through this integration and returns its id. Use to withdraw a batch that was prepared by mistake and is still waiting for a signature. Confirm with the user first.",
    { account_id: uuid, bulk_payment_id: uuid },
    async (a) => ({ deleted: (await client.request("DELETE", `/accounts/${a.account_id}/bulk-payments/${a.bulk_payment_id}`))?.data ?? { id: a.bulk_payment_id } }),
    { destructive: true },
  );

  tool(
    "ponto_create_payment_request",
    true,
    "Create a payment request: a link that lets someone else pay an amount into one of your accounts.",
    "creates a payment request for an amount in EUR to be received on the given account and returns it with a `signingUri`. Whoever opens that link can pay the amount from their own bank, so only share it with the intended payer. The organisation must have the payment request service activated in Ponto. Use ponto_get_payment_request to see whether it was paid.",
    {
      account_id: uuid.describe("Account that receives the money"),
      amount: z.number().positive().describe("Amount requested, in EUR"),
      remittance_information: safeText(140, "remittance_information").optional().describe("Communication the payer's transfer will carry"),
      remittance_information_type: z.enum(["structured", "unstructured"]).optional().describe("Default unstructured"),
      end_to_end_id: safeText(35, "end_to_end_id").optional(),
      redirect_uri: z.string().url().optional().describe("Where the payer is sent after paying"),
    },
    async (a) => {
      let remittance = a.remittance_information;
      if (a.remittance_information_type === "structured") {
        const digits = ogmDigits(remittance);
        if (!digits || !isValidOgm(digits)) throw new Error("remittance_information is not a valid Belgian structured communication (12 digits, mod-97 check).");
        remittance = digits;
      }
      const attributes = clean({
        amount: a.amount,
        remittanceInformation: remittance,
        remittanceInformationType: remittance ? (a.remittance_information_type ?? "unstructured") : undefined,
        endToEndId: a.end_to_end_id,
        redirectUri: a.redirect_uri,
      });
      const res = await client.request("POST", `/accounts/${a.account_id}/payment-requests`, { body: { data: { type: "paymentRequest", attributes } } });
      return slimPayment(res.data);
    },
  );

  tool(
    "ponto_delete_payment_request",
    true,
    "Delete a payment request so its link can no longer be paid.",
    "deletes one payment request and returns its id. Use when a request was created by mistake or is no longer needed. Confirm with the user first.",
    { account_id: uuid, payment_request_id: uuid },
    async (a) => ({
      deleted: (await client.request("DELETE", `/accounts/${a.account_id}/payment-requests/${a.payment_request_id}`))?.data ?? { id: a.payment_request_id },
    }),
    { destructive: true },
  );

  return registered;
}

/** Static list of every tool (read and write), for docs and mcp.json. */
export function allToolSpecs(client: PontoClient): ToolSpec[] {
  const fake = { registerTool: () => undefined } as unknown as McpServer;
  registerTools(fake, client, { allowWrite: true });
  return [...TOOL_SPECS];
}

export const SERVER_NAME = "belgian-mcp-ponto";
export const SERVER_VERSION = "0.1.0";

/** One MCP server instance with all tools registered (write tools only when allowWrite). */
export function createServer(client: PontoClient, opts: ToolOptions): McpServer {
  const server = new McpServer(
    { name: SERVER_NAME, version: SERVER_VERSION },
    {
      instructions:
        "Ponto (Isabel Group): bank accounts, balances and transactions of one Belgian organisation, read through a Ponto custom integration. " +
        "Amounts are numbers in the account currency; negative means money out. Ids are UUIDs. Data is as fresh as the last synchronization (four times a day). " +
        "Start with ponto_list_accounts, then ponto_list_transactions or ponto_search_transactions. Match Belgian invoices on the structured communication first. " +
        (opts.allowWrite
          ? "Write tools are enabled: confirm every payment, payment request, deletion and synchronization with the user first. Payments stay unsigned until a person signs them in Ponto."
          : "Read-only mode."),
    },
  );
  registerTools(server, client, opts);
  return server;
}
