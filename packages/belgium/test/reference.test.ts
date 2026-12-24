import { describe, expect, it } from "vitest";
import {
  checkBelgianIban,
  checkKboNumber,
  checkNationalNumber,
  checkOgm,
  checkVatNumber,
  easterSunday,
  generateOgm,
  ibanChecksumOk,
  placesByPostcode,
  publicHolidays,
  searchPlaces,
} from "../src/client.js";

describe("KBO/BCE numbers", () => {
  it("accepts the checksum example in any notation", () => {
    for (const v of ["0123.456.749", "0123456749", "BE 0123 456 749", "123456749"]) {
      const r = checkKboNumber(v);
      expect(r.valid).toBe(true);
      expect(r.kind).toBe("enterprise");
      expect(r.formatted).toBe("0123.456.749");
      expect(r.vatNumber).toBe("BE0123456749");
    }
  });
  it("rejects a wrong check digit and says what was expected", () => {
    const r = checkKboNumber("0123.456.748");
    expect(r.valid).toBe(false);
    expect(r.reason).toMatch(/expected 49/);
  });
  it("recognises an establishment unit number and uses its notation", () => {
    const r = checkKboNumber("2123456791"); // 97 - (21234567 mod 97) = 91
    expect(r).toMatchObject({ valid: true, kind: "establishment_unit", formatted: "2.123.456.791", vatNumber: null });
  });
  it("rejects a leading 9 and wrong lengths", () => {
    expect(checkKboNumber("9123456789").valid).toBe(false);
    expect(checkKboNumber("12345").valid).toBe(false);
  });
});

describe("VAT numbers", () => {
  it("normalises a valid Belgian VAT number", () => {
    expect(checkVatNumber("be 0123.456.749")).toMatchObject({ valid: true, vatNumber: "BE0123456749", formatted: "BE 0123.456.749" });
  });
  it("rejects other countries and establishment numbers", () => {
    expect(checkVatNumber("NL0123456749").reason).toMatch(/not BE/);
    expect(checkVatNumber("BE2123456791").reason).toMatch(/establishment unit/);
  });
});

describe("OGM/VCS", () => {
  it("validates the Febelfin example", () => {
    expect(checkOgm("+++010/8068/17183+++")).toMatchObject({ valid: true, digits: "010806817183", formatted: "+++010/8068/17183+++" });
    expect(checkOgm("010806817183").valid).toBe(true);
  });
  it("generates the Febelfin example from its first ten digits", () => {
    expect(generateOgm("0108068171").formatted).toBe("+++010/8068/17183+++");
  });
  it("uses 97 when the remainder is 0", () => {
    expect(generateOgm("97").digits).toBe("000000009797");
    expect(checkOgm("000000009700").valid).toBe(false);
  });
  it("rejects letters and long bases", () => {
    expect(generateOgm("INV-12").valid).toBe(false);
    expect(generateOgm("12345678901").valid).toBe(false);
  });
});

describe("IBAN", () => {
  it("validates and derives the bank from the NBB list", () => {
    const r = checkBelgianIban("BE71 0961 2345 6769");
    expect(r).toMatchObject({ valid: true, bankCode: "096", ibanCheckOk: true, nationalCheckOk: true, formatted: "BE71 0961 2345 6769" });
    expect(r.bank).toMatchObject({ bic: "GKCCBEBB", nameNl: "BELFIUS BANK" });
  });
  it("reports a wrong IBAN check", () => {
    const r = checkBelgianIban("BE72096123456769");
    expect(r.valid).toBe(false);
    expect(r.ibanCheckOk).toBe(false);
  });
  it("refuses non-Belgian and short input", () => {
    expect(checkBelgianIban("NL91ABNA0417164300").reason).toMatch(/Belgian/);
    expect(checkBelgianIban("BE7109612345").valid).toBe(false);
    expect(ibanChecksumOk("BE68539007547034")).toBe(true);
  });
});

