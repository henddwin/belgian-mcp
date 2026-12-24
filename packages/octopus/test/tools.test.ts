import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readdirSync } from "node:fs";
import { FIXTURES, SPEC, callJson, connect, fixture, makeOctopus, mockFetch } from "./helpers.js";

// Fixed "today" so aging and the default bookyear are stable.
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-15T10:00:00Z"));
});
afterEach(() => {
  vi.useRealTimers();
});

async function setup(overrides: Parameters<typeof mockFetch>[0] = {}, extra: Parameters<typeof makeOctopus>[1] = {}) {
  const fx = mockFetch(overrides);
  const client = await connect(makeOctopus(fx.impl, extra));
  return { fx, client };
}
const dataCalls = (fx: ReturnType<typeof mockFetch>) => fx.requests.filter((r) => !["authenticateUser", "connectDossier"].includes(r.operationId));

describe("fixtures follow the documented schemas", () => {
  const SCHEMA_OF: Record<string, string> = {
    getDossiers: "DossierServiceData",
    getBookyears: "BookyearServiceData",
    getJournals: "JournalServiceData",
    getAccounts: "AccountServiceData",
    getVatCodes: "VatCodeServiceData",
    getCostCentres: "CostCentreServiceData",
    getRelations: "RelationServiceData",
    "getRelations-search": "RelationServiceData",
    insertUpdateRelation: "RelationServiceData",
    getReportOpenClient: "OpenData",
    getReportOpenSupplier: "OpenData",
    getReportHistoryClient: "HistoryData",
    getReportHistorySupplier: "HistoryData",
    getReportHistoryAccount: "HistoryData",
    getBuySellBooking: "BuySellBookingServiceData",
    getUnbalancedInvoices: "BankDocumentServiceData",
    getFinancialJournalBalance: "JournalBalance",
  };
  it("uses only documented property names and has every required one", () => {
    expect(readdirSync(FIXTURES).length).toBeGreaterThan(20);
    for (const [name, schema] of Object.entries(SCHEMA_OF)) {
      const data = fixture(name);
      const spec = SPEC._schemas[schema];
      for (const row of Array.isArray(data) ? data : [data]) {
        for (const k of Object.keys(row)) expect(spec.properties, `${name}.${k}`).toContain(k);
        for (const k of spec.required) expect(Object.keys(row), `${name} requires ${k}`).toContain(k);
      }
    }
    for (const row of fixture("getReportModifiedBooking").modifiedBookings) {
      for (const k of Object.keys(row)) expect(SPEC._schemas.BookingReportData.properties).toContain(k);
    }
    for (const r of fixture("getRappelInformation")) {
      for (const i of r.invoiceList) for (const k of Object.keys(i)) expect(SPEC._schemas.RappelInvoiceServiceData.properties).toContain(k);
    }
  });
});

