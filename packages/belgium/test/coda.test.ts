import { describe, expect, it } from "vitest";
import { CodaError, codaAmount, codaDate, parseCoda } from "../src/coda.js";
import { fixture } from "./helpers.js";

describe("CODA parser", () => {
  const res = parseCoda(fixture("synthetic-statement.cod"));
  const st = res.statements[0];

  it("reads the header and account", () => {
    expect(res.statements).toHaveLength(1);
    expect(st.header).toMatchObject({
      creationDate: "2024-12-26", bankIdentificationNumber: "539", applicationCode: "05", duplicate: false,
      addressee: "VOORBEELD BV", bic: "GKCCBEBB", accountHolderEnterpriseNumber: "0123456749", versionCode: "2",
    });
    expect(st.account).toEqual({ structure: "belgian_iban", number: "BE68539007547034", currency: "EUR" });
    expect(st.accountHolderName).toBe("VOORBEELD BV");
    expect(st.oldBalance).toEqual({ amount: 1000, date: "2026-12-23" });
    expect(st.newBalance).toEqual({ amount: 1175.25, date: "2026-12-24" });
  });

  it("reads a credit with an OGM, counterparty and information record", () => {
    const m = st.movements[0];
    expect(m).toMatchObject({ sequence: "0001", detail: "0000", amount: 250.5, valueDate: "2026-12-24", entryDate: "2026-12-24" });
    expect(m.transactionCode).toMatchObject({ code: "00150000", family: "01", familyName: "Domestic or local SEPA credit transfers", transaction: "50" });
    expect(m.communication.structured).toBe(true);
    expect(m.communication.structuredType).toBe("101");
    expect(m.communication.ogm).toEqual({ digits: "000001234526", formatted: "+++000/0012/34526+++", valid: true });
    expect(m.customerReference).toBe("E2E-SYNTH-0001");
    expect(m.counterparty).toEqual({ name: "KLANT NV", account: "BE71096123456769", accountRaw: expect.stringContaining("EUR"), bic: "GEBABEBB" });
    expect(m.categoryPurpose).toBe("SUPP");
    expect(m.purpose).toBe("GDDS");
    expect(m.information).toHaveLength(1);
    expect(m.information[0].communication.text).toBe("Factuur 2026/0012 levering december");
  });

  it("reads a debit with a free communication", () => {
    const m = st.movements[1];
    expect(m.amount).toBe(-75.25);
    expect(m.communication).toMatchObject({ structured: false, text: "Huur december" });
  });

  it("checks against the trailer and the balances", () => {
    expect(st.trailer).toEqual({ recordCount: 7, debitTotal: 75.25, creditTotal: 250.5, multipleFileCode: "2" });
    expect(st.checks).toEqual({ recordCountMatches: true, debitTotalMatches: true, creditTotalMatches: true, balanceMatches: true });
    expect(st.freeCommunications).toEqual(["Nieuwe tarieven vanaf 1 januari."]);
    expect(res.warnings).toEqual([]);
  });

  it("warns when a total does not match instead of hiding it", () => {
    const broken = fixture("synthetic-statement.cod").replace("000007000000000075250", "000007000000000075251");
    const r = parseCoda(broken);
    expect(r.statements[0].checks.debitTotalMatches).toBe(false);
    expect(r.warnings.join(" ")).toMatch(/debit or credit total/);
  });

  it("reads a short line as padded with spaces and says so", () => {
    const lines = fixture("synthetic-statement.cod").split("\r\n");
    lines[8] = lines[8].slice(0, 112); // record 4 cut after its text field
    const r = parseCoda(lines.join("\n"));
    expect(r.statements[0].freeCommunications).toEqual(["Nieuwe tarieven vanaf 1 januari."]);
    expect(r.warnings[0]).toMatch(/1 line\(s\) were shorter than 128/);
  });

  it("refuses lines longer than 128 characters", () => {
    const lines = fixture("synthetic-statement.cod").split("\r\n");
    lines[2] += "X";
    expect(() => parseCoda(lines.join("\r\n"))).toThrow(/Line 3 is 129 characters/);
  });

  it("fails clearly on files that are not CODA", () => {
    expect(() => parseCoda("hello world")).toThrow(CodaError);
    expect(() => parseCoda("")).toThrow(/empty/);
    const v1 = fixture("synthetic-statement.cod").replace(/^(.{127})2/, "$11");
    expect(() => parseCoda(v1)).toThrow(/version 2 files only/);
  });

  it("counts only detail 0000 movements toward the trailer totals (Annexe I, record 9)", () => {
    const lines = fixture("synthetic-statement.cod").split("\r\n");
    // A detail (detail number 0001) of the debit in line 7, as a bank sends after a globalised total.
    const detail = lines[6].slice(0, 6) + "0001" + lines[6].slice(10);
    lines.splice(7, 0, detail);
    const t = lines.findIndex((l) => l.startsWith("9"));
    lines[t] = lines[t].slice(0, 16) + "000008" + lines[t].slice(22);
    const r = parseCoda(lines.join("\r\n"));
    const s = r.statements[0];
    expect(s.movements).toHaveLength(3);
    expect(s.totals).toEqual({ movements: 3, debit: 75.25, credit: 250.5 });
    expect(s.checks).toEqual({ recordCountMatches: true, debitTotalMatches: true, creditTotalMatches: true, balanceMatches: true });
    expect(r.warnings).toEqual([]);
  });

  it("returns every statement of a file that holds several", () => {
    const one = fixture("synthetic-statement.cod").replace(/\r\n$/, "");
    const r = parseCoda(`${one}\r\n${one}\r\n`);
    expect(r.statements).toHaveLength(2);
    expect(r.statements[1].movements).toHaveLength(2);
    expect(r.statements[1].checks.recordCountMatches).toBe(true);
  });

  it("decodes amounts and dates", () => {
    expect(codaAmount("000000001234567", "1")).toBe(-1234.567);
    expect(codaDate("000000")).toBeNull();
    expect(codaDate("311226")).toBe("2026-12-31");
  });
});
