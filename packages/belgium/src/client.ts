// Offline Belgian reference logic. No network, no state, no logging of inputs.
// Every rule below names its source; rules not confirmed on a primary source say "unverified".
import { BANK_CODES, BANK_CODES_VERSION } from "./data/bank-codes.js";
import { POSTCODES, POSTCODES_SOURCE } from "./data/postcodes.js";

export const SOURCES = {
  kboRanges:
    "https://www.vlaanderen.be/intern/beleid-en-regelgeving/de-vlaamse-overheid-in-de-kruispuntbank-van-ondernemingen-kbo",
  kboNotation: "https://economie.fgov.be/sites/default/files/Files/Entreprises/BCE/Cookbook-BCE-Open-Data.pdf",
  ogm: "https://febelfin.be/media/pages/publicaties/2023/febelfin-standaarden-voor-online-bankieren/c4626c3d5a-1738925080/febelfin-aos-ogmvcs_0.pdf",
  iban: "https://cdn.standards.iteh.ai/samples/21228/8c19005e318742e7ba49cd4fe544257c/ISO-13616-1997.pdf",
  bankCodes: "https://www.nbb.be/en/payments-and-securities/bank-identification-codes",
  nationalNumber:
    "https://www.rijksregister.fgov.be/sites/default/files/documents/nl/rijksregister/onderrichtingen/IT-lijst/IT000_Rijksregisternummer.pdf",
  bisNumber:
    "https://banquecarrefour.fgov.be/sites/default/files/assets/diensten_en_support/documentatie/tss_registries_concepts_nl.docx",
  holidays: "https://werk.belgie.be/nl/themas/feestdagen-en-verloven/feestdagen",
  postcodes: "https://www.bpost.be/nl/postcodevalidatie-tool",
  provinces: "https://www.dekamer.be/kvvcr/pdf_sections/publications/constitution/GrondwetUK.pdf",
} as const;

const digitsOnly = (s: string) => s.replace(/\D/g, "");

/** 97 - (n mod 97), computed on a digit string with BigInt so long numbers stay exact. */
function mod97Complement(digits: string): number {
  return 97 - Number(BigInt(digits) % 97n);
}

// ---------- KBO/BCE enterprise and establishment unit numbers ----------

export type KboKind = "enterprise" | "establishment_unit";

export interface KboResult {
  valid: boolean;
  kind: KboKind | null;
  number: string | null;
  formatted: string | null;
  vatNumber: string | null;
  reason: string | null;
}

/**
 * Enterprise numbers start with 0 or 1, establishment unit numbers with 2 to 8, both 10 digits (vlaanderen.be).
 * Notation 9999.999.999 and 9.999.999.999 (KBO Open Data cookbook).
 * Check digits: last two = 97 - (first eight mod 97). Unverified on a government primary source.
 * Nine-digit input gets a leading 0 (older enterprise notation). Unverified.
 */
export function checkKboNumber(input: string): KboResult {
  let d = digitsOnly(String(input));
  const bad = (reason: string, kind: KboKind | null = null): KboResult => ({
    valid: false,
    kind,
    number: d.length === 10 ? d : null,
    formatted: null,
    vatNumber: null,
    reason,
  });
  if (/^\d{9}$/.test(d)) d = "0" + d;
  if (!/^\d{10}$/.test(d)) return bad(`Expected 10 digits (or 9 for an old enterprise number), got ${d.length}.`);
  const first = Number(d[0]);
  const kind: KboKind | null = first <= 1 ? "enterprise" : first <= 8 ? "establishment_unit" : null;
  if (!kind) return bad("A KBO number starts with 0 or 1 (enterprise) or 2 to 8 (establishment unit); 9 is not used.");
  const expected = mod97Complement(d.slice(0, 8));
  if (expected !== Number(d.slice(8))) {
    return bad(`Check digits ${d.slice(8)} do not match; expected ${String(expected).padStart(2, "0")}.`, kind);
  }
  const formatted =
    kind === "enterprise"
      ? `${d.slice(0, 4)}.${d.slice(4, 7)}.${d.slice(7)}`
      : `${d.slice(0, 1)}.${d.slice(1, 4)}.${d.slice(4, 7)}.${d.slice(7)}`;
  return { valid: true, kind, number: d, formatted, vatNumber: kind === "enterprise" ? `BE${d}` : null, reason: null };
}

