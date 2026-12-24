import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { CompanywebClient, CompanywebError, LANGUAGES, Language, XmlNode, configFromEnv } from "./client.js";

export const SERVER_INFO = { name: "belgian-mcp-companyweb", version: "0.1.0" };

export const INSTRUCTIONS =
  "Company information from Companyweb for Belgian companies (and other countries where the contract covers them): identity, " +
  "health score, credit limit, payment behaviour, annual account figures, directors, group structure and official publications. " +
  "Look a company up by VAT or enterprise number; use companyweb_search_companies when you only have a name. " +
  "Companyweb sells data per section. A section listed under notIncludedInYourPackage is not in this customer's contract; " +
  "that is different from a section that is included but empty. Lookups may count against the customer's contract, so answers " +
  "are cached and several tools about the same company share one API call. " +
  "Scores and credit limits are Companyweb's opinion, not a guarantee. Alert changes can only be confirmed when the operator " +
  "has set COMPANYWEB_ALLOW_WRITE=1.";

let shared: CompanywebClient | null = null;
export function sharedCompanywebClient(): CompanywebClient {
  if (!shared) shared = new CompanywebClient(configFromEnv());
  return shared;
}

export function createServer(cw: CompanywebClient = sharedCompanywebClient()): McpServer {
  const server = new McpServer(SERVER_INFO, { instructions: INSTRUCTIONS });
  registerTools(server, cw);
  return server;
}

// ---------- helpers ----------

function str(v: unknown): string | null {
  if (v === undefined || v === null) return null;
  if (typeof v === "object") return null;
  const s = String(v).trim();
  return s === "" ? null : s;
}
function num(v: unknown): number | null {
  const s = str(v);
  if (s === null) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}
function bool(v: unknown): boolean | null {
  const s = str(v);
  if (s === null) return null;
  return s.toLowerCase() === "true";
}
/** Companyweb sends dates as integers YYYYMMDD; 0 means "no date". */
export function dateFromInt(v: unknown): string | null {
  const s = str(v);
  if (!s || !/^\d{8}$/.test(s)) return null;
  return `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}`;
}
function list<T>(v: unknown, map: (x: any) => T): T[] {
  return Array.isArray(v) ? v.map(map) : [];
}

/** Belgian enterprise/VAT number as ten digits, or null when it is not one. Checks the mod-97 control digits. */
export function normalizeBelgianNumber(input: string): string | null {
  let digits = input.replace(/^\s*BE/i, "").replace(/[^0-9]/g, "");
  if (digits.length === 9) digits = `0${digits}`;
  if (digits.length !== 10) return null;
  const check = 97 - (Number(digits.slice(0, 8)) % 97);
  return check === Number(digits.slice(8)) ? digits : null;
}
/** Linked-company VAT numbers arrive as integers (leading zero lost); show them as ten digits. */
function belgianFromInt(v: unknown): string | null {
  const s = str(v);
  if (!s || !/^\d{1,10}$/.test(s) || Number(s) === 0) return null;
  return s.padStart(10, "0");
}

function ok(data: unknown) {
  return { content: [{ type: "text" as const, text: JSON.stringify(data, null, 1) }] };
}
function fail(e: unknown) {
  const message = e instanceof Error ? e.message : String(e);
  const statusCode = e instanceof CompanywebError ? e.statusCode : undefined;
  return { content: [{ type: "text" as const, text: JSON.stringify({ error: message, companywebStatusCode: statusCode }) }], isError: true };
}

const READ_ONLY = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true } as const;
const WRITE = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true } as const;

// ---------- normalizers (element names from the V2.0 WSDL) ----------

const address = (a: any) =>
  a && typeof a === "object"
    ? {
        street: str(a.Street),
        houseNumber: str(a.HouseNumber),
        box: str(a.Box),
        postalCode: str(a.PostalCode),
        city: str(a.City),
        country: str(a.Country),
        countryCode: str(a.CountryCode)?.toUpperCase() ?? null,
        lines: [str(a.Line1), str(a.Line2), str(a.Line3)].filter((l): l is string => l !== null),
        bestAddressId: str(a.BeStAddId),
      }
    : null;