describe("national register number", () => {
  it("reads the IT000 example: man born 22 January 1942", () => {
    expect(checkNationalNumber("42.01.22-051.81")).toEqual({
      valid: true, type: "national_register", birthDate: "1942-01-22", birthYear: 1942, century: "1900s_or_1800s", sex: "male", reason: null,
      note: expect.stringContaining("cannot be derived"),
    });
  });
  it("accepts the IT000 example with an unknown birth month and day (40 00 00 953-81)", () => {
    expect(checkNationalNumber("40000095381")).toMatchObject({ valid: true, birthDate: null, birthYear: 1940, sex: "male" });
  });
  it("rejects a bis number with day part 00 (CBSS: bis day is 01-31)", () => {
    const first9 = "854700033";
    const check = String(97 - Number(BigInt(first9) % 97n)).padStart(2, "0");
    expect(checkNationalNumber(first9 + check)).toMatchObject({ valid: false, reason: expect.stringMatching(/bis number/) });
  });
  it("uses the 2 prefix for births from 2000", () => {
    const r = checkNationalNumber("00010100105"); // 97 - (2000101001 mod 97) = 05
    expect(r).toMatchObject({ valid: true, birthDate: "2000-01-01", century: "2000s", sex: "male" });
  });
  it("recognises bis numbers by the month offset", () => {
    // 85 + 47 (July + 40) + 30, sequence 033: check computed for a made-up number
    const first9 = "854730033";
    const check = String(97 - Number(BigInt(first9) % 97n)).padStart(2, "0");
    expect(checkNationalNumber(first9 + check)).toMatchObject({ valid: true, type: "bis_sex_known", birthDate: "1985-07-30", sex: "male" });
  });
  it("gives no sex for a bis number made without a known sex (month + 20), with the 2 prefix after 1999", () => {
    // 05 + 23 (March + 20) + 15, sequence 400: made-up number, check computed with the 2 prefix (CBSS registries concepts).
    const first9 = "052315400";
    const check = String(97 - Number(BigInt("2" + first9) % 97n)).padStart(2, "0");
    expect(checkNationalNumber(first9 + check)).toMatchObject({
      valid: true, type: "bis_sex_unknown", birthDate: "2005-03-15", century: "2000s", sex: null,
    });
  });
  it("rejects month parts 20 and 40 (a bis number with an unknown month uses 21 or 41)", () => {
    const first9 = "854001033";
    const check = String(97 - Number(BigInt(first9) % 97n)).padStart(2, "0");
    expect(checkNationalNumber(first9 + check).valid).toBe(false);
  });
  it("never echoes the number, also not on failure", () => {
    const n = "42012205182";
    const r = checkNationalNumber(n);
    expect(r.valid).toBe(false);
    expect(JSON.stringify(r)).not.toContain(n);
    expect(JSON.stringify(checkNationalNumber("42012205181"))).not.toContain("42012205181");
  });
});

describe("public holidays", () => {
  it("computes Easter", () => {
    expect(easterSunday(2024)).toBe("2024-03-31");
    expect(easterSunday(2025)).toBe("2025-04-20");
    expect(easterSunday(2026)).toBe("2026-04-05");
    expect(easterSunday(2027)).toBe("2027-03-28");
  });
  it("lists the ten legal holidays of 2027", () => {
    const h = publicHolidays(2027);
    expect(h).toHaveLength(10);
    expect(h.map((x) => x.date)).toEqual([
      "2027-01-01", "2027-03-29", "2027-05-01", "2027-05-06", "2027-05-17",
      "2027-07-21", "2027-08-15", "2027-11-01", "2027-11-11", "2027-12-25",
    ]);
    expect(h.find((x) => x.date === "2027-08-15")).toMatchObject({ weekday: "Sunday", fallsOnSunday: true });
  });
});

describe("postcodes", () => {
  it("maps Gent to East Flanders in the Flemish Region", () => {
    expect(placesByPostcode("9000")[0]).toMatchObject({ place: "Gent", province: "East Flanders", region: "Flemish Region" });
  });
  it("follows the bpost list where a municipality moved province (2070 Zwijndrecht)", () => {
    const p = placesByPostcode("2070");
    expect(p.map((x) => x.place).sort()).toEqual(["Burcht", "Zwijndrecht"]);
    for (const x of p) expect(x).toMatchObject({ province: "East Flanders", region: "Flemish Region" });
  });
  it("puts Brussels in the Brussels-Capital Region without a province", () => {
    expect(placesByPostcode("1000")[0]).toMatchObject({ province: null, region: "Brussels-Capital Region" });
  });
  it("maps Eupen to Liège in the Walloon Region", () => {
    expect(placesByPostcode("4700")[0]).toMatchObject({ province: "Liège", region: "Walloon Region" });
  });
  it("finds postcodes by name ignoring accents and case", () => {
    expect(searchPlaces("gent").some((x) => x.postcode === "9000")).toBe(true);
    expect(placesByPostcode("0000")).toEqual([]);
  });
});