export interface VatResult {
  valid: boolean;
  vatNumber: string | null;
  enterpriseNumber: string | null;
  formatted: string | null;
  reason: string | null;
}

/** Belgian VAT number = "BE" + the 10-digit enterprise number (see guides/belgium.md). */
export function checkVatNumber(input: string): VatResult {
  const s = String(input).toUpperCase().replace(/[\s.\-/]/g, "");
  const country = s.match(/^[A-Z]{2}/)?.[0];
  if (country && country !== "BE") {
    return { valid: false, vatNumber: null, enterpriseNumber: null, formatted: null, reason: `Country prefix ${country} is not BE.` };
  }
  const k = checkKboNumber(s.replace(/^BE/, ""));
  if (k.kind === "establishment_unit") {
    return { valid: false, vatNumber: null, enterpriseNumber: null, formatted: null, reason: "This is an establishment unit number; VAT numbers use the enterprise number." };
  }
  if (!k.valid) return { valid: false, vatNumber: null, enterpriseNumber: null, formatted: null, reason: k.reason };
  return { valid: true, vatNumber: `BE${k.number}`, enterpriseNumber: k.formatted, formatted: `BE ${k.formatted}`, reason: null };
}

// ---------- OGM/VCS structured communication ----------

export interface OgmResult {
  valid: boolean;
  digits: string | null;
  formatted: string | null;
  reason: string | null;
}

/** Febelfin AOS1: 12 digits, last 2 = first 10 mod 97, and 97 when the remainder is 0. */
export function ogmCheckDigits(first10: string): string {
  const r = Number(BigInt(first10) % 97n);
  return String(r === 0 ? 97 : r).padStart(2, "0");
}

export function formatOgm(digits12: string): string {
  return `+++${digits12.slice(0, 3)}/${digits12.slice(3, 7)}/${digits12.slice(7)}+++`;
}

/** Builds an OGM from a base of 1 to 10 digits (left-padded with zeros to 10). */
export function generateOgm(base: string): OgmResult {
  const b = String(base).trim();
  if (!/^\d{1,10}$/.test(b)) {
    return { valid: false, digits: null, formatted: null, reason: "The base must be 1 to 10 digits (no letters)." };
  }
  const first10 = b.padStart(10, "0");
  const digits = first10 + ogmCheckDigits(first10);
  return { valid: true, digits, formatted: formatOgm(digits), reason: null };
}

export function checkOgm(input: string): OgmResult {
  const s = String(input).replace(/[+\s/]/g, "");
  if (!/^\d{12}$/.test(s)) {
    return { valid: false, digits: null, formatted: null, reason: "Expected 12 digits, written +++123/4567/89012+++ or as 12 digits." };
  }
  const expected = ogmCheckDigits(s.slice(0, 10));
  if (expected !== s.slice(10)) {
    return { valid: false, digits: s, formatted: formatOgm(s), reason: `Check digits ${s.slice(10)} do not match; expected ${expected}.` };
  }
  return { valid: true, digits: s, formatted: formatOgm(s), reason: null };
}

// ---------- IBAN and bank codes ----------

export interface Bank {
  code: string;
  bic: string | null;
  nameNl: string | null;
  nameFr: string | null;
}

const BANK_BY_CODE = new Map<string, Bank>(
  BANK_CODES.map(([code, bic, nameNl, nameFr]) => [code, { code, bic, nameNl, nameFr }]),
);

export const BANK_LIST_VERSION = BANK_CODES_VERSION;

