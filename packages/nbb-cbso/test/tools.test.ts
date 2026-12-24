import { describe, expect, it } from "vitest";
import { belgianToday, keyFigures, normalizeReference, pickFiling, rubricsOf } from "../src/tools.js";
import { TEST_EXTRACTS_KEY, TEST_KEY, callJson, connect, fixture, makeCbso, makeZip, mockFetch } from "./helpers.js";

const REFS = "/authentic/legalEntity/0123456749/references";
const DATA = (ref: string) => `/authentic/deposit/${ref}/accountingData application/x.jsonxbrl`;

function routes(extra: Record<string, any> = {}) {
  return mockFetch({
    [REFS]: { body: fixture("references-synthetic.json") },
    [DATA("2025-90000003")]: { body: fixture("accountingData-synthetic.json"), contentType: "application/x.jsonxbrl" },
    "/authentic/deposit/2025-90000003/reference": { body: JSON.stringify(JSON.parse(fixture("references-synthetic.json"))[2]) },
    ...extra,
  });
}

describe("normalisation", () => {
  it("reads both spellings of the exercise dates", () => {
    const doc = normalizeReference(JSON.parse(fixture("references-documented-sample.json"))[0]);
    expect(doc).toMatchObject({ reference: "2021-00000148", periodEnd: "2020-12-31", fiscalYear: 2020, legalFormName: "Public limited company" });
    const syn = normalizeReference(JSON.parse(fixture("references-synthetic.json"))[0]);
    expect(syn.periodStart).toBe("2023-01-01");
  });

  it("takes the correction over the initial filing and skips complementary documents", () => {
    const list = JSON.parse(fixture("references-synthetic.json")).map(normalizeReference);
    expect(pickFiling(list)?.reference).toBe("2025-90000003");
    expect(pickFiling(list, 2023)?.reference).toBe("2024-90000001");
    expect(pickFiling(list, 2019)).toBeNull();
  });

  it("maps headline rubric codes for both periods", () => {
    const kf = keyFigures(rubricsOf(JSON.parse(fixture("accountingData-synthetic.json"))));
    expect(kf.current).toMatchObject({ totalAssets: 850000, equity: 310000, result: 35000, grossMargin: 640000, staffFte: 8.4, turnover: null });
    expect(kf.previous).toMatchObject({ equity: 275000, result: -12000, staffFte: 7.9 });
    expect(kf.codes.staffFte).toBe("9087");
  });

  it("never reads a rubric without a period as the current year (Period is N, NM1 or absent)", () => {
    const kf = keyFigures(rubricsOf({ Rubrics: [{ Code: "9904", Value: "999" }, { Code: "9904", Value: "35", Period: "N" }, { Code: "10/15", Value: "5" }] }));
    expect(kf.current.result).toBe(35);
    expect(kf.current.equity).toBeNull();
  });

  it("does not pick a stand-alone social balance or an other-documents model as the annual accounts", () => {
    const base = JSON.parse(fixture("references-synthetic.json"))[1];
    const list = [
      { ...base, ReferenceNumber: "2025-90000010", ModelType: "m01-f", DepositDate: "2025-07-01" },
      { ...base, ReferenceNumber: "2025-90000011", ModelType: "m91-f-p", DepositDate: "2025-08-01" },
      { ...base, ReferenceNumber: "2025-90000012", ModelType: "m01-o-p", DepositType: "Initial", DepositDate: "2025-09-01" },
    ].map(normalizeReference);
    expect(pickFiling(list)?.reference).toBe("2025-90000010");
  });
});