const activity = (a: any) => ({
  source: str(a?.Source),
  code: str(a?.Code),
  description: str(a?.Description),
  isMainCategory: bool(a?.IsMainCategory),
});

const personName = (p: any) => (p && typeof p === "object" ? { firstName: str(p.Firstname), lastName: str(p.Lastname) } : null);

const management = (m: any) => ({
  functionCode: num(m.FunctionCode),
  function: str(m.FunctionDescription),
  type: str(m.Type),
  startDate: dateFromInt(m.StartDate),
  endDate: dateFromInt(m.EndDate),
  personName: str(m.PersonName),
  person: personName(m.Person),
  companyName: str(m.CompanyName),
  companyCountryCode: str(m.CompanyCountryCode),
  companyRegistrationNumber: str(m.CompanyRegistrationNumber),
  companyVatNumber: str(m.CompanyVatNumber),
  companyRepresentedBy: str(m.CompanyRepresentedBy),
  companyRepresentative: personName(m.CompanyRepresentative),
  activeMandates: num(m.AmountOfActiveMandates),
  pastMandates: num(m.AmountOfPastMandates),
});

const managementList = (v: any) => ({ people: list(v?.Management?.Management, management), url: str(v?.Url) });

const participation = (p: any): any => ({
  name: str(p.Name),
  countryCode: str(p.CountryCode),
  registrationNumber: str(p.RegistrationNumber),
  vatNumber: str(p.VatNumber),
  numberOfShares: num(p.NumberOfShares),
  sharesPercentage: num(p.SharesPercentage),
  subsidiaries: list(p.Subsidiaries?.Participation, participation),
});

const bankruptcy = (b: any) =>
  b && typeof b === "object"
    ? { court: str(b.Griffie), date: dateFromInt(b.Date), reason: str(b.Reason), claimsDate: dateFromInt(b.ClaimsDate), info: str(b.Info) }
    : null;

const liabilityParty = (p: any) =>
  p && typeof p === "object"
    ? {
        name: str(p.Name),
        countryCode: str(p.CountryCode),
        registrationNumber: str(p.RegistrationNumber),
        vatNumber: str(p.VatNumber),
        startDate: dateFromInt(p.StartDate),
        endDate: dateFromInt(p.EndDate),
      }
    : null;

const legalForm = (l: any) => (l && typeof l === "object" ? { abbreviation: str(l.Abbreviation), code: num(l.Code) } : null);

const kycCompany = (c: any) =>
  c && typeof c === "object"
    ? {
        enterpriseNumber: belgianFromInt(c.Vat),
        name: str(c.Name),
        legalForm: legalForm(c.LegalForm),
        linkType: str(c.LinkType),
        sharesPercentage: bool(c.SharesPercentage?.IsAvailable) ? num(c.SharesPercentage?.Value) : null,
        sharesDate: bool(c.SharesDate?.IsAvailable) ? dateFromInt(c.SharesDate?.Value) : null,
      }
    : null;

const peppolId = (p: any) => (p && typeof p === "object" ? { scheme: str(p.Scheme), value: str(p.Value) } : null);

/**
 * How each field of CompanyResponseV2_0 becomes plain JSON. Keys are the
 * WSDL element names; every one is a "response fragment" {IsEnabled, Value}.
 */
