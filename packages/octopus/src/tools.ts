import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { OctopusClient, OctopusError, OperationId, RequestOptions, configFromEnv, toOctopusTimestamp } from "./client.js";

export const SERVER_INFO = { name: "belgian-mcp-octopus", version: "0.1.0" };

export const INSTRUCTIONS =
  "Access to bookkeeping dossiers in Octopus (Belgian accounting software). Read-only unless the operator set OCTOPUS_ALLOW_WRITE=1. " +
  "A dossier is one company's books; a bookyear is one fiscal year with numbered periods; journals hold the bookings: " +
  "A = purchases, V = sales, F = financial (bank, cash), D = miscellaneous. Accounts follow the Belgian chart (PCMN/MAR): " +
  "40 customers, 44 suppliers, 55 bank, 6 costs, 7 revenue. Relations are customers and suppliers. " +
  "Octopus limits most operations to a small number of calls per day (2 for the account, VAT code, cost centre and full relation lists; " +
  "10 for single bookings; 24 for reports), so ask once with the right filters and reuse the answer. " +
  "Start with octopus_list_dossiers, then octopus_list_bookyears for the bookyear IDs most tools need.";

let shared: OctopusClient | null = null;
export function sharedOctopusClient(): OctopusClient {
  if (!shared) shared = new OctopusClient(configFromEnv());
  return shared;
}

export function createServer(octopus: OctopusClient = sharedOctopusClient()): McpServer {
  const server = new McpServer(SERVER_INFO, { instructions: INSTRUCTIONS });
  registerTools(server, octopus);
  return server;
}

// ---------- helpers ----------

const round2 = (n: number) => Math.round(n * 100) / 100;
const orNull = <T>(v: T | undefined | null | ""): T | null => (v === undefined || v === null || v === "" ? null : v);
const keyId = (k: any): number | null => (k && typeof k.id === "number" ? k.id : null);

export function today(): string {
  return new Date().toISOString().slice(0, 10);
}
function daysBetween(fromIso: string, toIso: string): number {
  return Math.round((Date.parse(toIso) - Date.parse(fromIso)) / 86_400_000);
}

function ok(data: unknown) {
  return { content: [{ type: "text" as const, text: JSON.stringify(data, null, 1) }] };
}
function fail(e: unknown) {
  const message = e instanceof Error ? e.message : String(e);
  return { content: [{ type: "text" as const, text: JSON.stringify({ error: message }) }], isError: true };
}

const READ_ONLY = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true } as const;
const WRITE_CREATE = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true } as const;
const WRITE_UPDATE = { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true } as const;

function limitList<T>(items: T[], limit: number) {
  return { items: items.slice(0, limit), returned: Math.min(items.length, limit), total: items.length, truncated: items.length > limit };
}

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD").describe("Date as YYYY-MM-DD");
const timestamp = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}([T ]\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?)?$/, "Use YYYY-MM-DD or YYYY-MM-DD HH:mm:ss");
const dossierIdArg = z
  .number()
  .int()
  .optional()
  .describe("Dossier ID from octopus_list_dossiers. Leave out to use the server's default dossier (OCTOPUS_DOSSIER_ID).");
const limitArg = (def: number) => z.number().int().min(1).max(2000).optional().describe(`Maximum rows to return (default ${def})`);

/** First non-empty language of a StringServiceData ({description_NL, description_FR, description_EN, description_DE}). */
export function pickName(s: any): string | null {
  if (!s || typeof s !== "object") return null;
  return orNull(s.description_NL) ?? orNull(s.description_FR) ?? orNull(s.description_EN) ?? orNull(s.description_DE);
}

export const JOURNAL_TYPES: Record<string, string> = {
  A: "purchases",
  V: "sales",
  F: "financial",
  D: "miscellaneous",
  L: "delivery notes",
};
const VAT_CODE_TYPES: Record<number, string> = { 1: "purchase", 2: "sale", 3: "purchase credit note", 4: "sale credit note" };
const VAT_LIABILITY: Record<number, string> = {
  0: "unknown",
  1: "Belgian VAT payer",
  4: "intra-community VAT payer",
  6: "VAT payer outside the EU",
  7: "private person Belgium",
  8: "private person EU",
  9: "private person outside the EU",
  10: "not liable for VAT",
};
const MODIFIED_JOURNAL_TYPES = { purchases: 1, sales: 2, financial: 3, miscellaneous: 4, all: -1 } as const;

// ---------- normalizers (field names from the vendor's OpenAPI schemas) ----------

export function normalizeDossier(d: any) {
  return {
    dossierId: keyId(d.dossierKey),
    name: orNull(d.dossierDescription),
    vatNumber: orNull(d.vatNr),
    street: orNull(d.streetAndNr),
    postalCode: orNull(d.postalCode),
    city: orNull(d.city),
    country: orNull(d.country),
    email: orNull(d.email),
    url: orNull(d.url),
    languageCode: orNull(d.languageCode),
    corporationTypeId: keyId(d.corporationTypeKey),
  };
}

export function normalizeBookyear(b: any) {
  return {
    bookyearId: keyId(b.bookyearKey),
    description: orNull(b.bookyearDescription),
    startDate: orNull(b.startDate),
    endDate: orNull(b.endDate),
    closed: Boolean(b.closed),
    periods: (Array.isArray(b.periods) ? b.periods : []).map((p: any) => ({
      period: p.bookyearPeriod as number,
      startDate: orNull(p.startDate),
      endDate: orNull(p.endDate),
    })),
  };
}
export type Bookyear = ReturnType<typeof normalizeBookyear>;

export function normalizeJournal(j: any) {
  const key = String(j.journalKey ?? "");
  return {
    journalKey: key,
    type: JOURNAL_TYPES[key.charAt(0).toUpperCase()] ?? null,
    name: orNull(j.name),
    bookyearId: keyId(j.bookyearKey),
    closed: Boolean(j.closed),
    currencyCode: orNull(j.currencyCode),
    lastBookedDocumentNr: j.lastBookedDocumentNr ?? null,
    protectedPeriod: j.protectedPeriod ?? null,
    closedPeriod: j.closedPeriod ?? null,
    insertionType: j.insertionType ?? null,
  };
}

