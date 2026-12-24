import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { CbsoClient, CbsoError, configFromEnv, parseEnterpriseNumber, requireEnterpriseNumber } from "./client.js";
import { ADDRESS_TYPES, JOINT_COMMITTEES, LEGAL_FORMS, MANDATE_FUNCTIONS, MODELS } from "./codes.js";

export const SERVER_INFO = { name: "belgian-mcp-nbb-cbso", version: "0.1.0" };

export const INSTRUCTIONS =
  "Read-only access to the annual accounts that Belgian companies and associations filed with the Central Balance Sheet Office " +
  "(Balanscentrale / Centrale des bilans) of the National Bank of Belgium. This is public data about any Belgian legal entity, " +
  "looked up by its 10-digit enterprise (KBO/BCE) number. Typical flow: nbb_cbso_list_filings, then nbb_cbso_get_key_figures " +
  "or nbb_cbso_get_figure_history. Structured figures (JSON) exist only for XBRL filings filed from 4 April 2022; " +
  "older or PDF-only filings can still be fetched with nbb_cbso_get_filing_pdf. Amounts are in the filing's currency (almost always EUR), " +
  "staff in full-time equivalents. Nothing can be changed through this server.";

let shared: CbsoClient | null = null;
export function sharedCbsoClient(): CbsoClient {
  if (!shared) shared = new CbsoClient(configFromEnv());
  return shared;
}

export function createServer(cbso: CbsoClient = sharedCbsoClient()): McpServer {
  const server = new McpServer(SERVER_INFO, { instructions: INSTRUCTIONS });
  registerTools(server, cbso);
  return server;
}

// ---------- helpers ----------

function ok(data: unknown) {
  return { content: [{ type: "text" as const, text: JSON.stringify(data, null, 1) }] };
}
function fail(e: unknown) {
  const message = e instanceof Error ? e.message : String(e);
  const status = e instanceof CbsoError ? e.status : undefined;
  return { content: [{ type: "text" as const, text: JSON.stringify(status ? { error: message, httpStatus: status } : { error: message }) }], isError: true };
}
const READ_ONLY = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true } as const;
const OFFLINE = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false } as const;

const str = (v: unknown): string | null => (v === undefined || v === null || v === "" ? null : String(v));

/** Code lists carry prefixes such as "lgf:m" in the NBB workbook; the web services may or may not send them. */
export function bareCode(code: unknown): string {
  return String(code ?? "").trim().replace(/^[a-z]{2,5}:m/i, "");
}

export function legalFormName(code: unknown): string | null {
  return LEGAL_FORMS[bareCode(code)]?.en ?? null;
}
export function modelName(code: unknown): string | null {
  return MODELS[String(code ?? "").trim()]?.en ?? null;
}

const MAX_PDF_BYTES = 10 * 1024 * 1024;
const MAX_LIST = 200;

// ---------- references (filings) ----------

export interface Filing {
  reference: string;
  depositDate: string | null;
  periodStart: string | null;
  periodEnd: string | null;
  fiscalYear: number | null;
  model: string | null;
  modelName: string | null;
  depositType: string | null;
  language: string | null;
  currency: string | null;
  enterpriseNumber: string | null;
  enterpriseName: string | null;
  address: { street: string | null; number: string | null; box: string | null; postalCode: string | null; city: string | null; countryCode: string | null } | null;
  legalForm: string | null;
  legalFormName: string | null;
  legalSituation: string | null;
  passedLegalValidation: boolean | null;
  generalAssemblyDate: string | null;
  dataVersion: string | null;
  improvementDate: string | null;
  correctedData: string | null;
}

/** Field names from the Reference schema of the authentic API (developer portal OpenAPI). */
export function normalizeReference(r: any): Filing {
  const ex = r?.ExerciseDates ?? {};
  // The OpenAPI schema spells StartDate/EndDate, the technical guide's sample startDate/endDate. Read both.
  const start = str(ex.StartDate ?? ex.startDate);
  const end = str(ex.EndDate ?? ex.endDate);
  const a = r?.Address;
  return {
    reference: String(r?.ReferenceNumber ?? ""),
    depositDate: str(r?.DepositDate),
    periodStart: start,
    periodEnd: end,
    fiscalYear: end && /^\d{4}/.test(end) ? Number(end.slice(0, 4)) : null,
    model: str(r?.ModelType),
    modelName: modelName(r?.ModelType),
    depositType: str(r?.DepositType),
    language: str(r?.Language),
    currency: str(r?.Currency),
    enterpriseNumber: str(r?.EnterpriseNumber),
    enterpriseName: str(r?.EnterpriseName),
    address: a
      ? { street: str(a.Street), number: str(a.Number), box: str(a.Box), postalCode: str(a.PostalCode), city: str(a.City), countryCode: str(a.CountryCode) }
      : null,
    legalForm: str(r?.LegalForm),
    legalFormName: legalFormName(r?.LegalForm),
    legalSituation: str(r?.LegalSituation),
    passedLegalValidation: typeof r?.FullFillLegalValidation === "boolean" ? r.FullFillLegalValidation : null,
    generalAssemblyDate: str(r?.GeneralAssemblyDate),
    dataVersion: str(r?.DataVersion),
    improvementDate: str(r?.ImprovementDate),
    correctedData: str(r?.CorrectedData),
  };
}

