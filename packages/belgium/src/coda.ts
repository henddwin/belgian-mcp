// CODA (coded statement of account) parser, after the Febelfin standard version 2.6 (February 2018), Annexe I.
// Version 2.7 (July 2025) keeps the same record layout; it only adds card scheme values in structured
// communications 111, 113 and 114 (Annex V "update 2.7").
// https://febelfin.be/media/pages/publicaties/2021/gecodeerde-berichtgeving-coda/cffe8cc691-1694763197/standard-coda-2.6-en.pdf
//
// Positions in comments are the 1-based positions of the standard. Every record is 128 characters.
import { checkOgm } from "./client.js";

export const CODA_STANDARD =
  "https://febelfin.be/media/pages/publicaties/2021/gecodeerde-berichtgeving-coda/cffe8cc691-1694763197/standard-coda-2.6-en.pdf";

/** Annexe II, family codes (identical in 2.6 and 2.7). */
export const CODA_FAMILIES: Record<string, string> = {
  "01": "Domestic or local SEPA credit transfers",
  "02": "Instant SEPA credit transfer",
  "03": "Cheques",
  "04": "Cards",
  "05": "Direct debit",
  "07": "Domestic commercial paper",
  "09": "Counter transactions",
  "11": "Securities",
  "13": "Credit",
  "30": "Various transactions",
  "35": "Closing (periodical settlements for interest, costs, ...)",
  "41": "International credit transfers - non-SEPA credit transfers",
  "43": "Foreign cheques",
  "47": "Foreign commercial paper",
  "80": "Separately charged costs and provisions",
};

/** Section 3.1, meaning of the first digit of the transaction code. */
const CODA_TYPES: Record<string, string> = {
  "0": "Simple amount without detailed data",
  "1": "Amount as totalised by the customer",
  "2": "Amount as totalised by the bank",
  "3": "Simple amount with detailed data",
  "5": "Detail of 1",
  "6": "Detail of 2, simple amount without detailed data",
  "7": "Detail of 2, simple amount with detailed data",
  "8": "Detail of 3",
  "9": "Detail of 7",
};

const R_TRANSACTION: Record<string, string> = { "1": "reject", "2": "return", "3": "refund", "4": "reversal", "5": "cancellation" };

export class CodaError extends Error {}

/** Characters from position `from` to `to` (1-based, inclusive). */
const pos = (line: string, from: number, to: number) => line.slice(from - 1, to);
const trimOrNull = (s: string) => (s.trim() === "" ? null : s.trim());

/** DDMMYY to YYYY-MM-DD. Two-digit years are read as 20YY. 000000 gives null. */
export function codaDate(s: string): string | null {
  if (!/^\d{6}$/.test(s) || s === "000000") return null;
  return `20${s.slice(4, 6)}-${s.slice(2, 4)}-${s.slice(0, 2)}`;
}

/** 15 digits = 12 integer positions + 3 decimals; sign 0 = credit, 1 = debit. Returned in units of the currency. */
export function codaAmount(digits: string, sign?: string): number {
  if (!/^\d{15}$/.test(digits)) throw new CodaError(`Amount field "${digits}" is not 15 digits.`);
  const v = Number(digits.slice(0, 12)) + Number(digits.slice(12)) / 1000;
  return sign === "1" ? -v : v;
}

export interface CodaAccount {
  structure: "belgian_bban" | "foreign_bban" | "belgian_iban" | "foreign_iban";
  number: string | null;
  currency: string | null;
}

