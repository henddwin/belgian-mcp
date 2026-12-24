import { describe, expect, it } from "vitest";
import { buildQuery, cleanWords, normalizeCpv, normalizePublicationNumber, normalizeRegion, tedDate } from "../src/query.js";

describe("query builder", () => {
  it("filters to Belgian buyers and sorts newest first by default", () => {
    expect(buildQuery({})).toBe("buyer-country=BEL SORT BY publication-date DESC");
    expect(() => buildQuery({ belgianBuyersOnly: false })).toThrow(/at least one filter/);
  });

  it("combines every filter with AND in TED expert syntax", () => {
    const q = buildQuery(
      {
        keyword: "schoonmaak gebouwen",
        cpv: ["90911000-6", "7222"],
        regions: ["be2", "BE352"],
        buyerName: "Stad Gent",
        formTypes: ["competition"],
        noticeTypes: ["cn-standard", "cn-social"],
        publishedFrom: "2026-12-01",
        publishedTo: "2026-12-24",
        deadlineFrom: "2026-12-24",
        deadlineTo: "2027-01-31",
      },
      "deadline",
    );
    expect(q).toBe(
      "buyer-country=BEL AND FT~(schoonmaak gebouwen) AND classification-cpv IN (90911000 7222*) AND " +
        "place-of-performance IN (BE2 BE352) AND (buyer-name=(Stad) AND buyer-name=(Gent)) AND form-type=competition AND " +
        "notice-type IN (cn-standard cn-social) AND publication-date>=20261201 AND publication-date<=20261224 AND " +
        "deadline-receipt-tender-date-lot>=20261224 AND deadline-receipt-tender-date-lot<=20270131 SORT BY deadline-receipt-tender-date-lot",
    );
  });

  it("uses IN for several form types and an exact phrase on request", () => {
    expect(buildQuery({ formTypes: ["competition", "result"] }, "oldest")).toBe(
      "buyer-country=BEL AND form-type IN (competition result) SORT BY publication-date",
    );
    expect(buildQuery({ keyword: "entretien des ascenseurs", exactPhrase: true })).toContain('FT="entretien des ascenseurs"');
  });

  it("strips query syntax out of user text", () => {
    expect(cleanWords('foo") OR (buyer-country=FRA')).toEqual(["foo", "buyer", "country", "FRA"]);
    expect(cleanWords("élagage arbres* *x")).toEqual(["élagage", "arbres*", "x"]);
    const q = buildQuery({ keyword: 'a") OR NOT ("b' });
    expect(q).toBe("buyer-country=BEL AND FT~(a b) SORT BY publication-date DESC");
    expect(q).not.toContain('"');
    expect(() => buildQuery({ keyword: "()" })).toThrow(/no searchable words/);
    expect(() => buildQuery({ keyword: "and OR not" })).toThrow(/no searchable words/);
  });

  it("validates CPV, NUTS, dates and publication numbers", () => {
    expect(normalizeCpv("45000000")).toBe("45000000");
    expect(normalizeCpv("45000000-7")).toBe("45000000");
    expect(normalizeCpv("45")).toBe("45*");
    expect(() => normalizeCpv("4")).toThrow(/CPV/);
    expect(() => normalizeCpv("45*) OR (x")).toThrow(/CPV/);
    expect(normalizeRegion("be23")).toBe("BE23");
    expect(() => normalizeRegion("NL32")).toThrow(/Belgian NUTS/);
    expect(tedDate("2026-12-24")).toBe("20261224");
    expect(() => tedDate("24/12/2026")).toThrow(/YYYY-MM-DD/);
    expect(normalizePublicationNumber(" 831830-2026 ")).toBe("831830-2026");
    expect(normalizePublicationNumber("00012-2026")).toBe("12-2026");
    expect(() => normalizePublicationNumber("2026/S 001-000123")).toThrow(/831830-2026/);
  });
});