/** Newest exercise first; within one exercise, the latest deposit first. */
export function sortFilings(list: Filing[]): Filing[] {
  return [...list].sort(
    (a, b) => (b.periodEnd ?? "").localeCompare(a.periodEnd ?? "") || (b.depositDate ?? "").localeCompare(a.depositDate ?? "") || b.reference.localeCompare(a.reference),
  );
}

/**
 * True when the model holds annual accounts: not a complementary deposit, not an "other documents" model
 * (ids with -o, e.g. m01-o) and not a stand-alone social balance model (m91, m92), per the NBB code list.
 */
export function holdsAccounts(f: Filing): boolean {
  if (f.depositType === "Complementary") return false;
  const name = f.modelName ?? "";
  return !/other documents/i.test(name) && !/^(abbreviated|full) model for social balance/i.test(name);
}

/**
 * The filing whose figures count for one exercise: among initial filings and corrections of the
 * annual accounts for that fiscal year, the one deposited last. Returns null when there is none.
 */
export function pickFiling(list: Filing[], year?: number): Filing | null {
  const candidates = sortFilings(list.filter(holdsAccounts));
  if (!candidates.length) return null;
  const target = year ?? candidates[0].fiscalYear;
  return candidates.find((f) => f.fiscalYear === target) ?? null;
}

// ---------- rubrics ----------

export interface Rubric {
  code: string;
  value: string;
  period: string | null;
  dataType: string | null;
  typeAmount: string | null;
}

/** RubricType from the NBB's AccountingData definition: Code, Value, Period (N / NM1), DataType, TypeAmount. */
export function rubricsOf(data: any): Rubric[] {
  const raw: any[] = Array.isArray(data?.Rubrics) ? data.Rubrics : [];
  return raw.map((r) => ({
    code: String(r?.Code ?? ""),
    value: String(r?.Value ?? ""),
    period: str(r?.Period),
    dataType: str(r?.DataType),
    typeAmount: str(r?.TypeAmount),
  }));
}

