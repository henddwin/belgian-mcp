import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { FIELD_MAP, READ_TOOL_NAMES, TOOL_NAMES, WRITE_TOOL_NAMES, normalizeBelgianNumber } from "../src/tools.js";
import { FIXTURES, TEST_CONFIG, callJson, connect, makeClient, mockFetch, sentElementOrder, sentValue } from "./helpers.js";

const WSDL_OPS = JSON.parse(readFileSync(join(FIXTURES, "wsdl-operations.json"), "utf8")).operations;
const WSDL_TYPES: Record<string, string[]> = JSON.parse(readFileSync(join(FIXTURES, "wsdl-types.json"), "utf8")).types;

function topLevel(request: (string | Record<string, unknown>)[]): string[] {
  return request.map((e) => (typeof e === "string" ? e : Object.keys(e)[0]));
}

function assertWsdlConform(requests: { operation: string; body: string }[]) {
  for (const r of requests) {
    const op = WSDL_OPS[r.operation];
    expect(op, `operation ${r.operation} missing from WSDL`).toBeDefined();
    const allowed = topLevel(op.request);
    const sent = sentElementOrder(r.body);
    for (const s of sent) expect(allowed, `${r.operation} has no element ${s}`).toContain(s);
    // Sent elements keep WSDL order (xsd:sequence).
    expect(sent).toEqual(allowed.filter((a) => sent.includes(a)));
  }
}

async function setup(opts: { allowWrite?: boolean; overrides?: Record<string, string> } = {}) {
  const fx = mockFetch(opts.overrides);
  const cw = makeClient(fx.impl, { allowWrite: opts.allowWrite ?? false, cacheSeconds: 60 });
  const client = await connect(cw);
  return { fx, cw, client };
}

describe("tool registry", () => {
  it("read-only by default: only read tools, all annotated read-only", async () => {
    const { client } = await setup();
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual([...READ_TOOL_NAMES].sort());
    for (const t of tools) {
      expect(t.annotations?.readOnlyHint, t.name).toBe(true);
      expect(t.annotations?.destructiveHint, t.name).toBe(false);
      expect(t.annotations?.openWorldHint, t.name).toBe(true);
    }
  });

  it("write tools appear only with COMPANYWEB_ALLOW_WRITE=1 and start with Writes:", async () => {
    const { client } = await setup({ allowWrite: true });
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual([...TOOL_NAMES].sort());
    for (const t of tools.filter((t) => (WRITE_TOOL_NAMES as readonly string[]).includes(t.name))) {
      expect(t.description).toMatch(/^Writes:/);
      expect(t.annotations?.readOnlyHint).toBe(false);
    }
  });

  it("every response element the server reads exists in CompanyResponseV2_0", () => {
    for (const element of Object.keys(FIELD_MAP)) expect(WSDL_TYPES.CompanyResponseV2_0, element).toContain(element);
  });
});

describe("Belgian numbers", () => {
  it("normalizes valid enterprise numbers and rejects bad checksums", () => {
    expect(normalizeBelgianNumber("BE0123.456.749")).toBe("0123456749");
    expect(normalizeBelgianNumber("123456749")).toBe("0123456749");
    expect(normalizeBelgianNumber("BE0123.456.748")).toBeNull();
  });

  it("an invalid number is refused before anything is sent", async () => {
    const { client, fx } = await setup();
    const { isError, data } = await callJson(client, "companyweb_get_company", { vat_number: "BE0123.456.748" });
    expect(isError).toBe(true);
    expect(data.error).toMatch(/not a valid Belgian enterprise number/);
    expect(fx.requests).toHaveLength(0);
  });
});

describe("companyweb_search_companies", () => {
  it("returns matches and sends the documented elements", async () => {
    const { client, fx } = await setup();
    const { isError, data } = await callJson(client, "companyweb_search_companies", { search_term: "Voorbeeld", postal_code_or_city: "9000" });
    expect(isError).toBe(false);
    expect(data.total).toBe(2);
    expect(data.companies[0]).toEqual({
      name: "Voorbeeld Bakkerij",
      countryCode: "BE",
      registrationNumber: "0123456749",
      street: "Voorbeeldstraat 1",
      city: "Gent",
      country: "Belgium",
      isActive: true,
    });
    expect(data.companies[1].isActive).toBe(false);
    expect(sentValue(fx.requests[0].body, "PostalCodeOrCityName")).toBe("9000");
    assertWsdlConform(fx.requests);
  });

  it("one result still comes back as a list, and limit truncates", async () => {
    const one = await setup({ overrides: { SearchCompanies: "SearchCompaniesOne" } });
    const r1 = await callJson(one.client, "companyweb_search_companies", { search_term: "Voorbeeld" });
    expect(r1.data.companies).toHaveLength(1);
    const two = await setup();
    const r2 = await callJson(two.client, "companyweb_search_companies", { search_term: "Voorbeeld", limit: 1 });
    expect(r2.data.truncated).toBe(true);
    expect(r2.data.companies).toHaveLength(1);
  });
});