export function normalizeAccount(a: any) {
  return {
    account: keyId(a.accountKey),
    bookyearId: keyId(a.accountKey?.bookyearKey),
    name: pickName(a.description),
    names: a.description ?? null,
    purchaseVatCode: orNull(a.purchaseVatCode),
    salesVatCode: orNull(a.salesVatCode),
    vatRecupPercentage: a.vatRecupPercentage ?? null,
    fiscProfessionalPercentage: a.fiscProfessionalPercentage ?? null,
    fiscRecupPercentage: a.fiscRecupPercentage ?? null,
    costCentreType: a.costCentreType ?? null,
    defaultCostCentreId: keyId(a.defaultCostCentreKey),
  };
}

export function normalizeVatCode(v: any) {
  return {
    code: String(v.code ?? ""),
    description: orNull(v.description),
    type: v.type ?? null,
    typeLabel: VAT_CODE_TYPES[v.type as number] ?? null,
    basePercentage: v.basePercentage ?? null,
    defaultSellBookingAccountNr: v.defaultSellBookingAccountNr ?? null,
  };
}

export function normalizeRelation(r: any) {
  const ident = r.relationIdentificationServiceData ?? {};
  return {
    relationId: keyId(ident.relationKey),
    externalRelationId: ident.externalRelationId ?? null,
    name: orNull(r.name),
    firstName: orNull(r.firstName),
    client: Boolean(r.client),
    supplier: Boolean(r.supplier),
    active: r.active ?? null,
    vatNumber: orNull(r.vatNr),
    vatType: r.vatType ?? null,
    vatTypeLabel: VAT_LIABILITY[r.vatType as number] ?? null,
    street: orNull(r.streetAndNr),
    postalCode: orNull(r.postalCode),
    city: orNull(r.city),
    country: orNull(r.country),
    email: orNull(r.email),
    telephone: orNull(r.telephone),
    mobile: orNull(r.mobile),
    contactPerson: orNull(r.contactPerson),
    iban: orNull(r.ibanAccountNr),
    bic: orNull(r.bicCode),
    currencyCode: orNull(r.currencyCode),
    expirationType: r.expirationType ?? null,
    expirationDays: r.expirationDays ?? null,
    defaultBookingAccountClient: r.defaultBookingAccountClient ?? null,
    defaultBookingAccountSupplier: r.defaultBookingAccountSupplier ?? null,
    invoiceDeliveryMethod: r.invoiceDeliveryMethod ?? null,
    peppolParticipantId: orNull(r.participantId),
    remarks: orNull(r.remarks),
  };
}

export function normalizeOpenItem(o: any, asOf: string) {
  const due = orNull<string>(o.expirationDate);
  const date = orNull<string>(o.documentDate);
  const ref = due ?? date;
  return {
    bookyearId: keyId(o.bookyearKey),
    journalKey: orNull(o.journalKey),
    documentNr: o.documentSequenceNr ?? null,
    lineNr: o.lineSequenceNr ?? null,
    period: o.bookyearPeriodNr ?? null,
    documentDate: date,
    dueDate: due,
    relationId: keyId(o.relationKey),
    externalRelationId: o.externalRelationId ?? null,
    currencyCode: orNull(o.currencyCode),
    debitAmount: o.debetBookingAmount ?? null,
    creditAmount: o.creditBookingAmount ?? null,
    openAmount: (o.openBookingAmount ?? null) as number | null,
    openDocumentAmount: o.openDocAmount ?? null,
    reference: orNull(o.reference),
    comment: orNull(o.comment),
    daysOverdue: ref ? daysBetween(ref, asOf) : null,
  };
}
export type OpenItem = ReturnType<typeof normalizeOpenItem>;

export function agingSummary(items: OpenItem[]) {
  const buckets = { notDue: 0, d1_30: 0, d31_60: 0, d61_90: 0, d90plus: 0, noDate: 0 };
  let total = 0;
  const byRelation = new Map<number | null, { relationId: number | null; openAmount: number; items: number }>();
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
    const row = byRelation.get(i.relationId) ?? { relationId: i.relationId, openAmount: 0, items: 0 };
    row.openAmount += a;
    row.items += 1;
    byRelation.set(i.relationId, row);
  }
  return {
    totalOpen: round2(total),
    count: items.length,
    aging: Object.fromEntries(Object.entries(buckets).map(([k, v]) => [k, round2(v)])),
    topRelations: [...byRelation.values()]
      .map((r) => ({ ...r, openAmount: round2(r.openAmount) }))
      .sort((a, b) => Math.abs(b.openAmount) - Math.abs(a.openAmount))
      .slice(0, 10),
  };
}

export function normalizeHistoryLine(h: any) {
  return {
    bookyearId: keyId(h.bookyearKey),
    journalKey: orNull(h.journalKey),
    documentNr: h.documentSequenceNr ?? null,
    period: h.bookyearPeriodNr ?? null,
    documentDate: orNull(h.documentDate),
    currencyCode: orNull(h.currencyCode),
    exchangeRate: h.exchangeRate ?? null,
    debitAmount: (h.debetBookingAmount ?? null) as number | null,
    creditAmount: (h.creditBookingAmount ?? null) as number | null,
    debitDocumentAmount: h.debetDocumentAmount ?? null,
    creditDocumentAmount: h.creditDocumentAmount ?? null,
    reference: orNull(h.reference),
    comment: orNull(h.comment),
  };
}

export function normalizeBookingLine(b: any) {
  return {
    bookyearId: keyId(b.bookyearKey),
    journalType: b.journalType ?? null,
    journalNr: b.journalNr ?? null,
    documentNr: b.documentSequenceNr ?? null,
    lineNr: b.lineSequenceNr ?? null,
    period: b.bookyearPeriodeNr ?? null,
    documentDate: orNull(b.documentDate),
    expiryDate: orNull(b.expiryDate),
    relationId: keyId(b.relationKey),
    account: b.accountKey ?? null,
    bookingAmount: b.bookingAmount ?? null,
    documentAmount: b.documentAmount ?? null,
    currencyCode: orNull(b.currencyCode),
    exchangeRate: b.exchangeRate ?? null,
    vatSectionCode: orNull(b.vatSectionCode),
    vatRecuperationPercentage: b.vatRecuperationPercentage ?? null,
    costCentreId: keyId(b.costCentreKey),
    reference: orNull(b.reference),
    comment: orNull(b.comment),
  };
}

export function normalizeUnbalancedInvoice(d: any) {
  return {
    bookyearId: keyId(d.bookyearKey),
    journalKey: orNull(d.journalKey),
    documentNr: d.documentSequenceNr ?? null,
    documentDate: orNull(d.documentDate),
    expiryDate: orNull(d.expiryDate),
    amount: (d.amount ?? null) as number | null,
    currencyCode: orNull(d.currencyCode),
    relationId: keyId(d.relationKey),
    relationName: orNull(d.relationName),
    reference: orNull(d.reference),
    comment: orNull(d.comment),
    credit: d.credit ?? null,
  };
}