export const FIELD_MAP: Record<string, { key: string; map: (v: any) => unknown }> = {
  PreferredLanguages: {
    key: "preferredLanguages",
    map: (v) => ({ dutch: bool(v?.UsesDutch), french: bool(v?.UsesFrench), german: bool(v?.UsesGerman), code: str(v?.LanguageString) }),
  },
  CountryCode: { key: "countryCode", map: (v) => str(v)?.toUpperCase() ?? null },
  RegistrationNumber: { key: "registrationNumber", map: str },
  VatNumber: { key: "vatNumber", map: str },
  VatEnabled: { key: "vatLiable", map: bool },
  RsinNumber: { key: "rsinNumber", map: str },
  IsInFollowUp: { key: "isInFollowUp", map: bool },
  FollowUpReference: { key: "followUpReference", map: str },
  CompanyName: { key: "name", map: str },
  CompanyNameAndForm: { key: "nameAndForm", map: str },
  CommercialName: { key: "commercialName", map: str },
  ShortName: { key: "shortName", map: str },
  LegalForm: { key: "legalForm", map: legalForm },
  DirectMarketingIndicator: {
    key: "directMarketing",
    map: (v) => ({ optOut: bool(v?.DirectMarketingOptOut), description: str(v?.Description) }),
  },
  Address: { key: "address", map: address },
  TelephoneNumber: { key: "telephone", map: str },
  TelephoneNumberAll: { key: "telephones", map: (v) => list(v?.string, str) },
  EmailAddress: { key: "email", map: str },
  EmailAddressAll: { key: "emails", map: (v) => list(v?.string, str) },
  Website: { key: "website", map: str },
  WebsiteAll: { key: "websites", map: (v) => list(v?.string, str) },
  CompanyStatus: { key: "status", map: (v) => ({ code: num(v?.Code), info: str(v?.Info) }) },
  StartDate: { key: "startDate", map: dateFromInt },
  EndDate: { key: "endDate", map: dateFromInt },
  Score: {
    key: "score",
    map: (v) => ({ asInt: num(v?.ScoreAsInt), asDecimal: num(v?.ScoreAsDecimal), info: str(v?.Info), image: str(v?.ScoreImage) }),
  },
  CreditLimit: { key: "creditLimit", map: (v) => ({ limit: num(v?.Limit), code: num(v?.Code), info: str(v?.Info) }) },
  PaymentExperience: {
    key: "paymentExperience",
    map: (v) => ({
      percentagePaidWithin30Days: num(v?.PercentagePayedAfter0To30Days),
      percentagePaidAfter30To60Days: num(v?.PercentagePayedAfter30To60Days),
      percentagePaidAfter60To90Days: num(v?.PercentagePayedAfter60To90Days),
      percentagePaidAfter90To120Days: num(v?.PercentagePayedAfter90To120Days),
      percentagePaidAfter120To160Days: num(v?.PercentagePayedAfter120To160Days),
      percentagePaidAfter160DaysOrMore: num(v?.PercentagePayedAfter160DaysOrMore),
      warning: str(v?.Warning),
      reportUrl: str(v?.ReportUrl),
    }),
  },
  WarningsOverview: { key: "warnings", map: (v) => ({ items: list(v?.Warnings?.string, str), url: str(v?.Url) }) },
  CurrentManagement: { key: "currentManagement", map: managementList },
  ExternalManagement: { key: "externalManagement", map: managementList },
  MainActivity: { key: "mainActivity", map: activity },
  Activities: { key: "activities", map: (v) => list(v?.Activity, activity) },
  Establishments: {
    key: "establishments",
    map: (v) =>
      list(v?.Establishment, (e: any) => ({
        establishmentNumber: str(e.EstablishmentNumber),
        name: str(e.Name),
        address: address(e.Address),
        startDate: dateFromInt(e.StartDate),
        activities: bool(e.Activities?.IsEnabled) ? list(e.Activities?.Value?.Activity, activity) : null,
      })),
  },
  JointCommitees: {
    key: "jointCommittees",
    map: (v) => list(v?.JointCommitee, (j: any) => ({ code: num(j.Code), description: str(j.Description) })),
  },
  SocialSecurityInformation: { key: "socialSecurity", map: (v) => ({ registrationId: str(v?.RegistrationId) }) },
  ParentCompanies: { key: "parentCompanies", map: (v) => list(v?.Participation, participation) },
  SubsidiaryCompanies: { key: "subsidiaryCompanies", map: (v) => list(v?.Participation, participation) },
  SocialSecuritySummons: {
    key: "socialSecuritySummons",
    map: (v) => list(v?.RszPublication, (r: any) => ({ publicationDate: dateFromInt(r.PublicationDate), title: str(r.Title) })),
  },
  JudicialAgreements: {
    key: "judicialAgreements",
    map: (v) =>
      list(v?.JudicialAgreement, (j: any) => ({
        status: str(j.Status),
        startDate: dateFromInt(j.StartDate),
        endDate: dateFromInt(j.EndDate),
        court: str(j.Griffie),
      })),
  },
  Curators: {
    key: "curators",
    map: (v) =>
      list(v?.Curator, (c: any) => ({
        appointedDate: dateFromInt(c.AppointedDate),
        firstName: str(c.FirstName),
        lastName: str(c.Name),
        address: address(c.Address),
        telephone: str(c.Telephone),
        fax: str(c.Fax),
        email: str(c.Email),
      })),
  },
  BankruptcyOpen: { key: "bankruptcyOpened", map: bankruptcy },
  BankruptcyClose: { key: "bankruptcyClosed", map: bankruptcy },
  DetailUrl: { key: "detailUrl", map: str },
  ReportUrl: { key: "reportUrl", map: str },
  CustomReportUrl: { key: "customReportUrl", map: str },
  BalanceUrl: { key: "annualAccountsUrl", map: str },
  Publications: {
    key: "publications",
    map: (v) =>
      list(v?.Publication, (p: any) => ({
        id: str(p.Id),
        type: str(p.Type),
        publicationDate: dateFromInt(p.PublicationDate),
        title: str(p.Title),
        language: str(p.Language),
        pdfNumber: str(p.PdfNumber),
        url: str(p.Url),
      })),
  },
  Balances: {
    key: "annualAccounts",
    map: (v) =>
      list(v?.Balance, (b: any) => ({
        fiscalYear: num(b.FiscalYear),
        fromDate: dateFromInt(b.FromDate),
        toDate: dateFromInt(b.ToDate),
        depositDate: dateFromInt(b.DepositDate),
        currency: str(b.Currency),
        type: str(b.BalanceType),
        // Key/value pairs exactly as Companyweb names them; a value Companyweb sends as nil stays null.
        figures: Object.fromEntries(list(b.BalanceData?.BalanceData, (d: any) => [str(d.Key) ?? "", num(d.Value)] as const).filter(([k]) => k)),
      })),
  },
  DeclarationsOfLiability: {
    key: "declarationsOfLiability",
    map: (v) => ({
      liableParty: liabilityParty(v?.LiableParty),
      beneficiaryParties: list(v?.BeneficiaryParties?.DeclarationOfLiabilityParty, liabilityParty),
      beneficiaryPartiesUrl: str(v?.BeneficiaryPartiesUrl),
    }),
  },
  KycLinkedEntities: {
    key: "kycLinkedEntities",
    map: (v) => ({
      root: kycCompany(v?.Root),
      linkedCompanies: list(v?.LinkedCompanies?.KycLinkedCompany, kycCompany),
      linkedPersons: list(v?.LinkedPersons?.KycLinkedPerson, (p: any) => ({
        firstName: str(p.Firstname),
        lastName: str(p.Lastname),
        // Chain of enterprise numbers from the looked-up company to this person.
        chain: list(p.Chain?.KycLink, (k: any) => belgianFromInt(k.Vat)),
        isDuplicatePath: bool(p.IsDuplicatePath),
      })),
    }),
  },
  KycReportUrl: { key: "kycReportUrl", map: str },
  Peppol: {
    key: "peppol",
    map: (v) =>
      list(v?.PeppolBusinessCard, (c: any) => ({
        participantId: peppolId(c.ParticipantId),
        registrationDate: dateFromInt(c.RegistrationDate),
        documentTypes: list(c.DocumentTypes?.PeppolDocumentType, (d: any) => ({
          id: peppolId(d.Id),
          name: str(d.DisplayName),
          deprecated: bool(d.IsDeprecated),
        })),
      })),
  },
  LeiRecords: {
    key: "leiRecords",
    map: (v) =>
      list(v?.LeiRecord, (l: any) => ({
        lei: str(l.Lei),
        registrationDate: dateFromInt(l.RegistrationDate),
        entityCategory: str(l.EntityCategory),
        status: str(l.Status),
      })),
  },
  CustomValues: { key: "customValues", map: (v) => list(v?.CustomValue, (c: any) => ({ key: str(c.Key), value: str(c.Value) })) },
  Radar: {
    key: "radar",
    map: (v) => ({
      score: num(v?.Score),
      categories: list(v?.Categories?.RadarCategory, (c: any) => ({ code: str(c.Code), name: str(c.Name), score: num(c.Score) })),
    }),
  },
};

