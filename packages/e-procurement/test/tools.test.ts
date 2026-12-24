import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DETAIL_FIELDS, SUMMARY_FIELDS, pick } from "../src/tools.js";
import { callJson, connect, makeTed, mockFetch } from "./helpers.js";

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-24T09:00:00Z"));
});
afterEach(() => vi.useRealTimers());

describe("e_procurement_list_open_tenders", () => {
  it("asks for Belgian competition notices with a deadline from today, soonest first", async () => {
    const fx = mockFetch();
    const client = await connect(makeTed(fx.impl));
    const { isError, data } = await callJson(client, "e_procurement_list_open_tenders", {
      cpv: ["909"],
      regions: ["BE2"],
      closingWithinDays: 30,
    });
    expect(isError).toBe(false);
    const sent = fx.requests[0];
    expect(sent.url).toBe("https://api.ted.europa.eu/v3/notices/search");
    expect(sent.method).toBe("POST");
    expect(sent.headers["Content-Type"]).toBe("application/json");
    expect(sent.headers).not.toHaveProperty("Authorization");
    expect(sent.body).toMatchObject({ page: 1, limit: 20, scope: "ALL", paginationMode: "PAGE_NUMBER", fields: SUMMARY_FIELDS });
    expect(sent.body.query).toBe(
      "buyer-country=BEL AND classification-cpv IN (909*) AND place-of-performance IN (BE2) AND form-type=competition AND " +
        "deadline-receipt-tender-date-lot>=20261224 AND deadline-receipt-tender-date-lot<=20270123 SORT BY deadline-receipt-tender-date-lot",
    );
    expect(data.total).toBe(42);
    expect(data.hasMore).toBe(true);
    const [first, second] = data.notices;
    expect(first).toMatchObject({
      publicationNumber: "100001-2026",
      title: "België – Schoonmaakdiensten – Schoonmaak van het gemeentehuis en de bibliotheek",
      originalTitle: "Schoonmaak van het gemeentehuis en de bibliotheek",
      noticeType: "cn-standard",
      formType: "competition",
      contractNature: ["services"],
      publicationDate: "2026-12-20",
      tenderDeadline: "2027-01-15",
      buyer: "Gemeente Voorbeeld",
      buyerCity: "Voorbeeld",
      cpv: ["90911200", "90919200"],
      mainCpv: "90911200",
      regions: ["BE234"],
      countries: ["BEL"],
      estimatedValue: 250000,
      estimatedValueCurrency: "EUR",
      winners: [],
      tedUrl: "https://ted.europa.eu/nl/notice/-/detail/100001-2026",
    });
    expect(first.documentsUrl).toMatch(/^https:\/\/www\.publicprocurement\.be\//);
    expect(second.buyer).toBe("Commune Exemple");
    expect(second.title).toContain("België");
    expect(second.tedUrl).toBe("https://ted.europa.eu/en/notice/-/detail/100002-2026");
  });
});

describe("e_procurement_list_recent_notices", () => {
  it("looks back N days including today", async () => {
    const fx = mockFetch();
    const client = await connect(makeTed(fx.impl));
    await callJson(client, "e_procurement_list_recent_notices", { days: 7, formTypes: ["competition", "result"], limit: 5 });
    expect(fx.requests[0].body.query).toBe(
      "buyer-country=BEL AND form-type IN (competition result) AND publication-date>=20261218 AND publication-date<=20261224 SORT BY publication-date DESC",
    );
    expect(fx.requests[0].body.limit).toBe(5);
  });
});

describe("e_procurement_list_awards", () => {
  it("returns winners and awarded value from result notices", async () => {
    const fx = mockFetch(() => [200, "search-result"]);
    const client = await connect(makeTed(fx.impl));
    const { data } = await callJson(client, "e_procurement_list_awards", { winnerName: "Voorbeeld Liften", publishedFrom: "2026-01-01" });
    expect(fx.requests[0].body.query).toBe(
      "buyer-country=BEL AND (winner-name=(Voorbeeld) AND winner-name=(Liften)) AND form-type=result AND publication-date>=20260101 SORT BY publication-date DESC",
    );
    expect(data.notices[0]).toMatchObject({
      publicationNumber: "100003-2026",
      winners: ["Voorbeeld Liften NV", "Demo Techniek BV"],
      awardedTotalValue: 480000,
      awardedTotalValueCurrency: "EUR",
      tenderDeadline: null,
    });
    expect(data.hasMore).toBe(false);
  });
});

describe("e_procurement_search_notices", () => {
  it("can include foreign buyers and use the active scope", async () => {
    const fx = mockFetch(() => [200, "empty"]);
    const client = await connect(makeTed(fx.impl));
    const { data } = await callJson(client, "e_procurement_search_notices", {
      keyword: "software",
      regions: ["BE1"],
      includeForeignBuyers: true,
      activeOnly: true,
      page: 2,
      limit: 10,
    });
    expect(fx.requests[0].body).toMatchObject({
      query: "FT~(software) AND place-of-performance IN (BE1) SORT BY publication-date DESC",
      scope: "ACTIVE",
      page: 2,
      limit: 10,
    });
    expect(data).toMatchObject({ total: 0, returned: 0, hasMore: false, notices: [] });
  });

  it("rejects a bad CPV code before calling TED", async () => {
    const fx = mockFetch();
    const client = await connect(makeTed(fx.impl));
    const { isError, data } = await callJson(client, "e_procurement_search_notices", { cpv: ["abc"] });
    expect(isError).toBe(true);
    expect(data.error).toMatch(/CPV code "abc"/);
    expect(fx.requests).toHaveLength(0);
  });
});

describe("e_procurement_get_notice", () => {
  it("returns lots, values, contacts and links", async () => {
    const fx = mockFetch(() => [200, "notice-detail"]);
    const client = await connect(makeTed(fx.impl));
    const { isError, data } = await callJson(client, "e_procurement_get_notice", { publicationNumber: "100001-2026", language: "eng" });
    expect(isError).toBe(false);
    expect(fx.requests[0].body).toMatchObject({ query: "publication-number=100001-2026", fields: DETAIL_FIELDS, limit: 1 });
    expect(data).toMatchObject({
      publicationNumber: "100001-2026",
      title: "Belgium – Cleaning services – Schoonmaak van het gemeentehuis en de bibliotheek",
      originalTitle: "Schoonmaak van het gemeentehuis en de bibliotheek",
      procedureDescription: "Raamovereenkomst voor de periodieke schoonmaak van twee gemeentelijke gebouwen.",
      lotTitles: ["Perceel 1: gemeentehuis", "Perceel 2: bibliotheek"],
      lotEstimatedValues: [150000, 100000],
      lotEstimatedValueCurrency: "EUR",
      winningTenderValues: [140000.5, 95000],
      winningTenderValueCurrency: "EUR",
      allTenderDeadlines: ["2027-01-15+01:00", "2027-01-20+01:00"],
      tenderDeadline: "2027-01-15",
      buyerCountry: "BEL",
      buyerEmails: ["aankoop@voorbeeld.example"],
      dispatchDate: "2026-12-18",
      noticeVersion: 1,
      tedUrl: "https://ted.europa.eu/en/notice/-/detail/100001-2026",
      pdfUrl: "https://ted.europa.eu/en/notice/100001-2026/pdf",
      xmlUrl: "https://ted.europa.eu/en/notice/100001-2026/xml",
    });
  });

  it("says so when the notice does not exist", async () => {
    const client = await connect(makeTed(mockFetch(() => [200, "empty"]).impl));
    const { isError, data } = await callJson(client, "e_procurement_get_notice", { publicationNumber: "999999-2026" });
    expect(isError).toBe(true);
    expect(data.error).toBe("No TED notice with publication number 999999-2026.");
  });

  it("validates the publication number format", async () => {
    const fx = mockFetch();
    const client = await connect(makeTed(fx.impl));
    const { isError } = await callJson(client, "e_procurement_get_notice", { publicationNumber: "x OR 1" });
    expect(isError).toBe(true);
    expect(fx.requests).toHaveLength(0);
  });
});

describe("e_procurement_run_expert_query", () => {
  it("passes the query through and returns raw fields without the big links map", async () => {
    const fx = mockFetch(() => [200, "search-result"]);
    const client = await connect(makeTed(fx.impl));
    const { data } = await callJson(client, "e_procurement_run_expert_query", {
      query: "buyer-country=BEL AND notice-type=can-standard",
      fields: ["publication-number", "total-value", "links"],
      scope: "LATEST",
      limit: 5,
    });
    expect(fx.requests[0].body).toMatchObject({
      query: "buyer-country=BEL AND notice-type=can-standard",
      fields: ["publication-number", "total-value", "links"],
      scope: "LATEST",
      limit: 5,
    });
    expect(fx.requests[0].body).not.toHaveProperty("checkQuerySyntax");
    expect(data.notices[0]["publication-number"]).toBe("100003-2026");
    expect(data.notices[0]).not.toHaveProperty("links");
    expect(data.notices[0].tedUrl).toBe("https://ted.europa.eu/nl/notice/-/detail/100003-2026");
  });

  it("checks syntax only and surfaces TED's syntax error with status and type", async () => {
    const fx = mockFetch((_b, n) => (n === 1 ? [200, "empty"] : [400, "error-syntax"]));
    const client = await connect(makeTed(fx.impl));
    const good = await callJson(client, "e_procurement_run_expert_query", { query: "buyer-country=BEL", checkOnly: true });
    expect(good.data).toEqual({ query: "buyer-country=BEL", syntaxOk: true });
    expect(fx.requests[0].body.checkQuerySyntax).toBe(true);
    const bad = await callJson(client, "e_procurement_run_expert_query", { query: "buyer-country=BEL AND (", checkOnly: true });
    expect(bad.isError).toBe(true);
    expect(bad.data.error).toMatch(/^TED Search API returned HTTP 400 QUERY_SYNTAX_ERROR: Syntax error in expert query at line 1, col 28/);
  });
});

describe("pick", () => {
  it("prefers the requested language, then nld, fra, eng, deu, then anything", () => {
    expect(pick({ fra: "a", nld: "b" }, "fra")).toEqual(["a"]);
    expect(pick({ fra: "a", nld: "b" }, "deu")).toEqual(["b"]);
    expect(pick({ ita: ["x", "x"] }, "nld")).toEqual(["x"]);
    expect(pick(undefined, "nld")).toEqual([]);
  });
});