describe("company tools", () => {
  it("companyweb_get_company returns the profile and lists sections outside the package", async () => {
    const { client, fx } = await setup();
    const { isError, data } = await callJson(client, "companyweb_get_company", { vat_number: "BE 0123.456.749" });
    expect(isError).toBe(false);
    expect(data.name).toBe("Voorbeeld Bakkerij");
    expect(data.vatNumber).toBe("0123456749");
    expect(data.legalForm).toEqual({ abbreviation: "BV", code: 610 });
    expect(data.startDate).toBe("2015-03-01");
    expect(data.endDate).toBeNull();
    expect(data.address.city).toBe("Gent");
    expect(data.address.countryCode).toBe("BE");
    expect(data.creditLimit.limit).toBe(25000);
    expect(data.notIncludedInYourPackage).toBeUndefined();
    expect(sentValue(fx.requests[0].body, "VatNumber")).toBe("0123456749");
    expect(sentValue(fx.requests[0].body, "CountryCode")).toBe("BE");
    assertWsdlConform(fx.requests);
  });

  it("financial health marks sections that are not in the contract", async () => {
    const { client } = await setup();
    const { data } = await callJson(client, "companyweb_get_financial_health", { vat_number: "0123456749" });
    expect(data.score).toMatchObject({ asInt: 3, asDecimal: 3.5, info: "Healthy" });
    expect(data.warnings.items).toEqual(["Negative equity in the last annual accounts"]);
    expect(data.bankruptcyOpened).toBeNull();
    expect(data.judicialAgreements).toEqual([]);
    expect(data.notIncludedInYourPackage).toEqual(["paymentExperience", "radar"]);
    expect(data.paymentExperience).toBeUndefined();
  });

  it("several tools about one company share one API call", async () => {
    const { client, fx } = await setup();
    await callJson(client, "companyweb_get_company", { vat_number: "0123456749" });
    await callJson(client, "companyweb_list_directors", { vat_number: "BE0123456749" });
    await callJson(client, "companyweb_get_group_structure", { vat_number: "0123.456.749" });
    expect(fx.requests).toHaveLength(1);
  });

  it("annual accounts come newest first with figures as key/value pairs", async () => {
    const { client } = await setup();
    const { data } = await callJson(client, "companyweb_get_annual_accounts", { vat_number: "0123456749", years: 5 });
    expect(data.yearsAvailable).toBe(2);
    expect(data.annualAccounts.map((a: any) => a.fiscalYear)).toEqual([2024, 2023]);
    expect(data.annualAccounts[1]).toMatchObject({
      fromDate: "2023-01-01",
      toDate: "2023-12-31",
      depositDate: "2024-06-20",
      currency: "EUR",
      figures: { Equity: -12000, GrossMargin: 350000 },
    });
    // A single BalanceData item still parses as a list.
    expect(data.annualAccounts[0].figures).toEqual({ Equity: 8000 });
  });

  it("directors include the person and mandate counts", async () => {
    const { client } = await setup();
    const { data } = await callJson(client, "companyweb_list_directors", { vat_number: "0123456749" });
    expect(data.currentManagement.people).toHaveLength(1);
    expect(data.currentManagement.people[0]).toMatchObject({
      function: "Director",
      startDate: "2015-03-01",
      endDate: null,
      person: { firstName: "Jan", lastName: "Voorbeeld" },
      activeMandates: 2,
    });
    expect(data.externalManagement.people).toEqual([]);
  });

  it("group structure restores leading zeros on KYC enterprise numbers", async () => {
    const { client } = await setup();
    const { data } = await callJson(client, "companyweb_get_group_structure", { vat_number: "0123456749" });
    expect(data.parentCompanies[0]).toMatchObject({ name: "Voorbeeld Holding", sharesPercentage: 100, subsidiaries: [] });
    expect(data.kycLinkedEntities.root.enterpriseNumber).toBe("0123456749");
    expect(data.kycLinkedEntities.linkedCompanies[0]).toMatchObject({ enterpriseNumber: "0987654394", sharesPercentage: 100, sharesDate: "2020-01-01" });
    expect(data.kycLinkedEntities.linkedPersons[0].chain).toEqual(["0123456749", "0987654394"]);
    expect(data.notIncludedInYourPackage).toEqual(["declarationsOfLiability"]);
  });

  it("establishments, activities and joint committees", async () => {
    const { client } = await setup();
    const { data } = await callJson(client, "companyweb_list_establishments", { vat_number: "0123456749" });
    expect(data.establishments[0]).toMatchObject({ establishmentNumber: "2000000001", name: "Winkel Gent", startDate: "2015-03-01" });
    expect(data.establishments[0].activities[0].code).toBe("47241");
    expect(data.jointCommittees).toEqual([{ code: 118, description: "Food industry" }]);
  });

  it("publications newest first with a limit", async () => {
    const { client } = await setup();
    const { data } = await callJson(client, "companyweb_list_publications", { vat_number: "0123456749", limit: 1 });
    expect(data.total).toBe(2);
    expect(data.truncated).toBe(true);
    expect(data.publications[0]).toMatchObject({ publicationDate: "2024-06-10", type: "Address" });
  });

  it("Peppol identifiers", async () => {
    const { client } = await setup();
    const { data } = await callJson(client, "companyweb_get_einvoicing_identifiers", { vat_number: "0123456749" });
    expect(data.peppol[0].participantId).toEqual({ scheme: "iso6523-actorid-upis", value: "0208:0123456749" });
    expect(data.peppol[0].documentTypes[0].deprecated).toBe(false);
    expect(data.leiRecords).toEqual([]);
    expect(data.vatLiable).toBe(true);
  });

  it("report links and available sections", async () => {
    const { client } = await setup();
    const links = await callJson(client, "companyweb_get_report_links", { vat_number: "0123456749" });
    expect(links.data.reportUrl).toBe("https://www.example.com/report");
    expect(links.data.notIncludedInYourPackage).toEqual(["customReportUrl", "customValues"]);
    const sections = await callJson(client, "companyweb_list_available_sections", { vat_number: "0123456749" });
    expect(sections.data.sectionsNotIncludedInYourPackage).toContain("rsinNumber");
    expect(sections.data.sectionsIncluded).toContain("annualAccounts");
  });

  it("looks up by registration number with the other operation", async () => {
    const { client, fx } = await setup({ overrides: { GetCompanyByRegistrationNumber: "GetCompanyByVat" } });
    await callJson(client, "companyweb_get_company", { registration_number: "12345678", country_code: "NL" });
    expect(fx.requests[0].operation).toBe("GetCompanyByRegistrationNumber");
    expect(sentValue(fx.requests[0].body, "CountryCode")).toBe("NL");
    assertWsdlConform(fx.requests);
  });

  it("an upstream status error comes back as a tool error with the status code", async () => {
    const { client } = await setup({ overrides: { GetCompanyByVat: "StatusError" } });
    const { isError, data, text } = await callJson(client, "companyweb_get_company", { vat_number: "0123456749" });
    expect(isError).toBe(true);
    expect(data).toEqual({ error: "Companyweb status 101 in GetCompanyByVat: Invalid login", companywebStatusCode: 101 });
    expect(text).not.toContain(TEST_CONFIG.password);
  });
});