export const SECTION_KEYS = Object.values(FIELD_MAP).map((f) => f.key);

export interface Company {
  /** Sections included in the customer's package, by output key. */
  data: Record<string, unknown>;
  /** Output keys of sections Companyweb marked IsEnabled=false (not in the package). */
  notIncluded: string[];
}

/** Turn a CompanyResponseV2_0 node into plain JSON plus the list of sections that are not in the package. */
export function normalizeCompany(raw: any): Company {
  const data: Record<string, unknown> = {};
  const notIncluded: string[] = [];
  for (const [element, { key, map }] of Object.entries(FIELD_MAP)) {
    const fragment = raw?.[element];
    if (!fragment || typeof fragment !== "object" || bool(fragment.IsEnabled) !== true) {
      notIncluded.push(key);
      continue;
    }
    const value = fragment.Value;
    const scalar = map === str || map === bool || map === dateFromInt;
    data[key] = value === undefined || value === "" ? (scalar ? null : map(undefined)) : map(value);
  }
  return { data, notIncluded };
}

function pick(company: Company, keys: string[]) {
  const out: Record<string, unknown> = {};
  for (const k of keys) if (k in company.data) out[k] = company.data[k];
  const missing = keys.filter((k) => company.notIncluded.includes(k));
  if (missing.length) out.notIncludedInYourPackage = missing;
  return out;
}