export function numeric(value: string): number | null {
  if (value === "" || value === null || value === undefined) return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

/**
 * Headline rubric codes, as printed in the NBB's standard models (full, abbreviated and micro, companies with capital, release 2021 v8).
 * A code that a model does not contain, or that the company left empty, comes back as null.
 */
export const KEY_FIGURES: { key: string; codes: string[]; en: string; nl: string }[] = [
  { key: "totalAssets", codes: ["20/58"], en: "Total assets", nl: "Totaal van de activa" },
  { key: "fixedAssets", codes: ["21/28"], en: "Fixed assets", nl: "Vaste activa" },
  { key: "currentAssets", codes: ["29/58"], en: "Current assets", nl: "Vlottende activa" },
  { key: "tradeReceivables", codes: ["40"], en: "Trade receivables within one year", nl: "Handelsvorderingen op ten hoogste een jaar" },
  { key: "cash", codes: ["54/58"], en: "Cash at bank and in hand", nl: "Liquide middelen" },
  { key: "equity", codes: ["10/15"], en: "Equity", nl: "Eigen vermogen" },
  { key: "debts", codes: ["17/49"], en: "Amounts payable (debts)", nl: "Schulden" },
  { key: "debtsOverOneYear", codes: ["17"], en: "Amounts payable after more than one year", nl: "Schulden op meer dan een jaar" },
  { key: "debtsWithinOneYear", codes: ["42/48"], en: "Amounts payable within one year", nl: "Schulden op ten hoogste een jaar" },
  { key: "suppliers", codes: ["440/4"], en: "Suppliers", nl: "Leveranciers" },
  { key: "turnover", codes: ["70"], en: "Turnover (optional in abbreviated and micro models)", nl: "Omzet" },
  { key: "grossMargin", codes: ["9900"], en: "Gross margin (abbreviated and micro models)", nl: "Brutomarge" },
  { key: "operatingIncome", codes: ["70/76A"], en: "Operating income (full model)", nl: "Bedrijfsopbrengsten" },
  { key: "operatingCharges", codes: ["60/66A"], en: "Operating charges (full model)", nl: "Bedrijfskosten" },
  { key: "remuneration", codes: ["62"], en: "Remuneration, social security costs and pensions", nl: "Bezoldigingen, sociale lasten en pensioenen" },
  { key: "operatingResult", codes: ["9901"], en: "Operating profit (loss)", nl: "Bedrijfswinst (bedrijfsverlies)" },
  { key: "resultBeforeTax", codes: ["9903"], en: "Profit (loss) for the period before taxes", nl: "Winst (verlies) van het boekjaar voor belasting" },
  { key: "incomeTaxes", codes: ["67/77"], en: "Income taxes", nl: "Belastingen op het resultaat" },
  { key: "result", codes: ["9904"], en: "Profit (loss) for the period", nl: "Winst (verlies) van het boekjaar" },
  { key: "staffFte", codes: ["9087", "1003"], en: "Average staff in full-time equivalents (9087 in the notes, else 1003 in the social balance)", nl: "Gemiddeld personeelsbestand in VTE" },
];

export interface FigureValue {
  value: number | null;
  code: string | null;
}

/**
 * Value of the first listed code present for the given period ("N" current, "NM1" previous).
 * The AccountingData definition says Period is N, NM1 "otherwise absent", so a rubric without a period never counts as N.
 */
export function figure(rubrics: Rubric[], codes: string[], period: "N" | "NM1"): FigureValue {
  for (const code of codes) {
    const hit = rubrics.find((r) => r.code === code && r.period === period);
    if (hit) return { value: numeric(hit.value), code };
  }
  return { value: null, code: null };
}

export function keyFigures(rubrics: Rubric[]) {
  const current: Record<string, number | null> = {};
  const previous: Record<string, number | null> = {};
  const codes: Record<string, string | null> = {};
  for (const k of KEY_FIGURES) {
    const n = figure(rubrics, k.codes, "N");
    const p = figure(rubrics, k.codes, "NM1");
    current[k.key] = n.value;
    previous[k.key] = p.value;
    codes[k.key] = n.code ?? p.code ?? k.codes[0];
  }
  return { current, previous, codes };
}

// ---------- entity data from the JSON ----------

function addressOf(a: any) {
  if (!a) return null;
  const type = str(a.AddressType);
  return {
    type,
    typeName: type ? (ADDRESS_TYPES[bareCode(type)]?.nl ?? null) : null,
    street: str(a.Street),
    number: str(a.Number),
    box: str(a.Box),
    // The AccountingData definition has City and Country (code-list values) plus Other* free text when the value is not in a list.
    city: str(a.City),
    country: str(a.Country),
    otherCity: str(a.OtherCity),
    otherPostalCode: str(a.OtherPostalCode),
    otherCountry: str(a.OtherCountry),
  };
}

function mandatesOf(list: any): { function: string | null; functionName: string | null; start: string | null; end: string | null }[] {
  return (Array.isArray(list) ? list : []).map((m) => {
    const fn = str(m?.FunctionMandate) ?? str(m?.OtherFunctionMandate);
    const known = str(m?.FunctionMandate) ? MANDATE_FUNCTIONS[bareCode(m.FunctionMandate)] : undefined;
    return {
      function: fn,
      functionName: known ? `${known.nl} / ${known.fr}` : str(m?.OtherFunctionMandate),
      start: str(m?.MandateDates?.StartDate),
      end: str(m?.MandateDates?.EndDate),
    };
  });
}

export function administratorsOf(data: any) {
  const adm = data?.Administrators ?? {};
  const natural = (Array.isArray(adm.NaturalPersons) ? adm.NaturalPersons : []).map((p: any) => ({
    kind: "natural person" as const,
    name: [str(p?.Person?.FirstName), str(p?.Person?.LastName)].filter(Boolean).join(" "),
    profession: str(p?.Profession),
    mandates: mandatesOf(p?.Mandates),
  }));
  const legal = (Array.isArray(adm.LegalPersons) ? adm.LegalPersons : []).map((p: any) => ({
    kind: "legal person" as const,
    name: str(p?.Entity?.Name),
    identifier: str(p?.Entity?.Identifier),
    mandates: mandatesOf(p?.Mandates),
    representatives: (Array.isArray(p?.Representatives) ? p.Representatives : []).map((r: any) => ({
      name: [str(r?.FirstName), str(r?.LastName)].filter(Boolean).join(" "),
      profession: str(r?.Profession),
    })),
  }));
  return [...natural, ...legal];
}

function rightsOf(list: any) {
  return (Array.isArray(list) ? list : []).map((r: any) => ({
    line: str(r?.Line),
    nature: str(r?.Nature),
    votingRightsWithSecurities: str(r?.NumberSecuritiesAttached),
    votingRightsWithoutSecurities: str(r?.NumberNotSecuritiesAttached),
    percentage: str(r?.Percentage),
  }));
}

export function shareholdersOf(data: any) {
  const sh = data?.Shareholders ?? {};
  const entities = (Array.isArray(sh.EntityShareHolders) ? sh.EntityShareHolders : []).map((s: any) => ({
    kind: "legal person" as const,
    name: str(s?.Entity?.Name),
    identifier: str(s?.Entity?.Identifier),
    rightsHeld: rightsOf(s?.RightsHeld),
  }));
  const people = (Array.isArray(sh.IndividualShareHolders) ? sh.IndividualShareHolders : []).map((s: any) => ({
    kind: "natural person" as const,
    name: [str(s?.Person?.FirstName), str(s?.Person?.LastName)].filter(Boolean).join(" "),
    rightsHeld: rightsOf(s?.RightsHeld),
  }));
  return [...entities, ...people];
}

export function participationsOf(data: any) {
  return (Array.isArray(data?.ParticipatingInterests) ? data.ParticipatingInterests : []).map((p: any) => ({
    name: str(p?.Entity?.Name),
    identifier: str(p?.Entity?.Identifier),
    legalForm: str(p?.EntityLegalForm) ?? str(p?.OtherLegalForm),
    accountDate: str(p?.AccountDate),
    currency: str(p?.Currency),
    equity: numeric(String(p?.Equity ?? "")),
    netResult: numeric(String(p?.NetResult ?? "")),
    held: (Array.isArray(p?.ParticipatingInterestHeld) ? p.ParticipatingInterestHeld : []).map((h: any) => ({
      line: str(h?.Line),
      nature: str(h?.Nature),
      number: str(h?.Number),
      percentageDirect: str(h?.PercentageDirectlyHeld),
      percentageViaSubsidiaries: str(h?.PercentageSubsidiaries),
    })),
  }));
}

export function profileOf(data: any) {
  const lf = data?.LegalForm ?? {};
  const lfCode = str(lf.LegalFormCode);
  return {
    reference: str(data?.ReferenceNumber),
    enterpriseName: str(data?.EnterpriseName),
    address: addressOf(data?.Address),
    legalForm: lfCode ?? str(lf.LegalForm),
    legalFormName: lfCode ? legalFormName(lfCode) : str(lf.LegalForm),
    jointCommittees: (Array.isArray(data?.JointCommittees) ? data.JointCommittees : []).map((j: any) => {
      const code = str(j?.JointCommitteeCode);
      const known = code ? JOINT_COMMITTEES[bareCode(code)] : undefined;
      return { code: code ?? str(j?.JointCommittee), name: known ? `${known.nl} / ${known.fr}` : str(j?.JointCommittee) };
    }),
    counts: {
      rubrics: Array.isArray(data?.Rubrics) ? data.Rubrics.length : 0,
      administrators: administratorsOf(data).length,
      shareholders: shareholdersOf(data).length,
      participatingInterests: participationsOf(data).length,
    },
  };
}

// ---------- shared inputs ----------

const enterpriseNumber = z
  .string()
  .min(9)
  .max(20)
  .describe("Belgian enterprise (KBO/BCE) number, e.g. 0203.201.340 or BE0203201340. VAT numbers work too.");
const referenceNumber = z.string().min(4).max(40).describe("Filing reference number from nbb_cbso_list_filings, e.g. 2021-00000148");
const fiscalYear = z
  .number()
  .int()
  .min(1978)
  .max(2040)
  .describe("Fiscal year = calendar year in which the exercise ended. Omit for the latest filed exercise.");

const filingTarget = {
  reference: referenceNumber.optional(),
  enterprise_number: enterpriseNumber.optional(),
  year: fiscalYear.optional(),
};

// ---------- tools ----------

export const TOOL_NAMES: string[] = [];

export function registerTools(server: McpServer, cbso: CbsoClient) {
  const register: typeof server.registerTool = ((name: string, config: any, cb: any) => {
    if (!TOOL_NAMES.includes(name)) TOOL_NAMES.push(name);
    return server.registerTool(name, config, cb);
  }) as any;

  /** Resolve either a reference or an enterprise number (+ year) to one filing reference. */
  async function resolve(args: { reference?: string; enterprise_number?: string; year?: number }): Promise<{ reference: string; filing: Filing | null }> {
    if (args.reference) return { reference: args.reference.trim(), filing: null };
    if (!args.enterprise_number) throw new CbsoError("Give either reference or enterprise_number.");
    const refs = (await cbso.listReferences(args.enterprise_number, args.year)).map(normalizeReference);
    const filing = pickFiling(refs, args.year);
    if (!filing) {
      throw new CbsoError(
        args.year
          ? `No annual accounts filed for fiscal year ${args.year} by ${args.enterprise_number} (${refs.length} filing(s) in total for that year query).`
          : `No annual accounts found for ${args.enterprise_number} at the NBB.`,
      );
    }
    return { reference: filing.reference, filing };
  }

  register(
    "nbb_cbso_list_filings",
    {
      title: "Filings of a company at the NBB",
      description:
        "All filings (neerleggingen / dépôts) of one Belgian legal entity at the Central Balance Sheet Office, newest exercise first: " +
        "reference number, exercise start and end, fiscal year, deposit date, model (full, abbreviated, micro, ...), initial or correction, " +
        "language, currency, name, address and legal form as filed. Use it first to see which years exist, then pass a reference to the other tools.",
      inputSchema: { enterprise_number: enterpriseNumber, year: fiscalYear.optional(), limit: z.number().int().min(1).max(MAX_LIST).default(50) },
      annotations: READ_ONLY,
    },
    async ({ enterprise_number, year, limit }: { enterprise_number: string; year?: number; limit: number }) => {
      try {
        const list = sortFilings((await cbso.listReferences(enterprise_number, year)).map(normalizeReference));
        const latest = pickFiling(list);
        return ok({
          enterpriseNumber: requireEnterpriseNumber(enterprise_number),
          enterpriseName: list[0]?.enterpriseName ?? null,
          total: list.length,
          returned: Math.min(limit, list.length),
          latestAccounts: latest ? { reference: latest.reference, fiscalYear: latest.fiscalYear, periodEnd: latest.periodEnd } : null,
          filings: list.slice(0, limit),
        });
      } catch (e) {
        return fail(e);
      }
    },
  );

  register(
    "nbb_cbso_get_filing",
    {
      title: "One filing's reference data",
      description:
        "Reference data of one filing by its reference number: exercise dates, deposit date, model, deposit type, company name, address, " +
        "legal form, legal situation, general assembly date and data version. Use when you have a reference and need its context.",
      inputSchema: { reference: referenceNumber },
      annotations: READ_ONLY,
    },
    async ({ reference }: { reference: string }) => {
      try {
        return ok(normalizeReference(await cbso.getReference(reference)));
      } catch (e) {
        return fail(e);
      }
    },
  );

  register(
    "nbb_cbso_get_key_figures",
    {
      title: "Headline figures of an annual account",
      description:
        "Headline figures of one annual account, current and previous year: total assets, equity, debts, cash, turnover (when the company " +
        "disclosed it), gross margin, operating result, profit or loss, income taxes, remuneration and average staff in FTE, with the rubric code " +
        "behind each number. Pass a reference, or an enterprise number (plus year, or the latest exercise is taken). Use for 'how is company X doing'. " +
        "Only works for XBRL filings filed from 4 April 2022.",
      inputSchema: filingTarget,
      annotations: READ_ONLY,
    },
    async (args: { reference?: string; enterprise_number?: string; year?: number }) => {
      try {
        const { reference, filing } = await resolve(args);
        const data = await cbso.getAccountingData(reference);
        const rubrics = rubricsOf(data);
        const meta = filing ?? normalizeReference(await cbso.getReference(reference));
        const kf = keyFigures(rubrics);
        return ok({
          reference,
          enterpriseName: str(data?.EnterpriseName) ?? meta.enterpriseName,
          enterpriseNumber: meta.enterpriseNumber,
          periodStart: meta.periodStart,
          periodEnd: meta.periodEnd,
          fiscalYear: meta.fiscalYear,
          model: meta.model,
          modelName: meta.modelName,
          currency: meta.currency,
          depositType: meta.depositType,
          current: kf.current,
          previous: kf.previous,
          rubricCodes: kf.codes,
          rubricCount: rubrics.length,
          note: "null means the rubric is not in this model or was left empty. Signs as filed: a loss is negative.",
        });
      } catch (e) {
        return fail(e);
      }
    },
  );

  register(
    "nbb_cbso_get_figure_history",
    {
      title: "Key figures over several years",
      description:
        "The same headline figures as nbb_cbso_get_key_figures for the last N exercises of one company (one row per fiscal year, latest filing " +
        "per year), so you can see trends in equity, result, turnover and staff. Years without structured data (PDF filings, before April 2022) " +
        "come back with the NBB's error for that year. Costs one call per year.",
      inputSchema: { enterprise_number: enterpriseNumber, years: z.number().int().min(1).max(10).default(5) },
      annotations: READ_ONLY,
    },
    async ({ enterprise_number, years }: { enterprise_number: string; years: number }) => {
      try {
        const all = sortFilings((await cbso.listReferences(enterprise_number)).map(normalizeReference)).filter(holdsAccounts);
        const seen = new Set<number>();
        const picks: Filing[] = [];
        for (const f of all) {
          if (f.fiscalYear === null || seen.has(f.fiscalYear)) continue;
          seen.add(f.fiscalYear);
          picks.push(f);
          if (picks.length >= years) break;
        }
        const rows = [];
        for (const f of picks) {
          try {
            const kf = keyFigures(rubricsOf(await cbso.getAccountingData(f.reference)));
            rows.push({ fiscalYear: f.fiscalYear, periodEnd: f.periodEnd, reference: f.reference, model: f.model, currency: f.currency, figures: kf.current });
          } catch (e) {
            rows.push({ fiscalYear: f.fiscalYear, periodEnd: f.periodEnd, reference: f.reference, model: f.model, error: e instanceof Error ? e.message : String(e) });
          }
        }
        return ok({ enterpriseNumber: requireEnterpriseNumber(enterprise_number), enterpriseName: all[0]?.enterpriseName ?? null, years: rows });
      } catch (e) {
        return fail(e);
      }
    },
  );

  register(
    "nbb_cbso_get_rubrics",
    {
      title: "Raw rubric values of an annual account",
      description:
        "Raw rubric codes and values from the structured (JSON) version of one annual account, filterable by exact codes or a code prefix " +
        "and by period (N = this year, NM1 = previous year). Use when the headline figures are not enough, for example code 60/61 for " +
        "purchases or 9087 for staff. Codes follow the NBB's model forms.",
      inputSchema: {
        ...filingTarget,
        codes: z.array(z.string().min(1).max(20)).max(100).optional().describe("Exact rubric codes, e.g. [\"10/15\", \"9904\"]"),
        code_prefix: z.string().max(20).optional().describe("Only codes starting with this text, e.g. \"9\" or \"60\""),
        period: z.enum(["N", "NM1"]).optional().describe("N = current exercise, NM1 = previous exercise. Rubrics without a period are left out when set."),
        limit: z.number().int().min(1).max(2000).default(300),
      },
      annotations: READ_ONLY,
    },
    async (args: { reference?: string; enterprise_number?: string; year?: number; codes?: string[]; code_prefix?: string; period?: "N" | "NM1"; limit: number }) => {
      try {
        const { reference } = await resolve(args);
        let rubrics = rubricsOf(await cbso.getAccountingData(reference));
        const total = rubrics.length;
        if (args.codes?.length) rubrics = rubrics.filter((r) => args.codes!.includes(r.code));
        if (args.code_prefix) rubrics = rubrics.filter((r) => r.code.startsWith(args.code_prefix!));
        if (args.period) rubrics = rubrics.filter((r) => r.period === args.period);
        const missing = args.codes?.filter((c) => !rubrics.some((r) => r.code === c)) ?? [];
        return ok({
          reference,
          totalInFiling: total,
          matched: rubrics.length,
          returned: Math.min(rubrics.length, args.limit),
          missingCodes: missing.length ? missing : undefined,
          rubrics: rubrics.slice(0, args.limit).map((r) => ({ ...r, number: numeric(r.value) })),
        });
      } catch (e) {
        return fail(e);
      }
    },
  );

  register(
    "nbb_cbso_get_company_profile",
    {
      title: "Legal-entity data from an annual account",
      description:
        "Legal-entity data as filed in one annual account: name, address, legal form (with its name), joint committees (paritaire comités) " +
        "and how many rubrics, administrators, shareholders and participating interests the filing holds. Use for 'what kind of company is this'.",
      inputSchema: filingTarget,
      annotations: READ_ONLY,
    },
    async (args: { reference?: string; enterprise_number?: string; year?: number }) => {
      try {
        const { reference } = await resolve(args);
        return ok(profileOf(await cbso.getAccountingData(reference)));
      } catch (e) {
        return fail(e);
      }
    },
  );

  register(
    "nbb_cbso_list_administrators",
    {
      title: "Directors and their mandates",
      description:
        "Directors (bestuurders / administrateurs) listed in one annual account: natural and legal persons, profession, mandate function " +
        "(e.g. gedelegeerd bestuurder) and mandate dates, and the permanent representatives of legal-person directors. Use for 'who runs company X'.",
      inputSchema: filingTarget,
      annotations: READ_ONLY,
    },
    async (args: { reference?: string; enterprise_number?: string; year?: number }) => {
      try {
        const { reference } = await resolve(args);
        const data = await cbso.getAccountingData(reference);
        return ok({ reference, enterpriseName: str(data?.EnterpriseName), administrators: administratorsOf(data) });
      } catch (e) {
        return fail(e);
      }
    },
  );

  register(
    "nbb_cbso_list_shareholders",
    {
      title: "Shareholder structure",
      description:
        "Shareholders reported in one annual account (aandeelhoudersstructuur), legal and natural persons, with the voting rights and percentage " +
        "they hold. Many small companies do not fill this section; an empty list then means 'not reported', not 'no shareholders'.",
      inputSchema: filingTarget,
      annotations: READ_ONLY,
    },
    async (args: { reference?: string; enterprise_number?: string; year?: number }) => {
      try {
        const { reference } = await resolve(args);
        const data = await cbso.getAccountingData(reference);
        return ok({ reference, enterpriseName: str(data?.EnterpriseName), shareholders: shareholdersOf(data) });
      } catch (e) {
        return fail(e);
      }
    },
  );

  register(
    "nbb_cbso_list_participations",
    {
      title: "Participating interests in other companies",
      description:
        "Participating interests the company holds in other companies, from one annual account: name and number of the company held, " +
        "percentage held directly and via subsidiaries, and that company's equity and net result. Use for group structure questions.",
      inputSchema: filingTarget,
      annotations: READ_ONLY,
    },
    async (args: { reference?: string; enterprise_number?: string; year?: number }) => {
      try {
        const { reference } = await resolve(args);
        const data = await cbso.getAccountingData(reference);
        return ok({ reference, enterpriseName: str(data?.EnterpriseName), participatingInterests: participationsOf(data) });
      } catch (e) {
        return fail(e);
      }
    },
  );

  register(
    "nbb_cbso_get_filing_pdf",
    {
      title: "Annual account as PDF",
      description:
        "The published annual account as a PDF file (embedded in the result, max 10 MB). Works for every filing since 1999, also when no " +
        "structured figures exist. Use when the user wants to read or keep the document itself.",
      inputSchema: filingTarget,
      annotations: READ_ONLY,
    },
    async (args: { reference?: string; enterprise_number?: string; year?: number }) => {
      try {
        const { reference } = await resolve(args);
        const pdf = await cbso.getPdf(reference);
        if (pdf.length > MAX_PDF_BYTES) {
          throw new CbsoError(`The PDF of ${reference} is ${(pdf.length / 1048576).toFixed(1)} MB, above the 10 MB this server embeds.`);
        }
        return {
          content: [
            { type: "text" as const, text: JSON.stringify({ reference, bytes: pdf.length, mimeType: "application/pdf" }) },
            { type: "resource" as const, resource: { uri: `nbb-cbso://deposit/${reference}.pdf`, mimeType: "application/pdf", blob: pdf.toString("base64") } },
          ],
        };
      } catch (e) {
        return fail(e);
      }
    },
  );

  register(
    "nbb_cbso_list_daily_filings",
    {
      title: "Filings published on one day",
      description:
        "Every filing the NBB published on one past date (daily extract), filterable by postal code prefix, legal form code or model. " +
        "Use for prospecting or monitoring, e.g. 'which companies in 9000 Gent published accounts yesterday'. Needs the separate Extracts " +
        "subscription key (NBB_CBSO_EXTRACTS_SUBSCRIPTION_KEY). The date must be before today; yesterday's list is ready from 05:00 Belgian time, " +
        "and daily lists stay online for 30 days. The NBB makes no file for a day without publications, so expect an error for such a day.",
      inputSchema: {
        date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD").describe("Publication date, YYYY-MM-DD, before today"),
        postal_code_prefix: z.string().regex(/^\d{1,4}$/).optional().describe("e.g. 9000 or 90"),
        legal_form: z.string().max(10).optional().describe("Legal form code, e.g. 014 (NV) or 610 (BV); see nbb_cbso_explain_code"),
        model: z.string().max(20).optional().describe("Model id prefix, e.g. m01 or m02-f"),
        limit: z.number().int().min(1).max(MAX_LIST).default(50),
      },
      annotations: READ_ONLY,
    },
    async (args: { date: string; postal_code_prefix?: string; legal_form?: string; model?: string; limit: number }) => {
      try {
        if (args.date >= belgianToday()) throw new CbsoError(`The date must be before today (${belgianToday()}, Belgian time).`);
        let list = sortFilings((await cbso.listDailyReferences(args.date)).map(normalizeReference));
        const total = list.length;
        if (args.postal_code_prefix) list = list.filter((f) => (f.address?.postalCode ?? "").startsWith(args.postal_code_prefix!));
        if (args.legal_form) list = list.filter((f) => bareCode(f.legalForm) === bareCode(args.legal_form));
        if (args.model) list = list.filter((f) => (f.model ?? "").startsWith(args.model!));
        return ok({ date: args.date, totalPublished: total, matched: list.length, returned: Math.min(list.length, args.limit), filings: list.slice(0, args.limit) });
      } catch (e) {
        return fail(e);
      }
    },
  );

  register(
    "nbb_cbso_explain_code",
    {
      title: "Explain an NBB code",
      description:
        "Offline lookup in the NBB's code lists: legal forms (e.g. 014 = NV), filing models (e.g. m02-f), director mandate functions and " +
        "joint committees (paritaire comités), plus the headline rubric codes this server uses. Leave code empty to list a whole list. No API call.",
      inputSchema: {
        kind: z.enum(["legal_form", "model", "mandate_function", "joint_committee", "rubric"]),
        code: z.string().max(20).optional(),
      },
      annotations: OFFLINE,
    },
    async ({ kind, code }: { kind: "legal_form" | "model" | "mandate_function" | "joint_committee" | "rubric"; code?: string }) => {
      try {
        if (kind === "rubric") {
          const list = KEY_FIGURES.map((k) => ({ codes: k.codes, key: k.key, en: k.en, nl: k.nl }));
          if (!code) return ok({ kind, entries: list });
          const hit = list.filter((k) => k.codes.includes(code.trim()));
          if (!hit.length) throw new CbsoError(`Rubric ${code} is not one of the headline codes; check the NBB model forms (see README).`);
          return ok({ kind, entries: hit });
        }
        const table: Record<string, unknown> =
          kind === "legal_form" ? LEGAL_FORMS : kind === "model" ? MODELS : kind === "mandate_function" ? MANDATE_FUNCTIONS : JOINT_COMMITTEES;
        if (!code) return ok({ kind, count: Object.keys(table).length, entries: table });
        const key = kind === "model" ? code.trim() : bareCode(code);
        const hit = table[key];
        if (!hit) throw new CbsoError(`Code "${code}" is not in the NBB ${kind.replace("_", " ")} list.`);
        return ok({ kind, code: key, labels: hit });
      } catch (e) {
        return fail(e);
      }
    },
  );

  register(
    "nbb_cbso_check_enterprise_number",
    {
      title: "Check a Belgian enterprise number",
      description:
        "Offline check of a Belgian enterprise (KBO/BCE) or VAT number: normalises it to 10 digits, formats it as 0123.456.789 and verifies " +
        "the mod-97 check digits. Use before a lookup when a number looks mistyped. No API call.",
      inputSchema: { number: z.string().max(30) },
      annotations: OFFLINE,
    },
    async ({ number }: { number: string }) => {
      const p = parseEnterpriseNumber(number);
      return ok({ input: number, valid: p.valid, number: p.number, formatted: p.formatted, vatNumber: p.valid ? `BE${p.number}` : null, reason: p.reason });
    },
  );
}

export function belgianToday(now: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Brussels", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
}

// Register once on a throwaway server so TOOL_NAMES is complete at import time (used by tests and the catalogue).
registerTools(new McpServer(SERVER_INFO), new CbsoClient({ subscriptionKey: "", extractsKey: "", baseUrl: "https://ws.cbso.nbb.be", cacheSeconds: 0, timeoutMs: 1 }));
