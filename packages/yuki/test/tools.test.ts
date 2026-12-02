import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { TOOL_NAMES } from "../src/tools.js";
import { READ_ONLY_METHODS } from "../src/client.js";
import { ADMIN_ID, DOMAIN_ID, FIXTURES, callJson, connect, makeYuki, mockFetch, sentParams } from "./helpers.js";

const WSDL: Record<string, string[]> = JSON.parse(readFileSync(join(FIXTURES, "wsdl-operations.json"), "utf8"));

/** Every request must use an operation and parameter names that exist in the live WSDL. */
function assertWsdlConform(requests: { url: string; method: string; body: string }[]) {
  for (const r of requests) {
    const service = r.url.split("/").pop()!;
    const op = `${service}/${r.method}`;
    expect(WSDL[op], `operation ${op} missing from WSDL`).toBeDefined();
    const sent = Object.keys(sentParams(r.body, r.method));
    for (const p of sent) expect(WSDL[op], `${op} has no parameter ${p}`).toContain(p);
  }
}

async function setup(overrides = {}) {
  const fx = mockFetch(overrides);
  const yuki = makeYuki(fx.impl);
  const client = await connect(yuki);
  return { fx, yuki, client };
}

describe("tool registry", () => {
  it("exposes exactly the 14 read-only tools, all annotated readOnly", async () => {
    const { client } = await setup();
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual([...TOOL_NAMES].sort());
    for (const t of tools) {
      expect(t.annotations?.readOnlyHint, t.name).toBe(true);
      expect(t.annotations?.destructiveHint, t.name).toBe(false);
    }
  });

  it("allowlist only contains methods that exist in the WSDL and none that write", () => {
    for (const m of READ_ONLY_METHODS) expect(WSDL[m], m).toBeDefined();
    const writes = /Process|Update|Upload|Create|Delete|Set|Import|Add/;
    for (const m of READ_ONLY_METHODS) expect(m.split("/")[1]).not.toMatch(writes);
  });
});

describe("yuki_get_administration", () => {
  it("returns the configured administration", async () => {
    const { client, fx } = await setup();
    const { isError, data } = await callJson(client, "yuki_get_administration");
    expect(isError).toBe(false);
    expect(data.administration.name).toBe("Highpro BV");
    expect(data.administration.vatNumber).toBe("BE0123.456.749");
    expect(data.administration.domainId).toBe(DOMAIN_ID);
    expect(data.apiHost).toBe("https://api.yukiworks.be/ws/");
    expect(fx.requests.map((r) => r.method)).toEqual(["Authenticate", "Administrations"]);
    assertWsdlConform(fx.requests);
  });
});

describe("yuki_list_open_receivables", () => {
  it("lists open sales items with summary", async () => {
    const { client, fx } = await setup();
    const { data } = await callJson(client, "yuki_list_open_receivables");
    expect(data.summary.totalOpen).toBe(1000);
    expect(data.items[0].openAmount).toBe(1000);
    expect(data.items[0].type).toBe("Diverse posten boeking");
    expect(data.items[0].typeId).toBe("21");
    expect(data.items[0].documentId).toBe("5d5a3213-34ed-4c96-bf2f-f6bb23804597");
    const p = sentParams(fx.requests[1].body, "OutstandingDebtorItems");
    expect(p).toMatchObject({ administrationID: ADMIN_ID, includeBankTransactions: "false", sortOrder: "DateAsc" });
    expect(p.sessionID).toBe("a00912fb-558c-4165-a521-d3a095f88cc7");
    assertWsdlConform(fx.requests);
  });

  it("uses ByDateOutstanding with the right parameter name and computes aging", async () => {
    const { client, fx } = await setup();
    const { data } = await callJson(client, "yuki_list_open_receivables", { asOfDate: "2012-08-31" });
    const req = fx.requests.find((r) => r.method === "OutstandingDebtorItemsByDateOutstanding")!;
    expect(sentParams(req.body, req.method).dateOutstanding).toBe("2012-08-31");
    expect(data.items[0].reference).toBe("XX-12534");
    expect(data.items[0].daysOverdue).toBe(40);
    expect(data.summary.aging.d31_60).toBe(29.76);
    assertWsdlConform(fx.requests);
  });

  it("filters on text and overdue", async () => {
    const { client } = await setup();
    const none = await callJson(client, "yuki_list_open_receivables", { contains: "nobody-here" });
    expect(none.data.total).toBe(0);
    expect(none.data.summary.totalOpen).toBe(0);
  });
});