export function bankByCode(code: string): Bank | null {
  return BANK_BY_CODE.get(code) ?? null;
}

export function banksByBic(bic: string): Bank[] {
  const b = bic.toUpperCase().replace(/\s/g, "");
  const b8 = b.slice(0, 8);
  return [...BANK_BY_CODE.values()].filter((x) => x.bic && (x.bic === b || x.bic.slice(0, 8) === b8));
}

export function searchBanks(query: string): Bank[] {
  const q = fold(query);
  return [...BANK_BY_CODE.values()].filter((x) => fold(`${x.nameNl ?? ""} ${x.nameFr ?? ""}`).includes(q));
}

/** ISO 13616: move the first four characters to the end, letters to numbers (A=10 ... Z=35), remainder 97 must be 1. */
export function ibanChecksumOk(iban: string): boolean {
  const re = iban.slice(4) + iban.slice(0, 4);
  const num = re.replace(/[A-Z]/g, (c) => String(c.charCodeAt(0) - 55));
  return BigInt(num) % 97n === 1n;
}

export interface IbanResult {
  valid: boolean;
  iban: string | null;
  formatted: string | null;
  bban: string | null;
  bankCode: string | null;
  bank: Bank | null;
  ibanCheckOk: boolean | null;
  nationalCheckOk: boolean | null;
  reason: string | null;
}

/**
 * Belgian IBAN: BE + 2 check digits + 12-digit BBAN (3-digit bank code, 7-digit account, 2 national check digits).
 * The IBAN check follows ISO 13616. The national check (first 10 BBAN digits mod 97, 0 becomes 97) is unverified:
 * the SWIFT IBAN Registry that documents it could not be fetched.
 */
export function checkBelgianIban(input: string): IbanResult {
  const s = String(input).toUpperCase().replace(/[\s-]/g, "").replace(/^IBAN/, "");
  const empty = { iban: null, formatted: null, bban: null, bankCode: null, bank: null, ibanCheckOk: null, nationalCheckOk: null };
  if (!s.startsWith("BE")) return { valid: false, ...empty, reason: "Not a Belgian IBAN (it must start with BE)." };
  if (!/^BE\d{14}$/.test(s)) return { valid: false, ...empty, reason: `A Belgian IBAN is BE plus 14 digits (16 characters); got ${s.length} characters.` };
  const bban = s.slice(4);
  const bankCode = bban.slice(0, 3);
  const ibanCheckOk = ibanChecksumOk(s);
  const r = Number(BigInt(bban.slice(0, 10)) % 97n);
  const nationalCheckOk = (r === 0 ? 97 : r) === Number(bban.slice(10));
  const bank = bankByCode(bankCode);
  const reasons: string[] = [];
  if (!ibanCheckOk) reasons.push("IBAN check digits do not match (ISO 13616 mod 97).");
  if (!nationalCheckOk) reasons.push("Belgian account check digits do not match.");
  if (!bank) reasons.push(`Bank code ${bankCode} is not allocated in the NBB list of ${BANK_CODES_VERSION}.`);
  return {
    valid: ibanCheckOk && nationalCheckOk,
    iban: s,
    formatted: s.match(/.{1,4}/g)!.join(" "),
    bban,
    bankCode,
    bank,
    ibanCheckOk,
    nationalCheckOk,
    reason: reasons.length ? reasons.join(" ") : null,
  };
}

// ---------- National register number (rijksregisternummer) and bis number ----------

export interface NationalNumberResult {
  valid: boolean;
  type: "national_register" | "bis_sex_unknown" | "bis_sex_known" | null;
  birthDate: string | null;
  birthYear: number | null;
  century: "1900s_or_1800s" | "2000s" | null;
  sex: "male" | "female" | null;
  reason: string | null;
  note: string | null;
}

