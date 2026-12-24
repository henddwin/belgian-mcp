/**
 * Builds TED expert search queries from plain filters.
 *
 * Syntax follows the TED expert search help (https://ted.europa.eu/en/help/search-browse):
 * `=` exact word or phrase (wildcards allowed), `~` with AND as implicit operator,
 * `IN (a b)` for a list with OR, dates as YYYYMMDD, comparison operators on dates,
 * `FT` for full text, `SORT BY <field> [DESC]`.
 * Field names (buyer-country, classification-cpv, place-of-performance, form-type,
 * notice-type, publication-date, deadline-receipt-tender-date-lot, buyer-name,
 * winner-name) come from the field list in https://api.ted.europa.eu/api-v3.yaml.
 */

/** Form types from the eForms notice-type code list ("Tailored by"). */
export const FORM_TYPES = [
  "planning",
  "competition",
  "result",
  "dir-awa-pre",
  "cont-modif",
  "completion",
  "consultation",
] as const;
export type FormType = (typeof FORM_TYPES)[number];

/** eForms notice-type codes, https://docs.ted.europa.eu/eforms/latest/reference/code-lists/notice-type.html */
export const NOTICE_TYPES = [
  "pin-only",
  "pin-buyer",
  "pin-rtl",
  "pin-tran",
  "pin-cfc-standard",
  "pin-cfc-social",
  "qu-sy",
  "cn-standard",
  "cn-social",
  "subco",
  "cn-desg",
  "pmc",
  "veat",
  "can-standard",
  "can-social",
  "can-tran",
  "can-desg",
  "can-modif",
  "compl",
] as const;
export type NoticeType = (typeof NOTICE_TYPES)[number];

/** Belgian NUTS 1 and 2 codes, Eurostat NUTS 2024 (gisco-services.ec.europa.eu NUTS_AT_2024.csv). */
export const BELGIAN_REGIONS: Record<string, string> = {
  BE1: "Brussels-Capital Region",
  BE10: "Brussels-Capital Region",
  BE2: "Flemish Region (Vlaams Gewest)",
  BE21: "Antwerpen",
  BE22: "Limburg",
  BE23: "Oost-Vlaanderen",
  BE24: "Vlaams-Brabant",
  BE25: "West-Vlaanderen",
  BE3: "Walloon Region (Région wallonne)",
  BE31: "Brabant wallon",
  BE32: "Hainaut",
  BE33: "Liège",
  BE34: "Luxembourg",
  BE35: "Namur",
};

export type SortOrder = "newest" | "oldest" | "deadline";