/** Section 7.5: account number and currency code, 37 characters, layout decided by record 1 position 2. */
function parseAccount(structure: string, s: string): CodaAccount {
  switch (structure) {
    case "0":
      return { structure: "belgian_bban", number: trimOrNull(s.slice(0, 12)), currency: trimOrNull(s.slice(13, 16)) };
    case "1":
      return { structure: "foreign_bban", number: trimOrNull(s.slice(0, 34)), currency: trimOrNull(s.slice(34, 37)) };
    case "2":
      return { structure: "belgian_iban", number: trimOrNull(s.slice(0, 31)), currency: trimOrNull(s.slice(34, 37)) };
    case "3":
      return { structure: "foreign_iban", number: trimOrNull(s.slice(0, 34)), currency: trimOrNull(s.slice(34, 37)) };
    default:
      throw new CodaError(`Unknown account structure "${structure}" in record 1 position 2 (expected 0 to 3).`);
  }
}

export interface TransactionCode {
  code: string;
  type: string;
  typeMeaning: string | null;
  family: string;
  familyName: string | null;
  transaction: string;
  category: string;
}

function parseTransactionCode(code: string): TransactionCode {
  return {
    code,
    type: code[0],
    typeMeaning: CODA_TYPES[code[0]] ?? null,
    family: code.slice(1, 3),
    familyName: CODA_FAMILIES[code.slice(1, 3)] ?? null,
    transaction: code.slice(3, 5),
    category: code.slice(5, 8),
  };
}

export interface Communication {
  structured: boolean;
  /** Annex III type, e.g. 101 = credit transfer with OGM/VCS structured communication. */
  structuredType: string | null;
  text: string | null;
  /** For types 101 and 102: the 12-digit OGM/VCS reference and its check. */
  ogm: { digits: string; formatted: string | null; valid: boolean } | null;
  /** For type 100: the ISO 11649 creditor reference (RF...). */
  creditorReference: string | null;
}

function buildCommunication(structured: boolean, raw: string): Communication {
  if (!structured) {
    return { structured: false, structuredType: null, text: trimOrNull(raw.replace(/\s+$/, "")), ogm: null, creditorReference: null };
  }
  const structuredType = raw.slice(0, 3);
  const body = raw.slice(3);
  let ogm: Communication["ogm"] = null;
  let creditorReference: string | null = null;
  if (structuredType === "101" || structuredType === "102") {
    const digits = body.slice(0, 12);
    const r = checkOgm(digits);
    ogm = { digits, formatted: r.formatted, valid: r.valid };
  } else if (structuredType === "100") {
    creditorReference = body.trim().split(/\s+/)[0] || null;
  }
  return { structured: true, structuredType, text: trimOrNull(body.replace(/\s+$/, "")), ogm, creditorReference };
}

export interface CodaInformation {
  sequence: string;
  detail: string;
  bankReference: string | null;
  transactionCode: TransactionCode;
  communication: Communication;
}

export interface CodaMovement {
  sequence: string;
  detail: string;
  bankReference: string | null;
  amount: number;
  valueDate: string | null;
  entryDate: string | null;
  transactionCode: TransactionCode;
  communication: Communication;
  globalisationCode: string;
  paperStatementSequence: string;
  customerReference: string | null;
  counterparty: { name: string | null; account: string | null; accountRaw: string | null; bic: string | null };
  rTransaction: string | null;
  reasonCode: string | null;
  categoryPurpose: string | null;
  purpose: string | null;
  information: CodaInformation[];
}

export interface CodaStatement {
  header: {
    creationDate: string | null;
    bankIdentificationNumber: string;
    applicationCode: string;
    duplicate: boolean;
    fileReference: string | null;
    addressee: string | null;
    bic: string | null;
    accountHolderEnterpriseNumber: string | null;
    separateApplicationCode: string;
    transactionReference: string | null;
    relatedReference: string | null;
    versionCode: string;
  };
  account: CodaAccount | null;
  accountHolderName: string | null;
  accountDescription: string | null;
  statementSequence: string | null;
  paperStatementSequence: string | null;
  oldBalance: { amount: number; date: string | null } | null;
  newBalance: { amount: number; date: string | null } | null;
  movements: CodaMovement[];
  freeCommunications: string[];
  trailer: { recordCount: number; debitTotal: number; creditTotal: number; multipleFileCode: string } | null;
  checks: {
    recordCountMatches: boolean | null;
    debitTotalMatches: boolean | null;
    creditTotalMatches: boolean | null;
    balanceMatches: boolean | null;
  };
  totals: { movements: number; debit: number; credit: number };
}