describe("master data", () => {
  it("lists dossiers without a dossier token", async () => {
    const { fx, client } = await setup();
    const { data } = await callJson(client, "octopus_list_dossiers");
    expect(fx.ops()).toEqual(["authenticateUser", "getDossiers"]);
    expect(fx.requests[1].headers.Token).toBe("synthetic-auth-token");
    expect(data.count).toBe(2);
    expect(data.defaultDossierId).toBe(101);
    expect(data.dossiers[0]).toMatchObject({ dossierId: 101, name: "Voorbeeld Bakkerij BV", vatNumber: "BE0123.456.749", city: "Gent", languageCode: "NL" });
  });

  it("lists bookyears with periods", async () => {
    const { client } = await setup();
    const { data } = await callJson(client, "octopus_list_bookyears");
    expect(data.bookyears).toHaveLength(2);
    expect(data.bookyears[1]).toMatchObject({ bookyearId: 2026, startDate: "2026-01-01", endDate: "2026-12-31", closed: false });
    expect(data.bookyears[1].periods[1]).toEqual({ period: 2, startDate: "2026-02-01", endDate: "2026-02-28" });
  });

  it("lists journals with their type", async () => {
    const { fx, client } = await setup();
    const { data } = await callJson(client, "octopus_list_journals", { bookyearId: 2026 });
    expect(dataCalls(fx)[0].url.pathname).toMatch(/\/dossiers\/101\/bookyears\/2026\/journals$/);
    expect(data.journals.map((j: any) => [j.journalKey, j.type])).toEqual([
      ["A1", "purchases"],
      ["V1", "sales"],
      ["F1", "financial"],
      ["D1", "miscellaneous"],
    ]);
    expect(data.journals[1].lastBookedDocumentNr).toBe(348);
  });

  it("filters the chart of accounts locally from one cached call", async () => {
    const { fx, client } = await setup({}, { referenceCacheSeconds: 3600 });
    const a = await callJson(client, "octopus_list_accounts", { bookyearId: 2026, prefix: "6" });
    expect(a.data.items.map((x: any) => x.account)).toEqual([604000, 613200]);
    expect(a.data.items[1]).toMatchObject({ name: "Erelonen boekhouder", purchaseVatCode: "21" });
    const b = await callJson(client, "octopus_list_accounts", { bookyearId: 2026, contains: "banque" });
    expect(b.data.items.map((x: any) => x.account)).toEqual([550000]);
    expect(dataCalls(fx)).toHaveLength(1);
    expect(dataCalls(fx)[0].url.searchParams.get("bookyearId")).toBe("2026");
  });

  it("returns account amounts per period and filters them", async () => {
    const { fx, client } = await setup();
    const { data } = await callJson(client, "octopus_list_account_balances", { bookyearId: 2026, prefix: "70", since: "2026-10-01" });
    expect(dataCalls(fx)[0].url.searchParams.get("modifiedTimeStamp")).toBe("2026-10-01 00:00:00.000");
    expect(data.items).toEqual([
      { account: 700000, bookyearId: 2026, period: 10, amount: -18250 },
      { account: 700000, bookyearId: 2026, period: 11, amount: -20110.5 },
    ]);
    const all = await callJson(client, "octopus_list_account_balances");
    expect(dataCalls(fx)[1].url.search).toBe("");
    expect(all.data.total).toBe(4);
  });

  it("lists VAT codes and cost centres", async () => {
    const { client } = await setup();
    const vat = await callJson(client, "octopus_list_vat_codes");
    expect(vat.data.vatCodes[0]).toMatchObject({ code: "21", typeLabel: "sale", basePercentage: 21 });
    expect(vat.data.vatCodes[1].code).toBe("06"); // leading zero kept
    expect(vat.data.vatCodes[3].typeLabel).toBe("sale credit note");
    const cc = await callJson(client, "octopus_list_cost_centres");
    expect(cc.data.costCentres).toEqual([
      { costCentreId: 1, name: "Winkel", names: { description_NL: "Winkel", description_FR: "Magasin" }, closed: false },
      { costCentreId: 2, name: "Atelier", names: { description_NL: "Atelier", description_FR: "Atelier" }, closed: true },
    ]);
  });
});

describe("relations", () => {
  it("searches with the documented query parameter names", async () => {
    const { fx, client } = await setup();
    const { data } = await callJson(client, "octopus_search_relations", { name: "Horeca", vatNumber: "BE0111.222.333", externalRelationId: 5001 });
    const q = dataCalls(fx)[0].url.searchParams;
    expect(Object.fromEntries(q)).toEqual({ name: "Horeca", vatNr: "BE0111.222.333", extRelationId: "5001" });
    expect(data.items).toHaveLength(1);
    expect(data.items[0]).toMatchObject({
      relationId: 1,
      externalRelationId: 5001,
      name: "Voorbeeld Horeca NV",
      client: true,
      supplier: false,
      vatNumber: "BE0111.222.333",
      vatTypeLabel: "Belgian VAT payer",
      iban: "BE68539007547034",
      peppolParticipantId: "0208:0111222333",
    });
  });

  it("refuses a search without any value (that is the 2-per-day call)", async () => {
    const { fx, client } = await setup();
    const { isError, data } = await callJson(client, "octopus_search_relations", {});
    expect(isError).toBe(true);
    expect(data.error).toMatch(/at least one of name/);
    expect(fx.requests).toHaveLength(0);
  });

  it("lists all relations and filters by kind", async () => {
    const { fx, client } = await setup();
    const { data } = await callJson(client, "octopus_list_relations", { kind: "supplier" });
    expect(dataCalls(fx)[0].url.search).toBe("");
    expect(data.items.map((r: any) => r.name)).toEqual(["Test Meelhandel BV", "Demo Catering VOF"]);
  });

  it("turns the documented 404 'nothing found' into an empty list with the vendor's message", async () => {
    const { client } = await setup({ getRelations: { status: 404, fixture: "synthetic-error-404" } });
    const { isError, data } = await callJson(client, "octopus_search_relations", { name: "Onbestaand" });
    expect(isError).toBe(false);
    expect(data.items).toEqual([]);
    expect(data.note).toMatch(/HTTP 404 for getRelations: Geen gegevens gevonden/);
  });
});