describe("yuki_list_open_payables", () => {
  it("lists open supplier invoices with VAT number kept as text", async () => {
    const { client, fx } = await setup();
    const { data } = await callJson(client, "yuki_list_open_payables", { asOfDate: "2015-04-30" });
    const all = await callJson(client, "yuki_list_open_payables");
    expect(all.data.items[0]).toMatchObject({
      contact: "Belgian Shell S.A.",
      reference: "S05233212",
      vatNumber: "BE0403.048.262",
      openAmount: 75.86,
      type: "Aankoopfactuur",
    });
    expect(data.asOfDate).toBe("2015-04-30");
    expect(fx.requests.some((r) => r.method === "OutstandingCreditorItemsByDateOutstanding")).toBe(true);
    assertWsdlConform(fx.requests);
  });
});

describe("yuki_check_invoice_status", () => {
  it("reports an open invoice by reference", async () => {
    const { client, fx } = await setup();
    const { data } = await callJson(client, "yuki_check_invoice_status", { reference: "A1010" });
    expect(data.stillOpen).toBe(true);
    expect(data.items[0]).toMatchObject({ reference: "A1010", openAmount: 91.8, contact: "blabla 007" });
    const req = fx.requests.find((r) => r.method === "CheckOutstandingItemAdmin")!;
    expect(sentParams(req.body, req.method)).toMatchObject({ administrationID: ADMIN_ID, Reference: "A1010" });
    assertWsdlConform(fx.requests);
  });

  it("escapes XML in user input", async () => {
    const { client, fx } = await setup();
    await callJson(client, "yuki_check_invoice_status", { reference: "<x>&" });
    const req = fx.requests.find((r) => r.method === "CheckOutstandingItemAdmin")!;
    expect(req.body).toContain("<Reference>&lt;x&gt;&amp;</Reference>");
  });
});

describe("yuki_get_gl_balances", () => {
  it("returns balances, keeps codes as text, filters by prefix", async () => {
    const { client, fx } = await setup();
    const { data } = await callJson(client, "yuki_get_gl_balances", { date: "2020-12-31" });
    expect(data.rows).toEqual([
      { code: "100000", balanceType: "B", description: "Share capital", amount: -1222.22 },
      { code: "100100", balanceType: "B", description: "Capital Example Owner", amount: 555.81 },
    ]);
    expect(data.total).toBe(-666.41);
    expect(sentParams(fx.requests[1].body, "GLAccountBalance").transactionDate).toBe("2020-12-31");
    const filtered = await callJson(client, "yuki_get_gl_balances", { codePrefix: "1001" });
    expect(filtered.data.rows).toHaveLength(1);
    assertWsdlConform(fx.requests);
  });

  it("supports fiscal balances", async () => {
    const { client, fx } = await setup();
    const { data } = await callJson(client, "yuki_get_gl_balances", { fiscal: true });
    expect(data.rows[0].description).toBe("Geplaatst kapitaal");
    expect(fx.requests[1].method).toBe("GLAccountBalanceFiscal");
    assertWsdlConform(fx.requests);
  });
});

describe("yuki_list_gl_transactions", () => {
  it("lists bookings on an account", async () => {
    const { client, fx } = await setup();
    const { data } = await callJson(client, "yuki_list_gl_transactions", {
      glAccountCode: "700000",
      startDate: "2020-01-01",
      endDate: "2020-12-31",
    });
    expect(data.items[0]).toMatchObject({
      date: "2020-01-01",
      amount: -47.45,
      contact: "Quentin test",
      project: { code: "WELLNESS", name: "Wellness Event" },
    });
    expect(sentParams(fx.requests[1].body, "GLAccountTransactions")).toMatchObject({
      GLAccountCode: "700000",
      StartDate: "2020-01-01",
      EndDate: "2020-12-31",
    });
    assertWsdlConform(fx.requests);
  });

  it("detailed mode uses GetTransactions with document and VAT", async () => {
    const { client, fx } = await setup();
    const { data } = await callJson(client, "yuki_list_gl_transactions", {
      glAccountCode: "550002",
      startDate: "2021-10-01",
      endDate: "2021-10-31",
      detailed: true,
      limit: 50,
      page: 2,
    });
    expect(data.items[0]).toMatchObject({
      date: "2021-10-25",
      amount: -42.5,
      contact: { name: "Apple Sales International", vatNumber: "IE9700053D" },
      document: { id: "doc-1", reference: "MC-2021-10-25", type: "Aankoopfactuur" },
      vat: { code: "21%", percentage: 21 },
    });
    const p = sentParams(fx.requests[1].body, "GetTransactions");
    expect(p).toMatchObject({ numberOfRecords: "50", startRecord: "50", financialMode: "0" });
    assertWsdlConform(fx.requests);
  });
});