export interface CodaParseResult {
  statements: CodaStatement[];
  warnings: string[];
}

const round3 = (n: number) => Math.round(n * 1000) / 1000;

function newStatement(line: string, lineNo: number): CodaStatement {
  const versionCode = pos(line, 128, 128);
  if (versionCode !== "2") {
    throw new CodaError(`Line ${lineNo}: header version code is "${versionCode}"; this parser reads CODA version 2 files only.`);
  }
  const holder = pos(line, 72, 82);
  return {
    header: {
      creationDate: codaDate(pos(line, 6, 11)),
      bankIdentificationNumber: pos(line, 12, 14),
      applicationCode: pos(line, 15, 16),
      duplicate: pos(line, 17, 17) === "D",
      fileReference: trimOrNull(pos(line, 25, 34)),
      addressee: trimOrNull(pos(line, 35, 60)),
      bic: trimOrNull(pos(line, 61, 71)),
      // "0 + company number": 11 digits, the last 10 are the enterprise number.
      accountHolderEnterpriseNumber: /^\d{11}$/.test(holder) && holder !== "00000000000" ? holder.slice(1) : null,
      separateApplicationCode: pos(line, 84, 88),
      transactionReference: trimOrNull(pos(line, 89, 104)),
      relatedReference: trimOrNull(pos(line, 105, 120)),
      versionCode,
    },
    account: null,
    accountHolderName: null,
    accountDescription: null,
    statementSequence: null,
    paperStatementSequence: null,
    oldBalance: null,
    newBalance: null,
    movements: [],
    freeCommunications: [],
    trailer: null,
    checks: { recordCountMatches: null, debitTotalMatches: null, creditTotalMatches: null, balanceMatches: null },
    totals: { movements: 0, debit: 0, credit: 0 },
  };
}

