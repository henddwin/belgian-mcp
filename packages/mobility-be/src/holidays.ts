/**
 * The ten Belgian legal public holidays (wettelijke feestdagen / jours fériés légaux), computed locally.
 *
 * Source: FOD Werkgelegenheid, Arbeid en Sociaal Overleg,
 * https://werk.belgie.be/nl/themas/feestdagen-en-verloven/feestdagen (read 2026-12-24):
 * 1 January, Easter Monday, 1 May, Ascension Day, Whit Monday, 21 July, 15 August,
 * 1 November, 11 November, 25 December. A holiday on a Sunday (or on a usual inactive day)
 * must be replaced by a working day chosen per company or joint committee; that replacement
 * day cannot be computed here.
 */

export interface LegalHoliday {
  date: string;
  key: string;
  nl: string;
  fr: string;
  en: string;
}

/** Easter Sunday (Gregorian), anonymous algorithm (Meeus/Jones/Butcher). */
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
  return iso(year, month, day);
}

function iso(y: number, m: number, d: number): string {
  return `${String(y).padStart(4, "0")}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

export function addDays(date: string, days: number): string {
  const t = Date.parse(`${date}T00:00:00Z`) + days * 86_400_000;
  return new Date(t).toISOString().slice(0, 10);
}

/** 0 = Sunday ... 6 = Saturday */
export function weekday(date: string): number {
  return new Date(`${date}T00:00:00Z`).getUTCDay();
}

export const WEEKDAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

export function legalHolidays(year: number): LegalHoliday[] {
  const easter = easterSunday(year);
  return [
    { date: iso(year, 1, 1), key: "new_year", nl: "Nieuwjaar", fr: "Nouvel An", en: "New Year's Day" },
    { date: addDays(easter, 1), key: "easter_monday", nl: "Paasmaandag", fr: "Lundi de Pâques", en: "Easter Monday" },
    { date: iso(year, 5, 1), key: "labour_day", nl: "Dag van de Arbeid", fr: "Fête du Travail", en: "Labour Day" },
    { date: addDays(easter, 39), key: "ascension", nl: "O.L.H. Hemelvaart", fr: "Ascension", en: "Ascension Day" },
    { date: addDays(easter, 50), key: "whit_monday", nl: "Pinkstermaandag", fr: "Lundi de Pentecôte", en: "Whit Monday" },
    { date: iso(year, 7, 21), key: "national_day", nl: "Nationale feestdag", fr: "Fête nationale", en: "National Day" },
    { date: iso(year, 8, 15), key: "assumption", nl: "O.L.V. Hemelvaart", fr: "Assomption", en: "Assumption Day" },
    { date: iso(year, 11, 1), key: "all_saints", nl: "Allerheiligen", fr: "Toussaint", en: "All Saints' Day" },
    { date: iso(year, 11, 11), key: "armistice", nl: "Wapenstilstand", fr: "Armistice", en: "Armistice Day" },
    { date: iso(year, 12, 25), key: "christmas", nl: "Kerstmis", fr: "Noël", en: "Christmas Day" },
  ];
}

export function legalHolidayOn(date: string): LegalHoliday | undefined {
  return legalHolidays(Number(date.slice(0, 4))).find((h) => h.date === date);
}

export interface WorkingDayCount {
  from: string;
  to: string;
  calendarDays: number;
  weekendDays: number;
  legalHolidaysOnWeekdays: { date: string; name: string }[];
  legalHolidaysOnWeekend: { date: string; name: string }[];
  workingDays: number;
}

/**
 * Monday to Friday minus the legal holidays that fall on a weekday, both ends inclusive.
 * Holidays that fall on a weekend are listed separately: they need a replacement day.
 */
export function countWorkingDays(from: string, to: string): WorkingDayCount {
  let calendarDays = 0;
  let weekendDays = 0;
  const onWeekdays: { date: string; name: string }[] = [];
  const onWeekend: { date: string; name: string }[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) {
    calendarDays++;
    const wd = weekday(d);
    const weekend = wd === 0 || wd === 6;
    if (weekend) weekendDays++;
    const h = legalHolidayOn(d);
    if (h) (weekend ? onWeekend : onWeekdays).push({ date: d, name: h.en });
  }
  return {
    from,
    to,
    calendarDays,
    weekendDays,
    legalHolidaysOnWeekdays: onWeekdays,
    legalHolidaysOnWeekend: onWeekend,
    workingDays: calendarDays - weekendDays - onWeekdays.length,
  };
}