describe("tools", () => {
  it("lists filings newest first with the latest accounts", async () => {
    const client = await connect(makeCbso(routes().impl));
    const { isError, data } = await callJson(client, "nbb_cbso_list_filings", { enterprise_number: "BE0123.456.749" });
    expect(isError).toBe(false);
    expect(data.total).toBe(4);
    expect(data.latestAccounts).toEqual({ reference: "2025-90000003", fiscalYear: 2024, periodEnd: "2024-12-31" });
    expect(data.filings.map((f: any) => f.reference)).toEqual(["2025-90000004", "2025-90000003", "2025-90000002", "2024-90000001"]);
  });

  it("gives key figures by enterprise number", async () => {
    const { impl, requests } = routes();
    const client = await connect(makeCbso(impl));
    const { data } = await callJson(client, "nbb_cbso_get_key_figures", { enterprise_number: "0123456749" });
    expect(data.reference).toBe("2025-90000003");
    expect(data.fiscalYear).toBe(2024);
    expect(data.current.equity).toBe(310000);
    expect(data.previous.result).toBe(-12000);
    expect(data.rubricCodes.equity).toBe("10/15");
    expect(requests.map((r) => r.url.pathname)).toEqual([REFS, "/authentic/deposit/2025-90000003/accountingData"]);
  });

  it("gives key figures by reference (one extra call for the reference data)", async () => {
    const client = await connect(makeCbso(routes().impl));
    const { data } = await callJson(client, "nbb_cbso_get_key_figures", { reference: "2025-90000003" });
    expect(data.periodEnd).toBe("2024-12-31");
    expect(data.depositType).toBe("Correction");
  });

  it("reports the NBB's error per year in the history", async () => {
    const { impl } = routes({
      [DATA("2024-90000001")]: { status: 404, body: JSON.stringify({ title: "Not Found", status: 404 }), contentType: "application/problem+json" },
    });
    const client = await connect(makeCbso(impl));
    const { data } = await callJson(client, "nbb_cbso_get_figure_history", { enterprise_number: "0123456749", years: 5 });
    expect(data.years).toHaveLength(2);
    expect(data.years[0]).toMatchObject({ fiscalYear: 2024, reference: "2025-90000003" });
    expect(data.years[0].figures.result).toBe(35000);
    expect(data.years[1].fiscalYear).toBe(2023);
    expect(data.years[1].error).toMatch(/HTTP 404: Not Found/);
  });

  it("filters raw rubrics", async () => {
    const client = await connect(makeCbso(routes().impl));
    const { data } = await callJson(client, "nbb_cbso_get_rubrics", { reference: "2025-90000003", codes: ["60/61", "70"], period: "N" });
    expect(data.matched).toBe(1);
    expect(data.rubrics[0]).toMatchObject({ code: "60/61", number: 150000 });
    expect(data.missingCodes).toEqual(["70"]);
  });

  it("returns profile, administrators, shareholders and participations", async () => {
    const client = await connect(makeCbso(routes().impl));
    const profile = (await callJson(client, "nbb_cbso_get_company_profile", { reference: "2025-90000003" })).data;
    expect(profile.legalFormName).toBe("Limited liability company");
    expect(profile.jointCommittees[0].code).toBe("jcc:m118");
    expect(profile.counts).toEqual({ rubrics: 15, administrators: 2, shareholders: 2, participatingInterests: 1 });

    const adm = (await callJson(client, "nbb_cbso_list_administrators", { reference: "2025-90000003" })).data.administrators;
    expect(adm[0]).toMatchObject({ kind: "natural person", name: "Jan Voorbeeld" });
    expect(adm[0].mandates[0].functionName).toMatch(/Gedelegeerd bestuurder/);
    expect(adm[1].representatives[0].name).toBe("An Voorbeeld");

    const sh = (await callJson(client, "nbb_cbso_list_shareholders", { reference: "2025-90000003" })).data.shareholders;
    expect(sh.map((s: any) => s.rightsHeld[0].percentage)).toEqual(["90", "10"]);

    const pi = (await callJson(client, "nbb_cbso_list_participations", { reference: "2025-90000003" })).data.participatingInterests;
    expect(pi[0]).toMatchObject({ name: "Voorbeeld Winkel BV", equity: 45000, netResult: -3000 });
  });

  it("embeds the PDF as a resource", async () => {
    const { impl } = routes({ "/authentic/deposit/2025-90000003/accountingData application/pdf": { body: Buffer.from("%PDF-1.7 synthetic"), contentType: "application/pdf" } });
    const client = await connect(makeCbso(impl));
    const { raw, data } = await callJson(client, "nbb_cbso_get_filing_pdf", { reference: "2025-90000003" });
    expect(data.bytes).toBe(18);
    expect(raw.content[1].resource.mimeType).toBe("application/pdf");
    expect(Buffer.from(raw.content[1].resource.blob, "base64").toString()).toBe("%PDF-1.7 synthetic");
  });

  it("filters the daily list and refuses today", async () => {
    const zip = makeZip([{ name: "refs.json", data: fixture("references-synthetic.json") }, { name: "more.json", data: fixture("references-documented-sample.json") }]);
    const client = await connect(makeCbso(mockFetch({ "/extracts/batch/2026-12-01/references": { body: zip, contentType: "application/x.zip+json" } }).impl));
    const { data } = await callJson(client, "nbb_cbso_list_daily_filings", { date: "2026-12-01", postal_code_prefix: "90", legal_form: "610" });
    expect(data.totalPublished).toBe(5);
    expect(data.matched).toBe(3);
    const today = await callJson(client, "nbb_cbso_list_daily_filings", { date: belgianToday() });
    expect(today.isError).toBe(true);
    expect(today.data.error).toMatch(/before today/);
  });

  it("refuses a daily extract whose JSON is not a list of references", async () => {
    const zip = makeZip([{ name: "refs.json", data: JSON.stringify([{ something: "else" }]) }]);
    const client = await connect(makeCbso(mockFetch({ "/extracts/batch/2026-12-01/references": { body: zip, contentType: "application/x.zip+json" } }).impl));
    const { isError, data } = await callJson(client, "nbb_cbso_list_daily_filings", { date: "2026-12-01" });
    expect(isError).toBe(true);
    expect(data.error).toMatch(/without a ReferenceNumber/);
  });

  it("surfaces upstream errors with their HTTP status", async () => {
    const { impl } = mockFetch({ [REFS]: { status: 401, body: JSON.stringify({ statusCode: 401, message: "Access denied due to invalid subscription key." }) } });
    const client = await connect(makeCbso(impl));
    const { isError, data } = await callJson(client, "nbb_cbso_list_filings", { enterprise_number: "0123456749" });
    expect(isError).toBe(true);
    expect(data.httpStatus).toBe(401);
    expect(data.error).toMatch(/invalid subscription key/);
    expect(JSON.stringify(data)).not.toContain(TEST_KEY);
  });

  it("explains codes and checks numbers offline", async () => {
    const { impl, requests } = mockFetch({});
    const client = await connect(makeCbso(impl));
    expect((await callJson(client, "nbb_cbso_explain_code", { kind: "legal_form", code: "lgf:m014" })).data.labels.nl).toBe("Naamloze vennootschap");
    expect((await callJson(client, "nbb_cbso_explain_code", { kind: "rubric", code: "9904" })).data.entries[0].key).toBe("result");
    expect((await callJson(client, "nbb_cbso_explain_code", { kind: "model", code: "m99" })).isError).toBe(true);
    const chk = (await callJson(client, "nbb_cbso_check_enterprise_number", { number: "BE 0203.201.340" })).data;
    expect(chk).toMatchObject({ valid: true, formatted: "0203.201.340", vatNumber: "BE0203201340" });
    expect(requests).toHaveLength(0);
  });

  it("marks every tool read-only and never leaks the keys in tool descriptions", async () => {
    const client = await connect(makeCbso(mockFetch({}).impl));
    const { tools } = await client.listTools();
    for (const t of tools) {
      expect(t.annotations?.readOnlyHint).toBe(true);
      expect(t.annotations?.destructiveHint).toBe(false);
      expect(t.description).not.toMatch(/^Writes:/);
      expect(JSON.stringify(t)).not.toContain(TEST_EXTRACTS_KEY);
    }
  });
});