/** Parses the text of a CODA file (one or more statements). Throws CodaError with the line number on malformed input. */
export function parseCoda(text: string): CodaParseResult {
  const lines = text.split(/\r?\n/);
  while (lines.length && lines[lines.length - 1].trim() === "") lines.pop();
  if (lines.length === 0) throw new CodaError("The file is empty.");

  const warnings: string[] = [];
  let padded = 0;
  const statements: CodaStatement[] = [];
  let st: CodaStatement | null = null;
  let mv: CodaMovement | null = null;
  let info: { item: CodaInformation; raw: string; structured: boolean } | null = null;
  let mvRaw: { text: string; structured: boolean } | null = null;
  let freeBuf: string[] = [];
  let counted = 0;

  const closeInfo = () => {
    if (info && mv) {
      info.item.communication = buildCommunication(info.structured, info.raw);
      mv.information.push(info.item);
    }
    info = null;
  };
  const closeMovement = () => {
    closeInfo();
    if (mv && mvRaw) mv.communication = buildCommunication(mvRaw.structured, mvRaw.text);
    mv = null;
    mvRaw = null;
  };
  const need = (lineNo: number, what: string): CodaStatement => {
    if (!st) throw new CodaError(`Line ${lineNo}: ${what} before a header record (0).`);
    return st;
  };

  lines.forEach((rawLine, i) => {
    const lineNo = i + 1;
    if (rawLine.length > 128) throw new CodaError(`Line ${lineNo} is ${rawLine.length} characters; CODA records are 128.`);
    if (rawLine.trim() === "") throw new CodaError(`Line ${lineNo} is empty inside the file.`);
    if (rawLine.length < 128) padded++;
    const line = rawLine.padEnd(128, " ");
    const id = line[0];
    const article = line[1];

    switch (id) {
      case "0": {
        if (st && !st.trailer) throw new CodaError(`Line ${lineNo}: new header before the trailer record (9) of the previous statement.`);
        st = newStatement(line, lineNo);
        statements.push(st);
        counted = 0;
        freeBuf = [];
        return;
      }
      case "1": {
        const s = need(lineNo, "old balance record (1)");
        counted++;
        const structure = pos(line, 2, 2);
        s.account = parseAccount(structure, pos(line, 6, 42));
        s.paperStatementSequence = pos(line, 3, 5);
        s.oldBalance = { amount: codaAmount(pos(line, 44, 58), pos(line, 43, 43)), date: codaDate(pos(line, 59, 64)) };
        s.accountHolderName = trimOrNull(pos(line, 65, 90));
        s.accountDescription = trimOrNull(pos(line, 91, 125));
        s.statementSequence = pos(line, 126, 128);
        return;
      }
      case "2": {
        const s = need(lineNo, "movement record (2)");
        counted++;
        if (article === "1") {
          closeMovement();
          const structured = pos(line, 62, 62) === "1";
          mv = {
            sequence: pos(line, 3, 6),
            detail: pos(line, 7, 10),
            bankReference: trimOrNull(pos(line, 11, 31)),
            amount: codaAmount(pos(line, 33, 47), pos(line, 32, 32)),
            valueDate: codaDate(pos(line, 48, 53)),
            entryDate: codaDate(pos(line, 116, 121)),
            transactionCode: parseTransactionCode(pos(line, 54, 61)),
            communication: buildCommunication(false, ""),
            globalisationCode: pos(line, 125, 125),
            paperStatementSequence: pos(line, 122, 124),
            customerReference: null,
            counterparty: { name: null, account: null, accountRaw: null, bic: null },
            rTransaction: null,
            reasonCode: null,
            categoryPurpose: null,
            purpose: null,
            information: [],
          };
          mvRaw = { text: pos(line, 63, 115), structured };
          s.movements.push(mv);
          return;
        }
        const m = mv as CodaMovement | null;
        if (!m || !mvRaw) throw new CodaError(`Line ${lineNo}: record 2.${article} without a preceding record 2.1.`);
        if (article === "2") {
          mvRaw.text += pos(line, 11, 63);
          m.customerReference = trimOrNull(pos(line, 64, 98));
          m.counterparty.bic = trimOrNull(pos(line, 99, 109));
          const r = pos(line, 113, 113).trim();
          m.rTransaction = r ? R_TRANSACTION[r] ?? r : null;
          m.reasonCode = trimOrNull(pos(line, 114, 117));
          m.categoryPurpose = trimOrNull(pos(line, 118, 121));
          m.purpose = trimOrNull(pos(line, 122, 125));
          return;
        }
        if (article === "3") {
          const acc = pos(line, 11, 47);
          m.counterparty.accountRaw = trimOrNull(acc);
          m.counterparty.account = acc.trim().split(/\s+/)[0] || null;
          m.counterparty.name = trimOrNull(pos(line, 48, 82));
          mvRaw.text += pos(line, 83, 125);
          return;
        }
        throw new CodaError(`Line ${lineNo}: unknown article code "${article}" for record 2.`);
      }
      case "3": {
        need(lineNo, "information record (3)");
        counted++;
        if (!mv) throw new CodaError(`Line ${lineNo}: information record (3) without a preceding movement record (2).`);
        if (article === "1") {
          closeInfo();
          info = {
            item: {
              sequence: pos(line, 3, 6),
              detail: pos(line, 7, 10),
              bankReference: trimOrNull(pos(line, 11, 31)),
              transactionCode: parseTransactionCode(pos(line, 32, 39)),
              communication: buildCommunication(false, ""),
            },
            raw: pos(line, 41, 113),
            structured: pos(line, 40, 40) === "1",
          };
          return;
        }
        const inf = info as { item: CodaInformation; raw: string; structured: boolean } | null;
        if (!inf) throw new CodaError(`Line ${lineNo}: record 3.${article} without a preceding record 3.1.`);
        if (article === "2") {
          inf.raw += pos(line, 11, 115);
          return;
        }
        if (article === "3") {
          inf.raw += pos(line, 11, 100);
          return;
        }
        throw new CodaError(`Line ${lineNo}: unknown article code "${article}" for record 3.`);
      }
      case "8": {
        const s = need(lineNo, "new balance record (8)");
        counted++;
        closeMovement();
        s.newBalance = { amount: codaAmount(pos(line, 43, 57), pos(line, 42, 42)), date: codaDate(pos(line, 58, 63)) };
        return;
      }
      case "4": {
        need(lineNo, "free communication record (4)");
        closeMovement();
        const detail = pos(line, 7, 10);
        const t = pos(line, 33, 112);
        if (detail === "0000" && freeBuf.length) {
          st!.freeCommunications.push(freeBuf.join("").trim());
          freeBuf = [];
        }
        freeBuf.push(t);
        return;
      }
      case "9": {
        const s = need(lineNo, "trailer record (9)");
        closeMovement();
        if (freeBuf.length) s.freeCommunications.push(freeBuf.join("").trim());
        freeBuf = [];
        s.trailer = {
          recordCount: Number(pos(line, 17, 22)),
          debitTotal: codaAmount(pos(line, 23, 37)),
          creditTotal: codaAmount(pos(line, 38, 52)),
          multipleFileCode: pos(line, 128, 128),
        };
        finish(s, counted);
        return;
      }
      default:
        throw new CodaError(`Line ${lineNo}: unknown record identification "${id}".`);
    }
  });

  if (padded) warnings.push(`${padded} line(s) were shorter than 128 characters and were read as if padded with spaces.`);
  const last = statements[statements.length - 1] as CodaStatement | undefined;
  if (!last) throw new CodaError("No header record (0) found; this does not look like a CODA file.");
  if (!last.trailer) warnings.push("The last statement has no trailer record (9); the file may be cut off.");
  for (const s of statements) {
    const c = s.checks;
    if (c.recordCountMatches === false) warnings.push(`Statement ${s.statementSequence ?? "?"}: record count differs from the trailer.`);
    if (c.debitTotalMatches === false || c.creditTotalMatches === false)
      warnings.push(`Statement ${s.statementSequence ?? "?"}: debit or credit total differs from the trailer.`);
    if (c.balanceMatches === false) warnings.push(`Statement ${s.statementSequence ?? "?"}: old balance plus movements does not equal the new balance.`);
  }
  return { statements, warnings };
}

/** Trailer checks: the sums cover type 2 records with detail number 0000 (Annexe I, trailer record 9). */
function finish(s: CodaStatement, counted: number) {
  const top = s.movements.filter((m) => m.detail === "0000");
  const debit = round3(top.filter((m) => m.amount < 0).reduce((a, m) => a - m.amount, 0));
  const credit = round3(top.filter((m) => m.amount > 0).reduce((a, m) => a + m.amount, 0));
  s.totals = { movements: s.movements.length, debit, credit };
  if (s.trailer) {
    s.checks.recordCountMatches = s.trailer.recordCount === counted;
    s.checks.debitTotalMatches = round3(s.trailer.debitTotal) === debit;
    s.checks.creditTotalMatches = round3(s.trailer.creditTotal) === credit;
  }
  // A separate application zeroes both balances (section 7.2.1), so the balance check does not apply there.
  const zeroed = s.oldBalance?.amount === 0 && s.newBalance?.amount === 0 && s.movements.length > 0;
  if (s.oldBalance && s.newBalance && !zeroed) {
    s.checks.balanceMatches = round3(s.oldBalance.amount + credit - debit) === round3(s.newBalance.amount);
  }
}