const IDENTITY = ["name", "legalForm", "countryCode", "registrationNumber", "vatNumber"];

// ---------- inputs ----------

const languageArg = z.enum(LANGUAGES).optional().describe("Language of descriptions: NL, FR or EN. Defaults to the server setting.");
const countryArg = z
  .string()
  .regex(/^[A-Za-z]{2}$/, "Use a two-letter country code")
  .default("BE")
  .describe("Two-letter country code, default BE. Other countries work only when the Companyweb contract covers them.");

const companyRef = {
  vat_number: z
    .string()
    .min(4)
    .optional()
    .describe("VAT or enterprise number, e.g. BE0123.456.749 or 0123456749. For Belgium the two are the same ten digits. Give this or registration_number."),
  registration_number: z
    .string()
    .min(2)
    .optional()
    .describe("National registration number, for companies you cannot identify by VAT number (mainly outside Belgium)."),
  country_code: countryArg,
  language: languageArg,
};
type CompanyRef = { vat_number?: string; registration_number?: string; country_code: string; language?: Language };

async function lookupCompany(cw: CompanywebClient, ref: CompanyRef): Promise<Company> {
  const country = ref.country_code.toUpperCase();
  if (ref.vat_number && ref.registration_number) {
    throw new CompanywebError("Give either vat_number or registration_number, not both.");
  }
  let result: any;
  if (ref.vat_number) {
    let vat = ref.vat_number.trim();
    if (country === "BE") {
      const normalized = normalizeBelgianNumber(vat);
      if (!normalized) {
        throw new CompanywebError(
          `"${ref.vat_number}" is not a valid Belgian enterprise number (ten digits, the last two are a mod-97 check). Nothing was sent to Companyweb.`,
        );
      }
      vat = normalized;
    }
    result = await cw.call("GetCompanyByVat", [["CountryCode", country], ["VatNumber", vat]], { language: ref.language, cache: true });
  } else if (ref.registration_number) {
    result = await cw.call(
      "GetCompanyByRegistrationNumber",
      [["CountryCode", country], ["RegistrationNumber", ref.registration_number.trim()]],
      { language: ref.language, cache: true },
    );
  } else {
    throw new CompanywebError("Give vat_number or registration_number. Use companyweb_search_companies when you only have a name.");
  }
  if (!result.CompanyResponse || typeof result.CompanyResponse !== "object") {
    throw new CompanywebError("Companyweb answered with status 0 but without a company. The number may not exist in its database.");
  }
  return normalizeCompany(result.CompanyResponse);
}

// ---------- tools ----------