describe("yuki_list_bank_transactions", () => {
  it("finds active 55 accounts and splits in/out", async () => {
    const { client, fx } = await setup({
      GetGLAccountScheme: "synthetic-GetGLAccountScheme-bank",
      GLAccountTransactions: "synthetic-GLAccountTransactions-550000",
    });
    const { data } = await callJson(client, "yuki_list_bank_transactions", { startDate: "2026-10-01", endDate: "2026-10-31" });
    expect(data.bankAccounts).toEqual(["550000", "550100"]); // 551000 is disabled
    expect(data.totalIn).toBe(2500.8); // same fixture served for both accounts
    expect(data.totalOut).toBe(-960);
    expect(data.items[0].date).toBe("2026-10-01");
    const onlyIn = await callJson(client, "yuki_list_bank_transactions", {
      startDate: "2026-10-01",
      endDate: "2026-10-31",
      bankAccountCode: "550000",
      direction: "in",
    });
    expect(onlyIn.data.items.map((r: any) => r.contact)).toEqual(["Example Retail NV"]);
    assertWsdlConform(fx.requests);
  });
});

describe("yuki_list_gl_accounts", () => {
  it("lists and searches the chart of accounts", async () => {
    const { client, fx } = await setup();
    const { data } = await callJson(client, "yuki_list_gl_accounts", { search: "zaakvoerder" });
    expect(data.items).toEqual([{ code: "100100", description: "Kapitaal zaakvoerder", type: "2", subtype: "16", enabled: true }]);
    assertWsdlConform(fx.requests);
  });
});

describe("yuki_get_net_revenue", () => {
  it("returns the number", async () => {
    const { client, fx } = await setup();
    const { data } = await callJson(client, "yuki_get_net_revenue", { startDate: "2026-01-01", endDate: "2026-09-30" });
    expect(data.netRevenue).toBe(1868.36);
    assertWsdlConform(fx.requests);
  });
});

describe("yuki_search_contacts", () => {
  it("resolves the domain ID and searches", async () => {
    const { client, fx } = await setup();
    const { data } = await callJson(client, "yuki_search_contacts", { query: "bol", searchIn: "Name" });
    expect(data.contacts[0]).toMatchObject({
      name: "Bol.com",
      vatNumber: "NL820471616B01",
      companyNumber: "0824.148.721",
      email: "klantenservice@bol.com",
    });
    const req = fx.requests.find((r) => r.method === "SearchContacts")!;
    expect(sentParams(req.body, req.method)).toMatchObject({
      domainID: DOMAIN_ID,
      searchOption: "Name",
      searchValue: "bol",
      active: "Active",
      pageNumber: "1",
    });
    assertWsdlConform(fx.requests);
  });

  it("uses YUKI_DOMAIN_ID when set and skips the lookup", async () => {
    const fx = mockFetch();
    const client = await connect(makeYuki(fx.impl, { domainId: "dom-override" }));
    await callJson(client, "yuki_search_contacts", {});
    expect(fx.requests.map((r) => r.method)).toEqual(["Authenticate", "SearchContacts"]);
    expect(sentParams(fx.requests[1].body, "SearchContacts").domainID).toBe("dom-override");
  });
});

describe("archive tools", () => {
  it("yuki_search_documents defaults to all folders and all years", async () => {
    const { client, fx } = await setup();
    const { data } = await callJson(client, "yuki_search_documents", { query: "Apple" });
    expect(data.count).toBe(2);
    expect(data.documents[0]).toMatchObject({ subject: "Testfactuur - 1", contact: "Apple Sales International", amount: 29.76 });
    expect(sentParams(fx.requests[1].body, "SearchDocuments")).toMatchObject({
      searchOption: "All",
      searchText: "Apple",
      folderID: "-1",
      tabID: "-1",
      startDate: "0001-01-01",
      numberOfRecords: "25",
      startRecord: "0",
    });
    assertWsdlConform(fx.requests);
  });

  it("yuki_list_document_folders", async () => {
    const { client, fx } = await setup();
    const { data } = await callJson(client, "yuki_list_document_folders");
    expect(data.folders).toContainEqual({ id: 1, name: "Purchase", processedByYuki: true });
    assertWsdlConform(fx.requests);
  });

  it("yuki_get_document returns details and download link", async () => {
    const { client, fx } = await setup();
    const { data } = await callJson(client, "yuki_get_document", { documentId: "150458c9-fe55-4658-911d-055428ccac69" });
    expect(data.document).toMatchObject({
      fileName: "Invoice A1040.pdf",
      folder: { id: "2", name: "Verkoop" },
      documentDate: "2021-09-01",
    });
    expect(data.downloadUrl).toMatch(/^https:\/\/api\.yukiworks\.be\/download/);
    assertWsdlConform(fx.requests);
  });
});

describe("yuki_list_open_questions", () => {
  it("lists back-office questions", async () => {
    const { client, fx } = await setup();
    const { data } = await callJson(client, "yuki_list_open_questions");
    expect(data.count).toBe(2);
    expect(data.questions[1]).toMatchObject({ from: "Matthijs", type: "Incorrectly processed" });
    assertWsdlConform(fx.requests);
  });
});