describe("open items and history", () => {
  it("open receivables: default range is the bookyear that contains today, with aging", async () => {
    const { fx, client } = await setup();
    const { data } = await callJson(client, "octopus_list_open_receivables");
    expect(fx.ops()).toEqual(["authenticateUser", "connectDossier", "getBookyears", "getReportOpenClient"]);
    const report = dataCalls(fx)[1];
    expect(report.method).toBe("POST");
    expect(report.body).toEqual({
      fromBookyearKey: { id: 2026 },
      toBookyearKey: { id: 2026 },
      fromBookyearPeriodNr: 1,
      toBookyearPeriodNr: 12,
      relationId: -1,
      externalRelationId: -1,
    });
    expect(data.asOf).toBe("2026-12-15");
    expect(data.summary.totalOpen).toBe(4235);
    expect(data.summary.aging).toEqual({ notDue: 3025, d1_30: 0, d31_60: 0, d61_90: 0, d90plus: 1210, noDate: 0 });
    expect(data.summary.topRelations[0]).toEqual({ relationId: 3, openAmount: 2420, items: 1 });
    expect(data.items[0]).toMatchObject({ journalKey: "V1", documentNr: 301, dueDate: "2026-02-14", openAmount: 1210, daysOverdue: 304, reference: "+++090/9337/55493+++" });
  });

  it("open payables: explicit range, relation filter and overdueOnly", async () => {
    const { fx, client } = await setup();
    const { data } = await callJson(client, "octopus_list_open_payables", { bookyearId: 2026, fromBookyearId: 2025, toPeriod: 11, relationId: 2, overdueOnly: true });
    const report = dataCalls(fx)[1];
    expect(report.operationId).toBe("getReportOpenSupplier");
    expect(report.body).toEqual({
      fromBookyearKey: { id: 2025 },
      toBookyearKey: { id: 2026 },
      fromBookyearPeriodNr: 1,
      toBookyearPeriodNr: 11,
      relationId: 2,
      externalRelationId: -1,
    });
    expect(data.items).toHaveLength(1);
    expect(data.items[0]).toMatchObject({ documentNr: 200, openAmount: 847, daysOverdue: 41 });
    expect(data.summary.totalOpen).toBe(847);
  });

  it("errors instead of guessing when no bookyear matches", async () => {
    const { client } = await setup();
    const unknown = await callJson(client, "octopus_list_open_receivables", { bookyearId: 1999 });
    expect(unknown.isError).toBe(true);
    expect(unknown.data.error).toMatch(/Bookyear 1999 does not exist/);
    vi.setSystemTime(new Date("2030-06-01T10:00:00Z"));
    const none = await callJson(client, "octopus_list_open_receivables");
    expect(none.isError).toBe(true);
    expect(none.data.error).toMatch(/No bookyear contains today's date/);
  });

  it("customer history needs a relation and sends -1 for the unused ID", async () => {
    const { fx, client } = await setup();
    const missing = await callJson(client, "octopus_list_customer_history", { bookyearId: 2026 });
    expect(missing.isError).toBe(true);
    expect(fx.requests).toHaveLength(0);
    const { data } = await callJson(client, "octopus_list_customer_history", { bookyearId: 2026, externalRelationId: 5001 });
    expect(dataCalls(fx)[1].operationId).toBe("getReportHistoryClient");
    expect(dataCalls(fx)[1].body).toMatchObject({ relationId: -1, externalRelationId: 5001 });
    expect(data.totals).toEqual({ debit: 2178, credit: 968, debitMinusCredit: 1210 });
    expect(data.items[1]).toMatchObject({ journalKey: "F1", documentNr: 2, creditAmount: 968, comment: "Betaling factuur 290" });
  });

  it("supplier and account history use their own endpoints", async () => {
    const { fx, client } = await setup();
    const s = await callJson(client, "octopus_list_supplier_history", { bookyearId: 2026, relationId: 2 });
    expect(s.data.totals).toEqual({ debit: 500, credit: 1347, debitMinusCredit: -847 });
    const a = await callJson(client, "octopus_list_account_history", { bookyearId: 2026, fromPeriod: 11, toPeriod: 12, account: 700000 });
    const calls = dataCalls(fx);
    expect(calls.map((c) => c.operationId)).toEqual(["getBookyears", "getReportHistorySupplier", "getBookyears", "getReportHistoryAccount"]);
    expect(calls[3].body).toEqual({ fromBookyearKey: { id: 2026 }, toBookyearKey: { id: 2026 }, fromBookyearPeriodNr: 11, toBookyearPeriodNr: 12, accountNr: 700000 });
    expect(a.data.totals.credit).toBe(2500);
  });
});

describe("bookings", () => {
  it("fetches a sales booking from the buy/sell endpoint", async () => {
    const { fx, client } = await setup();
    const { data } = await callJson(client, "octopus_get_booking", { bookyearId: 2026, journalKey: "V1", documentNr: 340 });
    const call = dataCalls(fx)[0];
    expect(call.operationId).toBe("getBuySellBooking");
    expect(Object.fromEntries(call.url.searchParams)).toEqual({ bookyearId: "2026", journalKey: "V1", documentSeqNr: "340" });
    expect(data.journalType).toBe("sales");
    expect(data.booking.bookingLines[0]).toMatchObject({ accountKey: 700000, baseAmount: 500, vatCodeKey: "21", vatAmount: 105 });
  });

  it("fetches a financial booking from the financial/divers endpoint", async () => {
    const { fx, client } = await setup();
    const { data } = await callJson(client, "octopus_get_booking", { bookyearId: 2026, journalKey: "F1", documentNr: 2 });
    expect(dataCalls(fx)[0].operationId).toBe("getFinancialDiversBooking");
    expect(data.journalType).toBe("financial");
    expect(data.booking.bookingLines).toHaveLength(2);
  });

  it("lists modified bookings with the documented journal type numbers and timestamps", async () => {
    const { fx, client } = await setup();
    const { data } = await callJson(client, "octopus_list_modified_bookings", { bookyearId: 2026, journalType: "sales", since: "2026-12-01", until: "2026-12-15 12:00:00" });
    const call = dataCalls(fx)[0];
    expect(call.url.pathname).toMatch(/\/dossiers\/101\/bookyears\/2026\/bookings\/modified$/);
    expect(Object.fromEntries(call.url.searchParams)).toEqual({
      journalTypeId: "2",
      modifiedTimeStamp: "2026-12-01 00:00:00.000",
      modifiedTimeStampTo: "2026-12-15 12:00:00.000",
    });
    expect(data.items).toHaveLength(3);
    expect(data.items[1]).toMatchObject({ documentNr: 345, lineNr: 2, account: 700000, bookingAmount: -2000, relationId: 3, vatSectionCode: "03" });
    expect(data.deletedDocuments).toEqual([{ bookyearId: 2026, journalType: 2, journalNr: 1, documentNr: 344 }]);
  });

  it("only allows the all-bookyears feed in the documented combination", async () => {
    const { fx, client } = await setup();
    const bad = await callJson(client, "octopus_list_modified_bookings", { bookyearId: -1, journalType: "sales", since: "2026-12-01" });
    expect(bad.isError).toBe(true);
    expect(fx.requests).toHaveLength(0);
    await callJson(client, "octopus_list_modified_bookings", { bookyearId: -1, journalType: "all", since: "2026-12-01" });
    const call = dataCalls(fx)[0];
    expect(call.url.pathname).toMatch(/\/bookyears\/-1\/bookings\/modified$/);
    expect(call.url.searchParams.get("journalTypeId")).toBe("-1");
  });

  it("reads a financial journal balance", async () => {
    const { fx, client } = await setup();
    const { data } = await callJson(client, "octopus_get_journal_balance", { bookyearId: 2026, journalKey: "F1" });
    expect(dataCalls(fx)[0].url.pathname).toMatch(/\/dossiers\/101\/bookyears\/2026\/journals\/F1$/);
    expect(data).toEqual({ bookyearId: 2026, journalKey: "F1", balance: 15432.1 });
  });

  it("lists unbalanced invoices with local filters", async () => {
    const { client } = await setup();
    const all = await callJson(client, "octopus_list_unbalanced_invoices");
    expect(all.data.total).toBe(3);
    expect(all.data.totalAmount).toBe(2420);
    const a = await callJson(client, "octopus_list_unbalanced_invoices", { journalPrefix: "a", dueBefore: "2026-12-15" });
    expect(a.data.items).toHaveLength(1);
    expect(a.data.items[0]).toMatchObject({ journalKey: "A1", documentNr: 200, relationName: "Test Meelhandel BV", amount: 847 });
  });

  it("does not treat a 404 on unbalanced invoices as an empty list (no 404 is documented there)", async () => {
    const { client } = await setup({ getUnbalancedInvoices: { status: 404, fixture: "synthetic-error-404" } });
    const { isError, data } = await callJson(client, "octopus_list_unbalanced_invoices");
    expect(isError).toBe(true);
    expect(data.error).toMatch(/HTTP 404 for getUnbalancedInvoices/);
  });

  it("lists reminder information per relation", async () => {
    const { fx, client } = await setup();
    const { data } = await callJson(client, "octopus_list_reminders");
    expect(dataCalls(fx)[0].url.searchParams.get("expirationDate")).toBe("2026-12-15");
    expect(data.totalOpenAmount).toBe(1510);
    expect(data.items[0].relation.name).toBe("Voorbeeld Horeca NV");
    expect(data.items[0].openAmount).toBe(1210);
    expect(data.items[0].invoices[0].reminders).toEqual([{ reminderNr: 1, date: "2026-03-01" }]);
  });
});

describe("write tools (OCTOPUS_ALLOW_WRITE=1)", () => {
  it("are not callable without the flag", async () => {
    const { fx, client } = await setup();
    const res: any = await client.callTool({ name: "octopus_create_booking", arguments: {} });
    expect(res.isError).toBe(true);
    expect(fx.requests).toHaveLength(0);
  });

  it("creates a relation with the documented body", async () => {
    const { fx, client } = await setup({}, { allowWrite: true });
    const { isError, data } = await callJson(client, "octopus_upsert_relation", {
      name: "Nieuwe Klant BV",
      client: true,
      vatNumber: "BE0222.333.444",
      vatType: 1,
      city: "Leuven",
      country: "BE",
      externalRelationId: 77,
    });
    expect(isError).toBe(false);
    const call = dataCalls(fx)[0];
    expect(call.method).toBe("PUT");
    expect(call.url.pathname).toMatch(/\/dossiers\/101\/relations$/);
    expect(call.body).toEqual({
      relationIdentificationServiceData: { externalRelationId: 77 },
      currencyCode: "EUR",
      name: "Nieuwe Klant BV",
      client: true,
      vatNr: "BE0222.333.444",
      vatType: 1,
      city: "Leuven",
      country: "BE",
    });
    for (const k of Object.keys(call.body)) expect(SPEC._schemas.RelationServiceData.properties).toContain(k);
    expect(data).toMatchObject({ result: "created", httpStatus: 201, relation: { relationId: 4, name: "Nieuwe Klant BV" } });
  });

  it("reports an update (204, no body)", async () => {
    const { fx, client } = await setup({ insertUpdateRelation: { status: 204 } }, { allowWrite: true });
    const { data } = await callJson(client, "octopus_upsert_relation", { relationId: 1, name: "Voorbeeld Horeca NV", email: "nieuw@relatie1.example" });
    expect(dataCalls(fx)[0].body.relationIdentificationServiceData).toEqual({ relationKey: { id: 1 } });
    expect(data).toEqual({ result: "updated", httpStatus: 204, relation: null });
  });

  it("books a purchase invoice with the documented body", async () => {
    const { fx, client } = await setup({}, { allowWrite: true });
    const { isError, data } = await callJson(client, "octopus_create_booking", {
      bookyearId: 2026,
      journalKey: "A1",
      documentNr: 213,
      period: 12,
      relationId: 2,
      documentDate: "2026-12-10",
      expiryDate: "2027-01-09",
      amount: 121,
      reference: "F2026-999",
      lines: [{ account: 604000, baseAmount: 100, vatCode: "21", vatAmount: 21, costCentreId: 1 }],
    });
    expect(isError).toBe(false);
    const call = dataCalls(fx)[0];
    expect(call.method).toBe("POST");
    expect(call.url.pathname).toMatch(/\/dossiers\/101\/buysellbookings$/);
    const booking = call.body.buySellBookingServiceData;
    expect(booking).toEqual({
      bookyearKey: { id: 2026 },
      journalKey: "A1",
      documentSequenceNr: 213,
      relationIdentificationServiceData: { relationKey: { id: 2 } },
      bookyearPeriodeNr: 12,
      documentDate: "2026-12-10",
      expiryDate: "2027-01-09",
      amount: 121,
      currencyCode: "EUR",
      exchangeRate: 1,
      bookingLines: [{ accountKey: 604000, baseAmount: 100, vatCodeKey: "21", vatAmount: 21, costCentreKey: { id: 1 } }],
      reference: "F2026-999",
    });
    const schema = SPEC._schemas.BuySellBookingServiceData;
    for (const k of Object.keys(booking)) expect(schema.properties).toContain(k);
    for (const k of schema.required) expect(Object.keys(booking)).toContain(k);
    for (const k of Object.keys(booking.bookingLines[0])) expect(SPEC._schemas.BuySellBookingLineServiceData.properties).toContain(k);
    expect(data).toEqual({ result: "booked", httpStatus: 201, bookyearId: 2026, journalKey: "A1", documentNr: 213 });
  });

  it("passes on Octopus's refusal (closed journal) with status and message", async () => {
    const { client } = await setup({ insertBuySellBooking: { status: 403, fixture: "synthetic-error-403" } }, { allowWrite: true });
    const { isError, data } = await callJson(client, "octopus_create_booking", {
      bookyearId: 2026,
      journalKey: "V1",
      documentNr: 349,
      period: 12,
      relationId: 1,
      documentDate: "2026-12-10",
      expiryDate: "2027-01-09",
      amount: 121,
      lines: [{ account: 700000, baseAmount: 100, vatCode: "21", vatAmount: 21 }],
    });
    expect(isError).toBe(true);
    expect(data.error).toMatch(/HTTP 403 for insertBuySellBooking: Dagboek is afgesloten/);
  });

  it("refuses financial journals and bookings without a relation", async () => {
    const { fx, client } = await setup({}, { allowWrite: true });
    const base = { bookyearId: 2026, documentNr: 1, period: 12, documentDate: "2026-12-10", expiryDate: "2027-01-09", amount: 1, lines: [{ account: 604000, baseAmount: 1 }] };
    const f: any = await client.callTool({ name: "octopus_create_booking", arguments: { ...base, journalKey: "F1", relationId: 2 } });
    expect(f.isError).toBe(true);
    const r = await callJson(client, "octopus_create_booking", { ...base, journalKey: "A1" });
    expect(r.isError).toBe(true);
    expect(r.data.error).toMatch(/relationId or externalRelationId/);
    expect(fx.requests).toHaveLength(0);
  });
});