export const READ_TOOL_NAMES = [
  "companyweb_search_companies",
  "companyweb_get_company",
  "companyweb_get_financial_health",
  "companyweb_get_annual_accounts",
  "companyweb_list_directors",
  "companyweb_get_group_structure",
  "companyweb_list_establishments",
  "companyweb_list_publications",
  "companyweb_get_einvoicing_identifiers",
  "companyweb_get_report_links",
  "companyweb_list_available_sections",
  "companyweb_list_alert_changes",
] as const;

export const WRITE_TOOL_NAMES = ["companyweb_confirm_alert_changes"] as const;

export const TOOL_NAMES = [...READ_TOOL_NAMES, ...WRITE_TOOL_NAMES] as const;

function alertPage(result: any) {
  const companies = list(result.CompanyResponses?.CompanyResponseV2_0, normalizeCompany);
  return {
    companies: companies.map((c) => ({
      ...pick(c, [...IDENTITY, "followUpReference", "status", "address", "score", "creditLimit", "warnings", "bankruptcyOpened", "endDate"]),
      sectionsIncluded: Object.keys(c.data),
    })),
    returned: companies.length,
    moreAvailable: bool(result.RemainingChanges?.MoreAvailable),
    remainingChanges: num(result.RemainingChanges?.RemainingChangesCount),
  };
}