export interface NoticeFilter {
  /** Words searched in the full text (FT). */
  keyword?: string;
  /** Search the keyword as one exact phrase instead of all words. */
  exactPhrase?: boolean;
  /** CPV codes: 8 digits (with or without check digit) or a 2 to 7 digit prefix. */
  cpv?: string[];
  buyerName?: string;
  winnerName?: string;
  /** NUTS codes starting with BE, matched against place-of-performance. */
  regions?: string[];
  publishedFrom?: string;
  publishedTo?: string;
  deadlineFrom?: string;
  deadlineTo?: string;
  formTypes?: FormType[];
  noticeTypes?: NoticeType[];
  /** Restrict to notices whose buyer is in Belgium (buyer-country=BEL). Default true. */
  belgianBuyersOnly?: boolean;
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

export function tedDate(iso: string): string {
  if (!ISO_DATE.test(iso)) throw new Error(`Date "${iso}" must be YYYY-MM-DD.`);
  return iso.replace(/-/g, "");
}

/** Keywords of the expert query grammar; dropped from user text (case-insensitive). */
const GRAMMAR_WORDS = new Set(["and", "or", "not", "in", "sort", "by", "desc"]);

/**
 * Keep letters, digits and a trailing `*` wildcard per word. Everything that has a
 * meaning in the expert query language (quotes, brackets, operators, hyphens, AND/OR/NOT...)
 * is removed, so user text can never change the structure of the query.
 */
export function cleanWords(text: string): string[] {
  return text
    .normalize("NFC")
    .replace(/[^\p{L}\p{N}*\s]/gu, " ")
    .split(/\s+/)
    .map((w) => w.replace(/\*+/g, "*").replace(/^\*+/, ""))
    .filter((w) => w.length > 0 && w !== "*" && !GRAMMAR_WORDS.has(w.replace(/\*$/, "").toLowerCase()));
}

export function normalizeCpv(code: string): string {
  const c = code.trim().replace(/\s/g, "");
  const m = /^(\d{8})(-\d)?$/.exec(c);
  if (m) return m[1];
  if (/^\d{2,7}$/.test(c)) return `${c}*`;
  throw new Error(`CPV code "${code}" must be 8 digits (e.g. 45000000 or 45000000-7) or a 2 to 7 digit prefix.`);
}

export function normalizeRegion(code: string): string {
  const c = code.trim().toUpperCase();
  if (!/^BE[0-9A-Z]{1,3}$/.test(c)) throw new Error(`Region "${code}" must be a Belgian NUTS code such as BE2, BE23 or BE234.`);
  return c;
}

function wordsClause(field: string, text: string): string {
  const words = cleanWords(text);
  if (words.length === 0) throw new Error(`"${text}" has no searchable words.`);
  return words.map((w) => `${field}=(${w})`).join(" AND ");
}

export function buildQuery(filter: NoticeFilter, sort: SortOrder = "newest"): string {
  const parts: string[] = [];
  if (filter.belgianBuyersOnly !== false) parts.push("buyer-country=BEL");

  if (filter.keyword && filter.keyword.trim()) {
    const words = cleanWords(filter.keyword);
    if (words.length === 0) throw new Error(`Keyword "${filter.keyword}" has no searchable words.`);
    if (filter.exactPhrase) {
      parts.push(`FT="${words.map((w) => w.replace(/\*/g, "")).join(" ")}"`);
    } else {
      parts.push(`FT~(${words.join(" ")})`);
    }
  }
  if (filter.cpv?.length) parts.push(`classification-cpv IN (${filter.cpv.map(normalizeCpv).join(" ")})`);
  if (filter.regions?.length) parts.push(`place-of-performance IN (${filter.regions.map(normalizeRegion).join(" ")})`);
  if (filter.buyerName?.trim()) parts.push(`(${wordsClause("buyer-name", filter.buyerName)})`);
  if (filter.winnerName?.trim()) parts.push(`(${wordsClause("winner-name", filter.winnerName)})`);
  if (filter.formTypes?.length) {
    parts.push(filter.formTypes.length === 1 ? `form-type=${filter.formTypes[0]}` : `form-type IN (${filter.formTypes.join(" ")})`);
  }
  if (filter.noticeTypes?.length) parts.push(`notice-type IN (${filter.noticeTypes.join(" ")})`);
  if (filter.publishedFrom) parts.push(`publication-date>=${tedDate(filter.publishedFrom)}`);
  if (filter.publishedTo) parts.push(`publication-date<=${tedDate(filter.publishedTo)}`);
  if (filter.deadlineFrom) parts.push(`deadline-receipt-tender-date-lot>=${tedDate(filter.deadlineFrom)}`);
  if (filter.deadlineTo) parts.push(`deadline-receipt-tender-date-lot<=${tedDate(filter.deadlineTo)}`);

  if (parts.length === 0) throw new Error("Give at least one filter.");
  const sortClause =
    sort === "oldest"
      ? " SORT BY publication-date"
      : sort === "deadline"
        ? " SORT BY deadline-receipt-tender-date-lot"
        : " SORT BY publication-date DESC";
  return parts.join(" AND ") + sortClause;
}

/** Publication numbers look like 831830-2026 (number, dash, year). */
export function normalizePublicationNumber(value: string): string {
  const v = value.trim();
  const m = /^0*(\d{1,8})-(\d{4})$/.exec(v);
  if (!m) throw new Error(`Publication number "${value}" must look like 831830-2026.`);
  return `${m[1]}-${m[2]}`;
}