/** CBSS registries concepts: "de geboortedatum [kan] niet worden afgeleid uit het INSZ"; the date part is only what was encoded. */
export const NATIONAL_NUMBER_NOTE =
  "birthDate, birthYear and sex are what the number encodes, not authoritative data: the CBSS says the birth date cannot be " +
  "derived from the number (incomplete dates and full day counters move it), a bis number keeps its number when the sex changes, " +
  "and a number from before 2000 can be from the 1800s (birthYear assumes 19yy).";

/**
 * Structure yyMMddcccss (IT000, KSZ registries concepts). Check digits 97 - (yyMMddccc mod 97), with a "2" put in
 * front for people born in 2000 or later. Bis numbers add 20 (sex unknown) or 40 (sex known) to the month.
 * The number itself is never returned, stored or logged.
 */
export function checkNationalNumber(input: string): NationalNumberResult {
  const d = digitsOnly(String(input));
  const none = { type: null, birthDate: null, birthYear: null, century: null, sex: null } as const;
  if (d.length !== 11) return { valid: false, ...none, reason: `Expected 11 digits, got ${d.length}.`, note: null };
  const first9 = d.slice(0, 9);
  const check = Number(d.slice(9));
  let century: NationalNumberResult["century"] = null;
  if (mod97Complement(first9) === check) century = "1900s_or_1800s";
  else if (mod97Complement("2" + first9) === check) century = "2000s";
  if (!century) return { valid: false, ...none, reason: "Check digits do not match for a birth year before or after 2000.", note: null };

  const yy = Number(d.slice(0, 2));
  const mmRaw = Number(d.slice(2, 4));
  const dd = Number(d.slice(4, 6));
  const seq = Number(d.slice(6, 9));
  let type: NationalNumberResult["type"];
  let mm: number;
  if (mmRaw <= 12) [type, mm] = ["national_register", mmRaw];
  else if (mmRaw >= 21 && mmRaw <= 32) [type, mm] = ["bis_sex_unknown", mmRaw - 20];
  else if (mmRaw >= 41 && mmRaw <= 52) [type, mm] = ["bis_sex_known", mmRaw - 40];
  else return { valid: false, ...none, reason: "The month part is not 00-12 (national register), 21-32 or 41-52 (bis number).", note: null };
  // CBSS registries concepts: the day part of a bis number is 01-31 (an unknown day is written 01).
  if (type !== "national_register" && dd === 0) {
    return { valid: false, ...none, reason: "A bis number has a day part of 01-31; 00 is only used in national register numbers.", note: null };
  }

  const year = century === "2000s" ? 2000 + yy : 1900 + yy;
  let birthDate: string | null = null;
  if (mm >= 1 && dd >= 1) {
    const iso = `${year}-${String(mm).padStart(2, "0")}-${String(dd).padStart(2, "0")}`;
    const t = new Date(`${iso}T00:00:00Z`);
    if (Number.isNaN(t.getTime()) || t.toISOString().slice(0, 10) !== iso) {
      return { valid: false, ...none, reason: "The date part is not a real calendar date.", note: null };
    }
    birthDate = iso;
  }
  // Sequence parity: odd = man, even = woman (IT000, CBSS). Not meaningful for a bis number made without a known sex.
  const sex = type === "bis_sex_unknown" ? null : seq % 2 === 1 ? "male" : "female";
  return { valid: true, type, birthDate, birthYear: year, century, sex, reason: null, note: NATIONAL_NUMBER_NOTE };
}

// ---------- Public holidays ----------