export function registerTools(server: McpServer, cw: CompanywebClient) {
  const companyTool = (
    name: (typeof READ_TOOL_NAMES)[number],
    title: string,
    description: string,
    build: (company: Company) => Record<string, unknown>,
  ) =>
    server.registerTool(name, { title, description, inputSchema: companyRef, annotations: READ_ONLY }, async (args) => {
      try {
        return ok(build(await lookupCompany(cw, args as CompanyRef)));
      } catch (e) {
        return fail(e);
      }
    });

  server.registerTool(
    "companyweb_search_companies",
    {
      title: "Search companies by name",
      description:
        "Returns companies matching a name: registration number, name, street, city, country and whether the company is active. " +
        "Use it when you have a company name but no VAT or enterprise number, then pass the registration number to the other tools.",
      inputSchema: {
        search_term: z.string().min(2).describe("Company name or part of it."),
        postal_code_or_city: z.string().optional().describe("Narrow the search to a postal code or a city name."),
        country_code: countryArg,
        language: languageArg,
        limit: z.number().int().min(1).max(100).default(25).describe("Maximum number of results to return."),
      },
      annotations: READ_ONLY,
    },
    async (args) => {
      try {
        const fields: XmlNode[] = [
          ["CountryCode", args.country_code.toUpperCase()],
          ["SearchTerm", args.search_term.trim()],
          ["PostalCodeOrCityName", args.postal_code_or_city?.trim() || undefined],
        ];
        const result = await cw.call("SearchCompanies", fields, { language: args.language, cache: true });
        const all = list(result.SearchResponseList?.SearchResponseItem, (i: any) => ({
          name: str(i.CompanyName),
          countryCode: str(i.CountryCode)?.toUpperCase() ?? null,
          registrationNumber: str(i.RegistrationNumber),
          street: str(i.Street),
          city: str(i.City),
          country: str(i.Country),
          isActive: bool(i.IsActive),
        }));
        return ok({ companies: all.slice(0, args.limit), returned: Math.min(all.length, args.limit), total: all.length, truncated: all.length > args.limit });
      } catch (e) {
        return fail(e);
      }
    },
  );

  companyTool(
    "companyweb_get_company",
    "Company profile",
    "Returns one company's profile: name, legal form, VAT and registration number, VAT liability, address, phone, email, website, " +
      "status, start and end date, main activity, languages, plus the health score and credit limit as a first impression. " +
      "Use it to check who a customer or supplier is, or to fill in a customer record from a VAT number.",
    (c) =>
      pick(c, [
        ...IDENTITY,
        "nameAndForm",
        "commercialName",
        "shortName",
        "vatLiable",
        "status",
        "startDate",
        "endDate",
        "address",
        "telephone",
        "email",
        "website",
        "preferredLanguages",
        "mainActivity",
        "directMarketing",
        "score",
        "creditLimit",
        "isInFollowUp",
        "followUpReference",
        "detailUrl",
      ]),
  );

  companyTool(
    "companyweb_get_financial_health",
    "Financial health and risk signals",
    "Returns Companyweb's risk view of one company: health score, advised credit limit, payment behaviour (share of invoices paid " +
      "per delay bucket), warnings, radar scores, bankruptcy opening or closing, judicial reorganisation, social security (RSZ/ONSS) " +
      "summonses and appointed curators. Use it before giving credit, accepting a large order or choosing a supplier.",
    (c) =>
      pick(c, [
        ...IDENTITY,
        "status",
        "score",
        "creditLimit",
        "paymentExperience",
        "warnings",
        "radar",
        "bankruptcyOpened",
        "bankruptcyClosed",
        "judicialAgreements",
        "socialSecuritySummons",
        "curators",
        "reportUrl",
      ]),
  );

  server.registerTool(
    "companyweb_get_annual_accounts",
    {
      title: "Annual account figures",
      description:
        "Returns the key figures of a company's filed annual accounts per fiscal year: period, deposit date, currency, type of " +
        "accounts and the figures as key/value pairs under the names Companyweb uses. Newest year first. " +
        "Use it for turnover, equity, result or staff numbers over several years.",
      inputSchema: {
        ...companyRef,
        years: z.number().int().min(1).max(20).default(5).describe("How many fiscal years to return, newest first."),
      },
      annotations: READ_ONLY,
    },
    async (args) => {
      try {
        const c = await lookupCompany(cw, args as CompanyRef);
        const out = pick(c, [...IDENTITY, "annualAccounts", "annualAccountsUrl"]);
        if (Array.isArray(out.annualAccounts)) {
          const sorted = [...(out.annualAccounts as any[])].sort((a, b) => (b.fiscalYear ?? 0) - (a.fiscalYear ?? 0));
          out.yearsAvailable = sorted.length;
          out.annualAccounts = sorted.slice(0, args.years);
        }
        return ok(out);
      } catch (e) {
        return fail(e);
      }
    },
  );

  companyTool(
    "companyweb_list_directors",
    "Directors and mandates",
    "Returns the people and companies that manage a company (function, start and end date, number of other active and past mandates) " +
      "and the mandates the company itself holds in other companies. Use it to see who runs a company or who signs for it.",
    (c) => pick(c, [...IDENTITY, "currentManagement", "externalManagement"]),
  );

  companyTool(
    "companyweb_get_group_structure",
    "Shareholders, subsidiaries and linked parties",
    "Returns a company's parent companies and subsidiaries with share percentages, declarations of liability between group companies, " +
      "and the linked companies and persons Companyweb lists for KYC (ownership chains). Use it for group, ownership or UBO-style questions.",
    (c) => pick(c, [...IDENTITY, "parentCompanies", "subsidiaryCompanies", "declarationsOfLiability", "kycLinkedEntities", "kycReportUrl"]),
  );

  companyTool(
    "companyweb_list_establishments",
    "Establishments, activities and staff committees",
    "Returns a company's establishment units with address and start date, its activity codes with descriptions, its joint committees " +
      "(paritaire comités / commissions paritaires) and its social security registration. Use it to see where a company operates, what " +
      "it officially does and which sector rules apply to its staff.",
    (c) => pick(c, [...IDENTITY, "mainActivity", "activities", "establishments", "jointCommittees", "socialSecurity"]),
  );

  server.registerTool(
    "companyweb_list_publications",
    {
      title: "Official publications",
      description:
        "Returns a company's official publications (type, date, title, language and a link), newest first. " +
        "Use it to find recent changes such as appointments, capital changes or a move of the registered office.",
      inputSchema: {
        ...companyRef,
        limit: z.number().int().min(1).max(200).default(25).describe("Maximum number of publications to return."),
      },
      annotations: READ_ONLY,
    },
    async (args) => {
      try {
        const c = await lookupCompany(cw, args as CompanyRef);
        const out = pick(c, [...IDENTITY, "publications"]);
        if (Array.isArray(out.publications)) {
          const sorted = [...(out.publications as any[])].sort((a, b) => String(b.publicationDate ?? "").localeCompare(String(a.publicationDate ?? "")));
          out.total = sorted.length;
          out.truncated = sorted.length > args.limit;
          out.publications = sorted.slice(0, args.limit);
        }
        return ok(out);
      } catch (e) {
        return fail(e);
      }
    },
  );

  companyTool(
    "companyweb_get_einvoicing_identifiers",
    "Peppol and LEI identifiers",
    "Returns a company's Peppol registrations (participant ID, registration date, document types it can receive), its LEI records and " +
      "whether it is VAT liable. Use it to check that a customer can receive Peppol e-invoices and under which identifier.",
    (c) => pick(c, [...IDENTITY, "vatLiable", "peppol", "leiRecords"]),
  );

  companyTool(
    "companyweb_get_report_links",
    "Links to Companyweb reports",
    "Returns the links Companyweb provides for one company: the detail page, the full report, the custom report, the annual accounts " +
      "and the KYC report. Use it when the user wants the complete document; opening a link may require a Companyweb login.",
    (c) => pick(c, [...IDENTITY, "detailUrl", "reportUrl", "customReportUrl", "annualAccountsUrl", "kycReportUrl", "customValues"]),
  );

  companyTool(
    "companyweb_list_available_sections",
    "Which data sections the contract includes",
    "Returns, for one company, which data sections Companyweb delivered and which are not part of this customer's API package. " +
      "Use it once to test the connection and to know which of the other tools will return data.",
    (c) => ({ ...pick(c, IDENTITY), sectionsIncluded: Object.keys(c.data), sectionsNotIncludedInYourPackage: c.notIncluded }),
  );

  server.registerTool(
    "companyweb_list_alert_changes",
    {
      title: "Changed companies on the alert list",
      description:
        "Returns the next page of companies on your Companyweb alert list that have changed (address, status, score, credit limit, " +
        "warnings, bankruptcy) and how many changes remain. It sends no confirmations, so the same changes should come back on the " +
        "next call (inferred from the WSDL, unverified). Companies are added to the alert list in the Companyweb web app. " +
        "Use it to see what changed at customers and suppliers you follow.",
      inputSchema: {
        page_size: z.number().int().min(1).max(100).default(20).describe("How many changed companies to return in one page."),
        language: languageArg,
      },
      annotations: READ_ONLY,
    },
    async (args) => {
      try {
        const result = await cw.call("Alerts_FetchBulk", [["PageSize", args.page_size]], { language: args.language });
        return ok(alertPage(result));
      } catch (e) {
        return fail(e);
      }
    },
  );

  if (!cw.allowWrite) return;

  server.registerTool(
    "companyweb_confirm_alert_changes",
    {
      title: "Confirm alert changes as processed",
      description:
        "Writes: tells Companyweb that the changes for the given companies were received, so they stop coming back from " +
        "companyweb_list_alert_changes, and returns the next page of changes. This cannot be undone. The confirm behaviour is " +
        "inferred from the WSDL element names and is unverified. " +
        "Use it only after the user has seen or stored the changes.",
      inputSchema: {
        confirmed: z
          .array(z.object({ registration_number: z.string().min(2).describe("Registration number as returned by companyweb_list_alert_changes."), country_code: countryArg }))
          .min(1)
          .max(100)
          .describe("Companies whose changes are confirmed."),
        page_size: z.number().int().min(1).max(100).default(20).describe("How many changed companies to return in the next page."),
        language: languageArg,
      },
      annotations: { ...WRITE, destructiveHint: true },
    },
    async (args) => {
      try {
        const confirmed: XmlNode[] = args.confirmed.map((c) => [
          "ConfirmedCompany",
          [
            ["CountryCode", c.country_code.toUpperCase()],
            ["RegistrationNumber", c.registration_number.trim()],
          ],
        ]);
        const result = await cw.call("Alerts_FetchBulk", [["PageSize", args.page_size], ["ConfirmedCompanies", confirmed]], { language: args.language });
        return ok({ confirmed: args.confirmed.length, nextPage: alertPage(result) });
      } catch (e) {
        return fail(e);
      }
    },
  );
}