// ---------- tools ----------

export function registerTools(server: McpServer, octopus: OctopusClient) {
  /** List call where Octopus answers 404 for "nothing found" (documented per operation): empty list plus the vendor's message. */
  async function list(opId: OperationId, opts: RequestOptions): Promise<{ rows: any[]; note?: string }> {
    try {
      const { data } = await octopus.request(opId, opts);
      return { rows: Array.isArray(data) ? data : [] };
    } catch (e) {
      if (e instanceof OctopusError && e.status === 404) return { rows: [], note: e.message };
      throw e;
    }
  }

  async function bookyears(dossierId?: number): Promise<Bookyear[]> {
    const { data } = await octopus.request("getBookyears", { dossierId });
    return (Array.isArray(data) ? data : []).map(normalizeBookyear);
  }

  /** Bookyear and period range for the report tools. Nothing is guessed: a missing piece is an error that says what to pass. */
  async function reportRange(a: { dossierId?: number; bookyearId?: number; fromBookyearId?: number; fromPeriod?: number; toPeriod?: number }) {
    const years = await bookyears(a.dossierId);
    let to: Bookyear | undefined;
    if (a.bookyearId !== undefined) {
      to = years.find((y) => y.bookyearId === a.bookyearId);
      if (!to) throw new OctopusError(`Bookyear ${a.bookyearId} does not exist in this dossier. See octopus_list_bookyears.`);
    } else {
      const now = today();
      to = years.find((y) => y.startDate && y.endDate && y.startDate <= now && now <= y.endDate);
      if (!to) throw new OctopusError("No bookyear contains today's date. Pass bookyearId (see octopus_list_bookyears).");
    }
    let from = to;
    if (a.fromBookyearId !== undefined) {
      const f = years.find((y) => y.bookyearId === a.fromBookyearId);
      if (!f) throw new OctopusError(`Bookyear ${a.fromBookyearId} does not exist in this dossier. See octopus_list_bookyears.`);
      from = f;
    }
    const periodsOf = (y: Bookyear): number[] => y.periods.map((p: { period: number }) => p.period);
    const fromPeriod = a.fromPeriod ?? (periodsOf(from).length ? Math.min(...periodsOf(from)) : undefined);
    const toPeriod = a.toPeriod ?? (periodsOf(to).length ? Math.max(...periodsOf(to)) : undefined);
    if (fromPeriod === undefined || toPeriod === undefined) {
      throw new OctopusError("Octopus returned no periods for this bookyear. Pass fromPeriod and toPeriod.");
    }
    return {
      fromBookyearKey: { id: from.bookyearId! },
      toBookyearKey: { id: to.bookyearId! },
      fromBookyearPeriodNr: fromPeriod,
      toBookyearPeriodNr: toPeriod,
    };
  }

  const rangeArgs = {
    dossierId: dossierIdArg,
    bookyearId: z.number().int().optional().describe("Bookyear the range ends in (default: the bookyear that contains today)"),
    fromBookyearId: z.number().int().optional().describe("Earlier bookyear the range starts in (default: same as bookyearId)"),
    fromPeriod: z.number().int().optional().describe("First period number in the start bookyear (default: its first period)"),
    toPeriod: z.number().int().optional().describe("Last period number in the end bookyear (default: its last period)"),
  };

  // 1. Dossiers
  server.registerTool(
    "octopus_list_dossiers",
    {
      title: "Octopus dossiers",
      description:
        "The dossiers (companies) this Octopus login can open: dossier ID, name, VAT number, address, language. " +
        "Use it first to test the connection and to find the dossierId other tools take. Octopus allows 150 calls per day.",
      inputSchema: {},
      annotations: READ_ONLY,
    },
    async () => {
      try {
        const { data } = await octopus.request("getDossiers");
        const dossiers = (Array.isArray(data) ? data : []).map(normalizeDossier);
        return ok({ defaultDossierId: octopus.config.dossierId ?? null, writeEnabled: octopus.config.allowWrite, count: dossiers.length, dossiers });
      } catch (e) {
        return fail(e);
      }
    },
  );

  // 2. Bookyears
  server.registerTool(
    "octopus_list_bookyears",
    {
      title: "Bookyears and periods",
      description:
        "The bookyears (fiscal years) of a dossier with their ID, start and end date, whether they are closed, and their numbered periods with dates. " +
        "Use it to turn a calendar date into the bookyearId and period number other tools need. Octopus allows 24 calls per day.",
      inputSchema: { dossierId: dossierIdArg },
      annotations: READ_ONLY,
    },
    async ({ dossierId }) => {
      try {
        const { rows, note } = await list("getBookyears", { dossierId });
        return ok({ bookyears: rows.map(normalizeBookyear), note });
      } catch (e) {
        return fail(e);
      }
    },
  );

  // 3. Journals
  server.registerTool(
    "octopus_list_journals",
    {
      title: "Journals of a bookyear",
      description:
        "The journals of one bookyear: key (A1, V1, F1, D1 ...), type (purchases, sales, financial, miscellaneous), name, currency, last booked document number, " +
        "protected and closed period. Use it to find the journalKey for a booking or a bank journal balance. Octopus allows 24 calls per day.",
      inputSchema: { dossierId: dossierIdArg, bookyearId: z.number().int().describe("Bookyear ID from octopus_list_bookyears") },
      annotations: READ_ONLY,
    },
    async ({ dossierId, bookyearId }) => {
      try {
        const { rows, note } = await list("getJournals", { dossierId, path: { bookyearId } });
        return ok({ bookyearId, journals: rows.map(normalizeJournal), note });
      } catch (e) {
        return fail(e);
      }
    },
  );

  // 4. Chart of accounts
  server.registerTool(
    "octopus_list_accounts",
    {
      title: "Chart of accounts",
      description:
        "The general ledger accounts of one bookyear: number, name (NL/FR/EN/DE), default purchase and sales VAT code, VAT and fiscal recovery percentages, cost centre setting. " +
        "Filter by number prefix (e.g. 61) or text. Octopus allows only 2 calls per day per dossier, so the full list is cached for hours and filtered locally.",
      inputSchema: {
        dossierId: dossierIdArg,
        bookyearId: z.number().int().describe("Bookyear ID from octopus_list_bookyears"),
        prefix: z.string().regex(/^\d+$/).optional().describe("Only accounts whose number starts with these digits, e.g. 70"),
        contains: z.string().optional().describe("Only accounts whose name contains this text (any language)"),
        limit: limitArg(500),
      },
      annotations: READ_ONLY,
    },
    async ({ dossierId, bookyearId, prefix, contains, limit }) => {
      try {
        const { rows, note } = await list("getAccounts", { dossierId, query: { bookyearId } });
        let accounts = rows.map(normalizeAccount);
        if (prefix) accounts = accounts.filter((a) => String(a.account ?? "").startsWith(prefix));
        if (contains) {
          const needle = contains.toLowerCase();
          accounts = accounts.filter((a) => JSON.stringify(a.names ?? "").toLowerCase().includes(needle));
        }
        return ok({ bookyearId, ...limitList(accounts, limit ?? 500), note });
      } catch (e) {
        return fail(e);
      }
    },
  );

  // 5. Account balances per period
  server.registerTool(
    "octopus_list_account_balances",
    {
      title: "Account amounts per period",
      description:
        "The amount Octopus stores per ledger account and bookyear period (its 'account amounts' sync feed), optionally only those changed since a timestamp. " +
        "Use it for totals per account, e.g. revenue (70) or costs (61) per period. Octopus does not document whether the value is the movement of the period or a running balance; " +
        "compare one account with octopus_list_account_history before relying on it. Octopus allows 48 calls per day.",
      inputSchema: {
        dossierId: dossierIdArg,
        since: timestamp.optional().describe("Only amounts modified since this moment (YYYY-MM-DD or YYYY-MM-DD HH:mm:ss). Leave out for everything."),
        bookyearId: z.number().int().optional().describe("Keep only this bookyear (filtered locally)"),
        prefix: z.string().regex(/^\d+$/).optional().describe("Keep only accounts whose number starts with these digits"),
        limit: limitArg(500),
      },
      annotations: READ_ONLY,
    },
    async ({ dossierId, since, bookyearId, prefix, limit }) => {
      try {
        let data: any;
        let note: string | undefined;
        try {
          ({ data } = await octopus.request("getModifiedAccountAmounts", {
            dossierId,
            query: { modifiedTimeStamp: since ? toOctopusTimestamp(since) : undefined },
          }));
        } catch (e) {
          if (!(e instanceof OctopusError && e.status === 404)) throw e;
          data = {};
          note = e.message;
        }
        const flat = (rows: any[]) =>
          (Array.isArray(rows) ? rows : []).map((r) => ({
            account: keyId(r.accountAmountKey?.accountKey),
            bookyearId: keyId(r.accountAmountKey?.bookyearPeriodKey?.bookyearKey),
            period: r.accountAmountKey?.bookyearPeriodKey?.bookyearPeriodNr ?? null,
            amount: r.balance ?? null,
          }));
        const keep = (r: { account: number | null; bookyearId: number | null }) =>
          (bookyearId === undefined || r.bookyearId === bookyearId) && (!prefix || String(r.account ?? "").startsWith(prefix));
        const modified = flat(data?.modified).filter(keep);
        const deleted = flat(data?.deleted).filter(keep);
        return ok({ since: since ?? null, ...limitList(modified, limit ?? 500), deleted, note });
      } catch (e) {
        return fail(e);
      }
    },
  );

  // 6. VAT codes
  server.registerTool(
    "octopus_list_vat_codes",
    {
      title: "VAT codes",
      description:
        "The VAT codes of the dossier: code, description, kind (purchase, sale, purchase credit note, sale credit note), base percentage and default sales account. " +
        "Use it to read VAT codes on bookings or to pick the right code for a new booking. Octopus allows only 2 calls per day, so the list is cached for hours.",
      inputSchema: { dossierId: dossierIdArg },
      annotations: READ_ONLY,
    },
    async ({ dossierId }) => {
      try {
        const { rows, note } = await list("getVatCodes", { dossierId });
        return ok({ vatCodes: rows.map(normalizeVatCode), note });
      } catch (e) {
        return fail(e);
      }
    },
  );

  // 7. Cost centres
  server.registerTool(
    "octopus_list_cost_centres",
    {
      title: "Cost centres",
      description:
        "The cost centres (analytical codes) of the dossier with ID, name and whether they are closed. Octopus allows only 2 calls per day, so the list is cached for hours.",
      inputSchema: { dossierId: dossierIdArg },
      annotations: READ_ONLY,
    },
    async ({ dossierId }) => {
      try {
        const { rows, note } = await list("getCostCentres", { dossierId });
        return ok({
          costCentres: rows.map((c) => ({ costCentreId: keyId(c.costCentreKey), name: pickName(c.description), names: c.description ?? null, closed: Boolean(c.closed) })),
          note,
        });
      } catch (e) {
        return fail(e);
      }
    },
  );

  // 8. Search relations
  server.registerTool(
    "octopus_search_relations",
    {
      title: "Find customers and suppliers",
      description:
        "Find relations (customers and suppliers) by name, VAT number, relation ID or external ID. Returns contact details, VAT status, IBAN, payment terms and whether the relation is a client, a supplier or both. " +
        "Octopus returns every relation that matches at least one of the given values, active or not. Give at least one value: searches are allowed 400 times per day, the unfiltered list only twice.",
      inputSchema: {
        dossierId: dossierIdArg,
        name: z.string().min(1).optional().describe("Relation name"),
        vatNumber: z.string().min(1).optional().describe("VAT number as stored in Octopus, e.g. BE0123.456.749"),
        relationId: z.number().int().optional().describe("Octopus relation ID"),
        externalRelationId: z.number().int().optional().describe("ID of the relation in the external system"),
        limit: limitArg(100),
      },
      annotations: READ_ONLY,
    },
    async ({ dossierId, name, vatNumber, relationId, externalRelationId, limit }) => {
      try {
        if (name === undefined && vatNumber === undefined && relationId === undefined && externalRelationId === undefined) {
          throw new OctopusError("Give at least one of name, vatNumber, relationId or externalRelationId. For the complete list use octopus_list_relations.");
        }
        const { rows, note } = await list("getRelations", {
          dossierId,
          query: { relationId, extRelationId: externalRelationId, name, vatNr: vatNumber },
        });
        return ok({ ...limitList(rows.map(normalizeRelation), limit ?? 100), note });
      } catch (e) {
        return fail(e);
      }
    },
  );

  // 9. All relations
  server.registerTool(
    "octopus_list_relations",
    {
      title: "All active relations",
      description:
        "Every active relation of the dossier, optionally only clients or only suppliers, or those whose name or city contains a text. " +
        "Octopus allows this unfiltered list only 2 times per day, so it is cached for hours; to look up one relation use octopus_search_relations instead.",
      inputSchema: {
        dossierId: dossierIdArg,
        kind: z.enum(["client", "supplier"]).optional().describe("Keep only clients or only suppliers"),
        contains: z.string().optional().describe("Keep only relations whose name, first name or city contains this text"),
        limit: limitArg(200),
      },
      annotations: READ_ONLY,
    },
    async ({ dossierId, kind, contains, limit }) => {
      try {
        const { rows, note } = await list("getRelations", { dossierId });
        let relations = rows.map(normalizeRelation);
        if (kind) relations = relations.filter((r) => r[kind]);
        if (contains) {
          const needle = contains.toLowerCase();
          relations = relations.filter((r) => [r.name, r.firstName, r.city].some((v) => (v ?? "").toLowerCase().includes(needle)));
        }
        return ok({ ...limitList(relations, limit ?? 200), note });
      } catch (e) {
        return fail(e);
      }
    },
  );

  // 10/11. Open receivables and payables
  const openTool = (kind: "client" | "supplier") => async (a: {
    dossierId?: number;
    bookyearId?: number;
    fromBookyearId?: number;
    fromPeriod?: number;
    toPeriod?: number;
    relationId?: number;
    externalRelationId?: number;
    overdueOnly?: boolean;
    limit?: number;
  }) => {
    try {
      const range = await reportRange(a);
      // OpenRelationQueryData: relationId -1 means "use externalRelationId"; both -1 means no relation filter.
      const body = { ...range, relationId: a.relationId ?? -1, externalRelationId: a.externalRelationId ?? -1 };
      const { rows, note } = await list(kind === "client" ? "getReportOpenClient" : "getReportOpenSupplier", { dossierId: a.dossierId, body });
      const asOf = today();
      let items = rows.map((r) => normalizeOpenItem(r, asOf));
      if (a.overdueOnly) items = items.filter((i) => (i.daysOverdue ?? 0) > 0);
      items.sort((x, y) => (y.daysOverdue ?? -Infinity) - (x.daysOverdue ?? -Infinity));
      return ok({ query: body, asOf, summary: agingSummary(items), ...limitList(items, a.limit ?? 200), note });
    } catch (e) {
      return fail(e);
    }
  };
  const openArgs = {
    ...rangeArgs,
    relationId: z.number().int().optional().describe("Only this relation (Octopus relation ID)"),
    externalRelationId: z.number().int().optional().describe("Only this relation, by external ID (used when relationId is left out)"),
    overdueOnly: z.boolean().optional().describe("Keep only items past their due date"),
    limit: limitArg(200),
  };
  server.registerTool(
    "octopus_list_open_receivables",
    {
      title: "Open customer items",
      description:
        "Octopus's open client report: unpaid customer documents with journal, document number, dates, open amount and days overdue, plus a total, aging buckets and the ten largest relations. " +
        "Use it for 'who still owes us money'. Rows carry relation IDs, not names; resolve them with octopus_search_relations. " +
        "The report covers the bookyear and period range you give (default: the current bookyear); pass fromBookyearId to include earlier years. Octopus allows 24 calls per day.",
      inputSchema: openArgs,
      annotations: READ_ONLY,
    },
    openTool("client"),
  );
  server.registerTool(
    "octopus_list_open_payables",
    {
      title: "Open supplier items",
      description:
        "Octopus's open supplier report: unpaid supplier documents with journal, document number, dates, open amount and days overdue, plus a total, aging buckets and the ten largest relations. " +
        "Use it for 'what do we still have to pay'. Rows carry relation IDs, not names; resolve them with octopus_search_relations. " +
        "The report covers the bookyear and period range you give (default: the current bookyear); pass fromBookyearId to include earlier years. Octopus allows 24 calls per day.",
      inputSchema: openArgs,
      annotations: READ_ONLY,
    },
    openTool("supplier"),
  );

  // 12/13/14. History reports
  const historyOut = (query: unknown, rows: any[], limit: number | undefined, note?: string) => {
    const lines = rows.map(normalizeHistoryLine);
    const debit = lines.reduce((s, l) => s + (l.debitAmount ?? 0), 0);
    const credit = lines.reduce((s, l) => s + (l.creditAmount ?? 0), 0);
    return ok({ query, totals: { debit: round2(debit), credit: round2(credit), debitMinusCredit: round2(debit - credit) }, ...limitList(lines, limit ?? 500), note });
  };
  const relationHistoryTool = (kind: "client" | "supplier") => async (a: {
    dossierId?: number;
    bookyearId?: number;
    fromBookyearId?: number;
    fromPeriod?: number;
    toPeriod?: number;
    relationId?: number;
    externalRelationId?: number;
    limit?: number;
  }) => {
    try {
      if (a.relationId === undefined && a.externalRelationId === undefined) {
        throw new OctopusError("Give relationId or externalRelationId (find it with octopus_search_relations).");
      }
      const range = await reportRange(a);
      // HistoryRelationQueryData: externalRelationId is used only when relationId is -1.
      const body = { ...range, relationId: a.relationId ?? -1, externalRelationId: a.externalRelationId ?? -1 };
      const { rows, note } = await list(kind === "client" ? "getReportHistoryClient" : "getReportHistorySupplier", { dossierId: a.dossierId, body });
      return historyOut(body, rows, a.limit, note);
    } catch (e) {
      return fail(e);
    }
  };
  const relationHistoryArgs = {
    ...rangeArgs,
    relationId: z.number().int().optional().describe("Octopus relation ID"),
    externalRelationId: z.number().int().optional().describe("External relation ID (used when relationId is left out)"),
    limit: limitArg(500),
  };
  server.registerTool(
    "octopus_list_customer_history",
    {
      title: "Customer account history",
      description:
        "Every booking on one customer's account in a bookyear and period range: journal, document number, date, debit and credit amount, reference and comment, with totals. " +
        "Use it to see what was invoiced to and paid by a customer. Octopus allows 24 calls per day.",
      inputSchema: relationHistoryArgs,
      annotations: READ_ONLY,
    },
    relationHistoryTool("client"),
  );
  server.registerTool(
    "octopus_list_supplier_history",
    {
      title: "Supplier account history",
      description:
        "Every booking on one supplier's account in a bookyear and period range: journal, document number, date, debit and credit amount, reference and comment, with totals. " +
        "Use it to see what a supplier invoiced and what was paid. Octopus allows 24 calls per day.",
      inputSchema: relationHistoryArgs,
      annotations: READ_ONLY,
    },
    relationHistoryTool("supplier"),
  );
  server.registerTool(
    "octopus_list_account_history",
    {
      title: "Ledger account history",
      description:
        "Every booking on one general ledger account in a bookyear and period range: journal, document number, date, debit and credit amount, reference and comment, with totals. " +
        "Use it to explain a balance, e.g. what sits on 613 this quarter. Octopus allows 24 calls per day.",
      inputSchema: {
        ...rangeArgs,
        account: z.number().int().describe("Ledger account number, e.g. 700000"),
        limit: limitArg(500),
      },
      annotations: READ_ONLY,
    },
    async (a) => {
      try {
        const range = await reportRange(a);
        const body = { ...range, accountNr: a.account };
        const { rows, note } = await list("getReportHistoryAccount", { dossierId: a.dossierId, body });
        return historyOut(body, rows, a.limit, note);
      } catch (e) {
        return fail(e);
      }
    },
  );

  // 15. One booking
  server.registerTool(
    "octopus_get_booking",
    {
      title: "One booking with its lines",
      description:
        "One booked document with all its lines. For a purchase (A) or sales (V) journal: relation, dates, total, currency, reference and per line the account, base amount, VAT code and VAT amount. " +
        "For a financial (F) or miscellaneous (D) journal: per line the type (account, client or supplier), account or relation, amount and reference. " +
        "Use it after a report gave you the journal key and document number. Octopus allows only 10 calls per day for each of the two kinds.",
      inputSchema: {
        dossierId: dossierIdArg,
        bookyearId: z.number().int().describe("Bookyear ID"),
        journalKey: z.string().regex(/^[AVFDavfd]\w*$/, "A journal key starts with A, V, F or D").describe("Journal key, e.g. V1, A1, F1 or D1"),
        documentNr: z.number().int().describe("Document number in that journal"),
      },
      annotations: READ_ONLY,
    },
    async ({ dossierId, bookyearId, journalKey, documentNr }) => {
      try {
        const kind = journalKey.charAt(0).toUpperCase();
        const opId = kind === "A" || kind === "V" ? "getBuySellBooking" : "getFinancialDiversBooking";
        const { data } = await octopus.request(opId, { dossierId, query: { bookyearId, journalKey, documentSeqNr: documentNr } });
        return ok({ journalType: JOURNAL_TYPES[kind], booking: data });
      } catch (e) {
        return fail(e);
      }
    },
  );

  // 16. Modified bookings
  server.registerTool(
    "octopus_list_modified_bookings",
    {
      title: "Booking lines changed since a moment",
      description:
        "Booking lines created or changed since a timestamp, for one bookyear and one journal type: document, date, account, relation ID, booking amount, VAT section and cost centre, plus the documents deleted since then. " +
        "Use it for 'what was booked this week' or to read all lines of a journal type (since 1980-01-01). " +
        "Octopus asks for one bookyear and one journal type per call; bookyearId -1 with journalType all is meant only for small recent ranges across everything. Octopus allows 48 calls per day.",
      inputSchema: {
        dossierId: dossierIdArg,
        bookyearId: z.number().int().describe("Bookyear ID, or -1 for all bookyears (only together with journalType all)"),
        journalType: z.enum(["purchases", "sales", "financial", "miscellaneous", "all"]).describe("Journal type; all only together with bookyearId -1"),
        since: timestamp.describe("Changed since this moment (YYYY-MM-DD or YYYY-MM-DD HH:mm:ss). 1980-01-01 returns everything."),
        until: timestamp.optional().describe("Optional end of the time range"),
        limit: limitArg(500),
      },
      annotations: READ_ONLY,
    },
    async ({ dossierId, bookyearId, journalType, since, until, limit }) => {
      try {
        if ((bookyearId === -1) !== (journalType === "all")) {
          throw new OctopusError("bookyearId -1 and journalType all go together: use both for a recent change feed, or name one bookyear and one journal type.");
        }
        let data: any;
        let note: string | undefined;
        try {
          ({ data } = await octopus.request("getReportModifiedBooking", {
            dossierId,
            path: { bookyearId },
            query: {
              journalTypeId: MODIFIED_JOURNAL_TYPES[journalType],
              modifiedTimeStamp: toOctopusTimestamp(since),
              modifiedTimeStampTo: until ? toOctopusTimestamp(until) : undefined,
            },
          }));
        } catch (e) {
          if (!(e instanceof OctopusError && e.status === 404)) throw e;
          data = {};
          note = e.message;
        }
        const lines = (Array.isArray(data?.modifiedBookings) ? data.modifiedBookings : []).map(normalizeBookingLine);
        const deleted = (Array.isArray(data?.deletedBookings) ? data.deletedBookings : []).map((d: any) => ({
          bookyearId: keyId(d.bookyearKey),
          journalType: d.journalType ?? null,
          journalNr: d.journalSequenceNr ?? null,
          documentNr: d.documentSequenceNr ?? null,
        }));
        return ok({ bookyearId, journalType, since, until: until ?? null, ...limitList(lines, limit ?? 500), deletedDocuments: deleted, note });
      } catch (e) {
        return fail(e);
      }
    },
  );

  // 17. Financial journal balance
  server.registerTool(
    "octopus_get_journal_balance",
    {
      title: "Balance of a financial journal",
      description:
        "The balance Octopus holds for one financial journal (a bank account or cash book) in a bookyear. Use it to compare the books with a bank statement. " +
        "Find the journal key with octopus_list_journals. Octopus allows 24 calls per day.",
      inputSchema: {
        dossierId: dossierIdArg,
        bookyearId: z.number().int().describe("Bookyear ID"),
        journalKey: z.string().min(1).describe("Financial journal key, e.g. F1"),
      },
      annotations: READ_ONLY,
    },
    async ({ dossierId, bookyearId, journalKey }) => {
      try {
        const { data } = await octopus.request("getFinancialJournalBalance", { dossierId, path: { bookyearId, journalKey } });
        return ok({ bookyearId: keyId(data?.bookyearKey) ?? bookyearId, journalKey: data?.journalKey ?? journalKey, balance: data?.balance ?? null });
      } catch (e) {
        return fail(e);
      }
    },
  );

  // 18. Unbalanced invoices (bank module)
  server.registerTool(
    "octopus_list_unbalanced_invoices",
    {
      title: "Invoices not yet matched with a payment",
      description:
        "The invoices Octopus's bank module lists as not yet balanced against a payment: journal, document number, dates, amount, relation name, reference and whether it is a credit. " +
        "Unlike the open item reports this list carries the relation name and needs no bookyear. Filter by journal key prefix (A purchases, V sales) or relation name. Octopus allows 48 calls per day.",
      inputSchema: {
        dossierId: dossierIdArg,
        journalPrefix: z.string().optional().describe("Keep only journals whose key starts with this, e.g. A or V1"),
        relationContains: z.string().optional().describe("Keep only invoices whose relation name contains this text"),
        dueBefore: isoDate.optional().describe("Keep only invoices with an expiry date before this date"),
        limit: limitArg(200),
      },
      annotations: READ_ONLY,
    },
    async ({ dossierId, journalPrefix, relationContains, dueBefore, limit }) => {
      try {
        // The OpenAPI document defines no 404 for this operation, so a 404 is an error here, not "nothing found".
        const { data } = await octopus.request("getUnbalancedInvoices", { dossierId });
        let items = (Array.isArray(data) ? data : []).map(normalizeUnbalancedInvoice);
        if (journalPrefix) items = items.filter((i) => (i.journalKey ?? "").toUpperCase().startsWith(journalPrefix.toUpperCase()));
        if (relationContains) items = items.filter((i) => (i.relationName ?? "").toLowerCase().includes(relationContains.toLowerCase()));
        if (dueBefore) items = items.filter((i) => i.expiryDate !== null && i.expiryDate < dueBefore);
        const total = round2(items.reduce((s, i) => s + (i.amount ?? 0), 0));
        return ok({ totalAmount: total, ...limitList(items, limit ?? 200) });
      } catch (e) {
        return fail(e);
      }
    },
  );

  // 19. Reminders
  server.registerTool(
    "octopus_list_reminders",
    {
      title: "Payment reminder information",
      description:
        "Octopus's reminder (rappel) information for an expiration date: per relation the contact details and the invoices to remind, each with open amount, expiration date, reference and the reminders already made. " +
        "Use it to prepare a dunning round or to see who is late. Nothing is sent. Octopus allows 400 calls per day.",
      inputSchema: {
        dossierId: dossierIdArg,
        expirationDate: isoDate.optional().describe("Expiration date to evaluate (default: today)"),
        limit: limitArg(100),
      },
      annotations: READ_ONLY,
    },
    async ({ dossierId, expirationDate, limit }) => {
      try {
        const date = expirationDate ?? today();
        const { rows, note } = await list("getRappelInformation", { dossierId, query: { expirationDate: date } });
        const relations = rows.map((r) => {
          const invoices = (Array.isArray(r.invoiceList) ? r.invoiceList : []).map((i: any) => ({
            bookyearId: keyId(i.bookyearKey),
            journalKey: orNull(i.journalKey),
            documentNr: i.documentSequenceNr ?? null,
            documentDate: orNull(i.documentDate),
            expirationDate: orNull(i.expirationDate),
            openAmount: (i.openAmount ?? null) as number | null,
            currencyCode: orNull(i.currencyCode),
            reference: orNull(i.reference),
            comment: orNull(i.comment),
            reminders: (Array.isArray(i.rappelInfoList) ? i.rappelInfoList : []).map((x: any) => ({ reminderNr: x.rappelId ?? null, date: orNull(x.rappelDate) })),
          }));
          return {
            relation: r.relation ? normalizeRelation(r.relation) : null,
            openAmount: round2(invoices.reduce((s: number, i: { openAmount: number | null }) => s + (i.openAmount ?? 0), 0)),
            invoices,
          };
        });
        relations.sort((a, b) => Math.abs(b.openAmount) - Math.abs(a.openAmount));
        return ok({
          expirationDate: date,
          totalOpenAmount: round2(relations.reduce((s, r) => s + r.openAmount, 0)),
          ...limitList(relations, limit ?? 100),
          note,
        });
      } catch (e) {
        return fail(e);
      }
    },
  );

  // ---- Write tools (only with OCTOPUS_ALLOW_WRITE=1) ----
  if (!octopus.config.allowWrite) return;

  server.registerTool(
    "octopus_upsert_relation",
    {
      title: "Create or update a relation",
      description:
        "Writes: creates a customer or supplier in Octopus, or updates an existing one. With relationId (or, when that is left out, externalRelationId) Octopus looks the relation up first and merges the given fields into it; " +
        "when nothing is found it creates a new relation. Octopus warns that updating by external ID can damage the books when the ID points at the wrong relation, so prefer relationId. " +
        "Returns the created relation, or a confirmation of the update. Octopus allows 400 calls per day.",
      inputSchema: {
        dossierId: dossierIdArg,
        relationId: z.number().int().optional().describe("Octopus relation ID of the relation to update. Leave out to create."),
        externalRelationId: z.number().int().optional().describe("ID of the relation in your own system"),
        name: z.string().min(1).describe("Relation name"),
        firstName: z.string().optional(),
        client: z.boolean().optional().describe("True when the relation is a customer"),
        supplier: z.boolean().optional().describe("True when the relation is a supplier"),
        vatNumber: z.string().optional().describe("VAT number; Belgian numbers as BE0xxx.xxx.xxx"),
        vatType: z
          .number()
          .int()
          .optional()
          .describe("VAT liability: 0 unknown, 1 Belgian VAT payer, 4 intra-community, 6 outside EU, 7 private BE, 8 private EU, 9 private non-EU, 10 not liable"),
        streetAndNr: z.string().optional(),
        postalCode: z.string().optional(),
        city: z.string().optional(),
        country: z.string().length(2).optional().describe("Country code, e.g. BE"),
        email: z.string().optional(),
        telephone: z.string().optional(),
        mobile: z.string().optional(),
        contactPerson: z.string().optional(),
        ibanAccountNr: z.string().optional().describe("IBAN"),
        bicCode: z.string().optional(),
        currencyCode: z.string().length(3).optional().describe("Currency code (default EUR)"),
        expirationType: z.number().int().optional().describe("Payment term type: 1 end of month, 2 after invoice date"),
        expirationDays: z.number().int().optional().describe("Number of days for the payment term"),
        remarks: z.string().optional(),
        active: z.boolean().optional(),
      },
      annotations: WRITE_UPDATE,
    },
    async (a) => {
      try {
        const ident: Record<string, unknown> = {};
        if (a.relationId !== undefined) ident.relationKey = { id: a.relationId };
        if (a.externalRelationId !== undefined) ident.externalRelationId = a.externalRelationId;
        const body: Record<string, unknown> = { relationIdentificationServiceData: ident, currencyCode: a.currencyCode ?? "EUR", name: a.name };
        const copy = (from: keyof typeof a, to: string) => {
          if (a[from] !== undefined) body[to] = a[from];
        };
        copy("firstName", "firstName");
        copy("client", "client");
        copy("supplier", "supplier");
        copy("vatNumber", "vatNr");
        copy("vatType", "vatType");
        copy("streetAndNr", "streetAndNr");
        copy("postalCode", "postalCode");
        copy("city", "city");
        copy("country", "country");
        copy("email", "email");
        copy("telephone", "telephone");
        copy("mobile", "mobile");
        copy("contactPerson", "contactPerson");
        copy("ibanAccountNr", "ibanAccountNr");
        copy("bicCode", "bicCode");
        copy("expirationType", "expirationType");
        copy("expirationDays", "expirationDays");
        copy("remarks", "remarks");
        copy("active", "active");
        const { status, data } = await octopus.request("insertUpdateRelation", { dossierId: a.dossierId, body });
        // 201: created, body is the relation. 204: updated, no body.
        return ok({ result: status === 201 ? "created" : "updated", httpStatus: status, relation: data ? normalizeRelation(data) : null });
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    "octopus_create_booking",
    {
      title: "Book a purchase or sales document",
      description:
        "Writes: books one purchase invoice (journal A) or sales invoice (journal V) into the dossier's ledger, with its ledger lines. No file is attached and nothing is sent to the relation. " +
        "For a credit note the total amount is negative while the line amounts stay positive. The journal must be open and not in use by another user. " +
        "Check the bookyear, period, journal, accounts and VAT codes with the list tools first, and confirm the figures with the user. Returns the HTTP status Octopus answered (201 when booked). Octopus allows 400 calls per day.",
      inputSchema: {
        dossierId: dossierIdArg,
        bookyearId: z.number().int().describe("Bookyear ID"),
        journalKey: z.string().regex(/^[AVav]\w*$/, "Use a purchase (A) or sales (V) journal").describe("Journal key, e.g. A1 or V1"),
        documentNr: z.number().int().describe("Document number in the journal (see lastBookedDocumentNr in octopus_list_journals)"),
        period: z.number().int().describe("Bookyear period number the document is booked in"),
        relationId: z.number().int().optional().describe("Octopus relation ID of the customer or supplier"),
        externalRelationId: z.number().int().optional().describe("External relation ID, when relationId is not known"),
        documentDate: isoDate.describe("Invoice date"),
        expiryDate: isoDate.describe("Due date"),
        amount: z.number().describe("Total of the document including VAT; negative for a credit note"),
        currencyCode: z.string().length(3).optional().describe("Currency code (default EUR)"),
        exchangeRate: z.number().positive().optional().describe("Exchange rate (default 1)"),
        reference: z.string().optional().describe("Reference, e.g. the supplier's invoice number or a structured payment reference"),
        comment: z.string().optional(),
        lines: z
          .array(
            z.object({
              account: z.number().int().describe("Ledger account number"),
              baseAmount: z.number().describe("Amount excluding VAT (positive, also on a credit note)"),
              vatCode: z.string().optional().describe("VAT code from octopus_list_vat_codes"),
              vatAmount: z.number().optional().describe("VAT amount of the line"),
              comment: z.string().optional(),
              costCentreId: z.number().int().optional(),
            }),
          )
          .min(1)
          .describe("Ledger lines of the document"),
      },
      annotations: WRITE_CREATE,
    },
    async (a) => {
      try {
        if (a.relationId === undefined && a.externalRelationId === undefined) {
          throw new OctopusError("Give relationId or externalRelationId (find it with octopus_search_relations).");
        }
        const ident: Record<string, unknown> = {};
        if (a.relationId !== undefined) ident.relationKey = { id: a.relationId };
        if (a.externalRelationId !== undefined) ident.externalRelationId = a.externalRelationId;
        const booking: Record<string, unknown> = {
          bookyearKey: { id: a.bookyearId },
          journalKey: a.journalKey,
          documentSequenceNr: a.documentNr,
          relationIdentificationServiceData: ident,
          bookyearPeriodeNr: a.period,
          documentDate: a.documentDate,
          expiryDate: a.expiryDate,
          amount: a.amount,
          currencyCode: a.currencyCode ?? "EUR",
          exchangeRate: a.exchangeRate ?? 1,
          bookingLines: a.lines.map((l) => ({
            accountKey: l.account,
            baseAmount: l.baseAmount,
            ...(l.vatCode !== undefined ? { vatCodeKey: l.vatCode } : {}),
            ...(l.vatAmount !== undefined ? { vatAmount: l.vatAmount } : {}),
            ...(l.comment !== undefined ? { comment: l.comment } : {}),
            ...(l.costCentreId !== undefined ? { costCentreKey: { id: l.costCentreId } } : {}),
          })),
        };
        if (a.reference !== undefined) booking.reference = a.reference;
        if (a.comment !== undefined) booking.comment = a.comment;
        const { status } = await octopus.request("insertBuySellBooking", { dossierId: a.dossierId, body: { buySellBookingServiceData: booking } });
        return ok({ result: "booked", httpStatus: status, bookyearId: a.bookyearId, journalKey: a.journalKey, documentNr: a.documentNr });
      } catch (e) {
        return fail(e);
      }
    },
  );
}

export const READ_TOOL_NAMES = [
  "octopus_list_dossiers",
  "octopus_list_bookyears",
  "octopus_list_journals",
  "octopus_list_accounts",
  "octopus_list_account_balances",
  "octopus_list_vat_codes",
  "octopus_list_cost_centres",
  "octopus_search_relations",
  "octopus_list_relations",
  "octopus_list_open_receivables",
  "octopus_list_open_payables",
  "octopus_list_customer_history",
  "octopus_list_supplier_history",
  "octopus_list_account_history",
  "octopus_get_booking",
  "octopus_list_modified_bookings",
  "octopus_get_journal_balance",
  "octopus_list_unbalanced_invoices",
  "octopus_list_reminders",
] as const;

export const WRITE_TOOL_NAMES = ["octopus_upsert_relation", "octopus_create_booking"] as const;

export const TOOL_NAMES = [...READ_TOOL_NAMES, ...WRITE_TOOL_NAMES] as const;