/** Gregorian Easter Sunday (anonymous Gregorian algorithm, also known as Meeus/Jones/Butcher). */
export function easterSunday(year: number): string {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

function addDays(iso: string, n: number): string {
  const t = new Date(`${iso}T00:00:00Z`);
  t.setUTCDate(t.getUTCDate() + n);
  return t.toISOString().slice(0, 10);
}

export interface Holiday {
  date: string;
  weekday: string;
  nameNl: string;
  nameFr: string;
  nameEn: string;
  fallsOnSunday: boolean;
}

/** The ten legal public holidays listed by FPS Employment (werk.belgie.be); Dutch names as on that page. */
export function publicHolidays(year: number): Holiday[] {
  const easter = easterSunday(year);
  const y = String(year);
  const rows: Array<[string, string, string, string]> = [
    [`${y}-01-01`, "Nieuwjaar", "Nouvel An", "New Year's Day"],
    [addDays(easter, 1), "Paasmaandag", "Lundi de Pâques", "Easter Monday"],
    [`${y}-05-01`, "Feest van de Arbeid", "Fête du Travail", "Labour Day"],
    [addDays(easter, 39), "Hemelvaartsdag", "Ascension", "Ascension Day"],
    [addDays(easter, 50), "Pinkstermaandag", "Lundi de Pentecôte", "Whit Monday"],
    [`${y}-07-21`, "Nationale feestdag", "Fête nationale", "National Day"],
    [`${y}-08-15`, "Tenhemelopneming", "Assomption", "Assumption"],
    [`${y}-11-01`, "Allerheiligen", "Toussaint", "All Saints' Day"],
    [`${y}-11-11`, "Wapenstilstand", "Armistice", "Armistice Day"],
    [`${y}-12-25`, "Kerstmis", "Noël", "Christmas Day"],
  ];
  return rows.map(([date, nameNl, nameFr, nameEn]) => {
    const wd = new Date(`${date}T00:00:00Z`).getUTCDay();
    return { date, weekday: WEEKDAYS[wd], nameNl, nameFr, nameEn, fallsOnSunday: wd === 0 };
  });
}

// ---------- Postcodes ----------

export type Region = "Flemish Region" | "Walloon Region" | "Brussels-Capital Region";

/** Constitution art. 5: the five provinces of each region. Brussels-Capital has no province. */
const PROVINCES: Record<string, { en: string; region: Region }> = {
  ANTWERPEN: { en: "Antwerp", region: "Flemish Region" },
  "VLAAMS-BRABANT": { en: "Flemish Brabant", region: "Flemish Region" },
  "WEST-VLAANDEREN": { en: "West Flanders", region: "Flemish Region" },
  "OOST-VLAANDEREN": { en: "East Flanders", region: "Flemish Region" },
  LIMBURG: { en: "Limburg", region: "Flemish Region" },
  "WAALS-BRABANT": { en: "Walloon Brabant", region: "Walloon Region" },
  HENEGOUWEN: { en: "Hainaut", region: "Walloon Region" },
  LUIK: { en: "Liège", region: "Walloon Region" },
  LUXEMBURG: { en: "Luxembourg", region: "Walloon Region" },
  NAMEN: { en: "Namur", region: "Walloon Region" },
};

export interface PostcodePlace {
  postcode: string;
  place: string;
  isSubMunicipality: boolean | null;
  municipality: string;
  province: string | null;
  provinceNl: string | null;
  region: Region | null;
}

function toPlace(row: (typeof POSTCODES)[number]): PostcodePlace {
  const [postcode, place, sub, municipality, provNl] = row;
  let province: string | null = null;
  let region: Region | null = null;
  if (provNl === "BRUSSEL") region = "Brussels-Capital Region"; // bpost puts BRUSSEL in its province column
  else if (provNl && PROVINCES[provNl]) [province, region] = [PROVINCES[provNl].en, PROVINCES[provNl].region];
  return { postcode, place, isSubMunicipality: sub, municipality, province, provinceNl: provNl, region };
}

export const POSTCODE_LIST_SOURCE = POSTCODES_SOURCE;

export function placesByPostcode(code: string): PostcodePlace[] {
  const c = String(code).trim();
  return POSTCODES.filter((r) => r[0] === c).map(toPlace);
}

export function fold(s: string): string {
  return s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

export function searchPlaces(name: string): PostcodePlace[] {
  const q = fold(name);
  if (!q) return [];
  return POSTCODES.filter((r) => fold(r[1]).includes(q) || fold(r[3]).includes(q)).map(toPlace);
}