describe("alerts", () => {
  it("companyweb_list_alert_changes fetches a page without confirming anything", async () => {
    const { client, fx } = await setup();
    const { isError, data } = await callJson(client, "companyweb_list_alert_changes", { page_size: 10 });
    expect(isError).toBe(false);
    expect(data.moreAvailable).toBe(true);
    expect(data.remainingChanges).toBe(4);
    expect(data.companies[0]).toMatchObject({ name: "Voorbeeld Bakkerij", followUpReference: "KLANT-001" });
    expect(sentElementOrder(fx.requests[0].body)).not.toContain("ConfirmedCompanies");
    assertWsdlConform(fx.requests);
  });

  it("confirming changes sends ConfirmedCompanies after PageSize", async () => {
    const { client, fx } = await setup({ allowWrite: true });
    const { data } = await callJson(client, "companyweb_confirm_alert_changes", { confirmed: [{ registration_number: "0123456749" }], page_size: 5 });
    expect(data.confirmed).toBe(1);
    expect(data.nextPage.remainingChanges).toBe(4);
    expect(fx.requests[0].body).toContain("<PageSize>5</PageSize><ConfirmedCompanies><ConfirmedCompany><CountryCode>BE</CountryCode><RegistrationNumber>0123456749</RegistrationNumber></ConfirmedCompany></ConfirmedCompanies>");
    assertWsdlConform(fx.requests);
  });

  it("write tools are not callable when writes are off", async () => {
    const { client, fx } = await setup();
    const res: any = await client.callTool({ name: "companyweb_confirm_alert_changes", arguments: { confirmed: [{ registration_number: "0123456749" }] } });
    expect(res.isError).toBe(true);
    expect(fx.requests).toHaveLength(0);
  });
});
