import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { describe, expect, it } from "vitest";
import type { ExactOnlineClient } from "../src/client.js";
import { createServer, normaliseVat, padAccountCode } from "../src/tools.js";
import { DIVISION, ME, makeClient, odate, paged, reply } from "./fake.js";

const TODAY = "2026-12-15";
const D = String(DIVISION);
const ACC1 = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1";
const ACC2 = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2";
const INV1 = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1";
const ITEM1 = "cccccccc-cccc-4ccc-8ccc-ccccccccccc1";

async function connect(client: ExactOnlineClient, allowWrite = false) {
  const server = createServer(client, { allowWrite, today: () => TODAY });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(a);
  const mcp = new Client({ name: "test", version: "0" });
  await mcp.connect(b);
  return mcp;
}

async function callJson(mcp: Client, name: string, args: Record<string, unknown> = {}) {
  const res: any = await mcp.callTool({ name, arguments: args });
  if (res.isError) throw new Error(res.content[0].text);
  return JSON.parse(res.content[0].text);
}

const WRITE_TOOLS = ["exact_online_create_account", "exact_online_create_sales_invoice"];

describe("tool registry (conventions)", () => {
  it("is read-only by default, with names, descriptions and annotations in the house style", async () => {
    const { client } = makeClient({});
    const mcp = await connect(client);
    const { tools } = await mcp.listTools();
    const names = tools.map((t) => t.name);
    expect(names).toContain("exact_online_list_receivables");
    for (const w of WRITE_TOOLS) expect(names).not.toContain(w);
    expect(tools.length).toBeGreaterThanOrEqual(8);
    expect(tools.length).toBeLessThanOrEqual(25);
    for (const t of tools) {
      expect(t.name).toMatch(/^exact_online_[a-z]+(_[a-z0-9]+)+$/);
      expect(t.description?.startsWith("Writes:")).toBe(false);
      expect(t.description).toMatch(/^Returns |^Searches /);
      expect((t.description ?? "").length).toBeGreaterThan(80);
      expect(t.annotations?.readOnlyHint).toBe(true);
      expect(t.annotations?.openWorldHint).toBe(true);
    }
  });

  it("exposes write tools only with allowWrite, each starting with 'Writes:'", async () => {
    const { client } = makeClient({});
    const mcp = await connect(client, true);
    const { tools } = await mcp.listTools();
    const writes = tools.filter((t) => t.description?.startsWith("Writes:"));
    expect(writes.map((t) => t.name).sort()).toEqual([...WRITE_TOOLS].sort());
    for (const t of writes) {
      expect(t.annotations?.readOnlyHint).toBe(false);
      expect(t.annotations?.destructiveHint).toBe(false);
    }
    expect(tools.length).toBeLessThanOrEqual(25);
  });

  it("returns upstream errors as tool errors with status and message, never as empty data", async () => {
    const { client } = makeClient({
      [`${D}/read/financial/ReceivablesList`]: () => reply(403, { error: { code: "", message: { lang: "", value: "Forbidden - no access to financial receivables" } } }),
    });
    const mcp = await connect(client);
    const res: any = await mcp.callTool({ name: "exact_online_list_receivables", arguments: {} });
    expect(res.isError).toBe(true);
    expect(res.content[0].text).toMatch(/failed \(403\): Forbidden - no access to financial receivables/);
  });
});

describe("helpers", () => {
  it("pads account codes to 18 characters and normalises VAT numbers", () => {
    expect(padAccountCode("1001")).toBe("              1001");
    expect(padAccountCode("1001")).toHaveLength(18);
    expect(normaliseVat("be 0123.456.789")).toBe("BE0123456789");
  });
});

describe("read tools", () => {
  it("get_current_user and list_divisions", async () => {
    const { client, calls } = makeClient({
      "current/Me": () => ME,
      [`${D}/system/Divisions`]: paged([
        { Code: DIVISION, Description: "Voorbeeld BV", VATNumber: "BE0123456789", Country: "BE ", Currency: "EUR", Status: 1, Current: true, StartDate: odate("2020-01-01") },
        { Code: 222222, Description: "Exemple SRL", Country: "BE", Currency: "EUR", Status: 1, Current: false },
      ]),
    });
    const mcp = await connect(client);
    const me = await callJson(mcp, "exact_online_get_current_user");
    expect(me).toMatchObject({ full_name: "Ann Peeters", current_division: DIVISION, division_owner_vat_number: "BE0123456789", host: "https://start.exactonline.be" });
    const divs = await callJson(mcp, "exact_online_list_divisions");
    expect(divs.count).toBe(2);
    expect(divs.divisions[0]).toEqual({ division: DIVISION, name: "Voorbeeld BV", vat_number: "BE0123456789", country: "BE", currency: "EUR", status: 1, is_current: true, start_date: "2020-01-01" });
    expect(calls.at(-1)?.query.$select).toContain("Code,Description,Hid");
  });

  it("search_accounts builds the documented filters", async () => {
    const { client, calls } = makeClient({
      [`${D}/crm/Accounts`]: paged([{ ID: ACC1, Code: "              1001", Name: "Bakkerij Janssens BV", Status: "C", IsSupplier: false, VATNumber: "BE0123456789", City: "Gent", Blocked: false }]),
      "222222/crm/Accounts": paged([]),
    });
    const mcp = await connect(client);
    const res = await callJson(mcp, "exact_online_search_accounts", { name: "O'Neil", vat_number: "BE 0123.456.789", code: "1001", only: "customers" });
    expect(res.accounts[0]).toMatchObject({ id: ACC1, code: "1001", name: "Bakkerij Janssens BV", customer_status: "C", is_supplier: false, blocked: false });
    expect(calls[0].query.$filter).toBe(
      "substringof('O''Neil',Name) eq true and VATNumber eq 'BE0123456789' and Code eq '              1001' and Status eq 'C' and Blocked eq false",
    );
    await callJson(mcp, "exact_online_search_accounts", { only: "suppliers", include_blocked: true, division: 222222 });
    expect(calls[1].path).toBe("222222/crm/Accounts");
    expect(calls[1].query.$filter).toBe("IsSupplier eq true");
  });

  it("refuses to call the mandatory-filter endpoints (relations, items) without a filter", async () => {
    const { client, calls } = makeClient({});
    const mcp = await connect(client);
    const acc: any = await mcp.callTool({ name: "exact_online_search_accounts", arguments: { include_blocked: true } });
    expect(acc.isError).toBe(true);
    expect(acc.content[0].text).toMatch(/requires a filter/);
    const items: any = await mcp.callTool({ name: "exact_online_search_items", arguments: {} });
    expect(items.isError).toBe(true);
    expect(calls).toHaveLength(0);
  });

  it("get_account reads open items through the ByAccount functions when asked", async () => {
    const { client, calls } = makeClient({
      [`${D}/crm/Accounts`]: paged([{ ID: ACC1, Name: "Bakkerij Janssens BV", PeppolIdentifier: "0208:0123456789" }]),
      [`${D}/read/financial/ReceivablesListByAccount`]: paged([
        { AccountId: ACC1, AccountName: "Bakkerij Janssens BV", InvoiceNumber: 26700012, DueDate: odate("2026-11-15"), Amount: 1210, CurrencyCode: "EUR" },
      ]),
      [`${D}/read/financial/PayablesListByAccount`]: paged([]),
    });
    const mcp = await connect(client);
    const plain = await callJson(mcp, "exact_online_get_account", { account_id: ACC1 });
    expect(plain.account.peppol_identifier).toBe("0208:0123456789");
    expect(plain.open_receivables).toBeUndefined();
    expect(calls).toHaveLength(1);
    expect(calls[0].query.$filter).toBe(`ID eq guid'${ACC1}'`);

    const full = await callJson(mcp, "exact_online_get_account", { account_id: ACC1, include_open_items: true });
    expect(calls[2].query.accountId).toBe(`guid'${ACC1}'`);
    expect(full.open_receivables.items[0]).toMatchObject({ invoice_number: 26700012, days_overdue: 30, amount: 1210 });
    expect(full.open_payables.count).toBe(0);
  });

  it("get_account says so when the relation does not exist", async () => {
    const { client } = makeClient({ [`${D}/crm/Accounts`]: paged([]) });
    const mcp = await connect(client);
    await expect(callJson(mcp, "exact_online_get_account", { account_id: ACC1 })).rejects.toThrow(/No relation with id/);
  });

  it("list_receivables adds days overdue, buckets and totals", async () => {
    const rows = [
      { AccountId: ACC1, AccountCode: "              1001", AccountName: "Bakkerij Janssens BV", InvoiceNumber: 1, InvoiceDate: odate("2026-08-01"), DueDate: odate("2026-08-31"), Amount: 1000, CurrencyCode: "EUR" },
      { AccountId: ACC1, AccountName: "Bakkerij Janssens BV", InvoiceNumber: 2, DueDate: odate("2026-11-30"), Amount: 200.1, CurrencyCode: "EUR" },
      { AccountId: ACC2, AccountName: "Garage Peeters", InvoiceNumber: 3, DueDate: odate("2026-12-31"), Amount: 500.2, CurrencyCode: "EUR" },
      { AccountId: ACC2, AccountName: "Garage Peeters", InvoiceNumber: 4, DueDate: odate("2026-10-20"), Amount: 50, CurrencyCode: "EUR" },
    ];
    const { client, calls } = makeClient({ [`${D}/read/financial/ReceivablesList`]: paged(rows) });
    const mcp = await connect(client);
    const res = await callJson(mcp, "exact_online_list_receivables");
    expect(res).toMatchObject({
      as_of: TODAY,
      items_read: 4,
      truncated: false,
      count: 4,
      total_per_currency: { EUR: 1750.3 },
      overdue_amount: 1250.1,
      amount_per_age_bucket: { not_due: 500.2, "1_30": 200.1, "31_60": 50, "61_90": 0, over_90: 1000 },
    });
    expect(res.items.map((i: any) => [i.invoice_number, i.days_overdue])).toEqual([[1, 106], [4, 56], [2, 15], [3, 0]]);
    expect(res.items[0].account_code).toBe("1001");
    expect(calls[0].query.$select).toContain("AccountName");

    const late = await callJson(mcp, "exact_online_list_receivables", { min_days_overdue: 31, limit: 1 });
    expect(late.count).toBe(2);
    expect(late.items).toHaveLength(1);
    expect(late.items_omitted).toBe(1);
    expect(late.total_per_currency).toEqual({ EUR: 1050 });
  });

  it("list_payables uses the payables resource, or the ByAccount function for one supplier", async () => {
    const { client, calls } = makeClient({
      [`${D}/read/financial/PayablesList`]: paged([{ AccountName: "Drukkerij Maes", Amount: -300, AmountInTransit: -100, DueDate: odate("2026-12-01"), CurrencyCode: "EUR" }]),
      [`${D}/read/financial/PayablesListByAccount`]: paged([]),
    });
    const mcp = await connect(client);
    const res = await callJson(mcp, "exact_online_list_payables");
    expect(res.items[0]).toMatchObject({ account_name: "Drukkerij Maes", amount: -300, amount_in_transit: -100, days_overdue: 14 });
    await callJson(mcp, "exact_online_list_payables", { account_id: ACC2 });
    expect(calls[1].path).toBe(`${D}/read/financial/PayablesListByAccount`);
    expect(calls[1].query.accountId).toBe(`guid'${ACC2}'`);
  });

  it("aging and outstanding overview", async () => {
    const { client } = makeClient({
      [`${D}/read/financial/AgingReceivablesList`]: paged([
        { AccountId: ACC1, AccountName: "Bakkerij Janssens BV", CurrencyCode: "EUR", TotalAmount: 300, AgeGroup1Amount: 100, AgeGroup1Description: "0 - 30", AgeGroup2Amount: 200, AgeGroup2Description: "31 - 60", AgeGroup3Amount: 0, AgeGroup4Amount: 0 },
        { AccountId: ACC2, AccountName: "Garage Peeters", CurrencyCode: "EUR", TotalAmount: 900, AgeGroup1Amount: 0, AgeGroup2Amount: 0, AgeGroup3Amount: 0, AgeGroup4Amount: 900, AgeGroup4Description: "> 90" },
      ]),
      [`${D}/read/financial/OutstandingInvoicesOverview`]: paged([
        { CurrencyCode: "EUR", OutstandingReceivableInvoiceCount: 12, OutstandingReceivableInvoiceAmount: 18250.4, OverdueReceivableInvoiceCount: 3, OverdueReceivableInvoiceAmount: 4100, OutstandingPayableInvoiceCount: 7, OutstandingPayableInvoiceAmount: 9300 },
      ]),
    });
    const mcp = await connect(client);
    const aging = await callJson(mcp, "exact_online_get_aging", { kind: "receivables", limit: 1 });
    expect(aging.total_per_currency).toEqual({ EUR: 1200 });
    expect(aging.age_groups).toEqual([
      { group: 1, description: "0 - 30", amount: 100 },
      { group: 2, description: "31 - 60", amount: 200 },
      { group: 3, amount: 0 },
      { group: 4, description: "> 90", amount: 900 },
    ]);
    expect(aging.relations).toEqual([{ account_id: ACC2, account_name: "Garage Peeters", currency: "EUR", total_amount: 900, age_groups: [0, 0, 0, 900] }]);
    const overview = await callJson(mcp, "exact_online_get_outstanding_overview");
    expect(overview.per_currency[0]).toMatchObject({ currency: "EUR", receivable_count: 12, receivable_overdue_amount: 4100, payable_amount: 9300 });
  });

  it("list_sales_invoices defaults to the last 90 days and get_sales_invoice adds lines", async () => {
    const { client, calls } = makeClient({
      [`${D}/salesinvoice/SalesInvoices`]: paged([
        { InvoiceID: INV1, InvoiceNumber: 26700011, InvoiceDate: odate("2026-11-02"), Status: 50, StatusDescription: "Processed", Type: 8020, InvoiceToName: "Bakkerij Janssens BV", AmountFC: 1210, AmountFCExclVat: 1000, VATAmountFC: 210, Currency: "EUR", PaymentReference: "+++267/0001/10097+++" },
        { InvoiceID: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb2", InvoiceNumber: 26700012, InvoiceDate: odate("2026-12-01"), Status: 20, Type: 8020, AmountFC: 605, Currency: "EUR" },
      ]),
      [`${D}/salesinvoice/SalesInvoiceLines`]: paged([
        { ID: "l2", LineNumber: 2, ItemCode: "TRANSPORT", Description: "Levering", Quantity: 1, NetPrice: 100, AmountFC: 100, VATCode: "5  ", VATPercentage: 0.21, VATAmountFC: 21 },
        { ID: "l1", LineNumber: 1, ItemCode: "CONSULT", Description: "Advies", Quantity: 9, UnitPrice: 100, NetPrice: 100, AmountFC: 900, VATCode: "5  ", VATPercentage: 0.21, VATAmountFC: 189 },
      ]),
    });
    const mcp = await connect(client);
    const list = await callJson(mcp, "exact_online_list_sales_invoices", { status: "processed", customer_id: ACC1 });
    expect(list.date_from).toBe("2026-09-16");
    expect(calls[0].query.$filter).toBe(`InvoiceDate ge datetime'2026-09-16' and Status eq 50 and InvoiceTo eq guid'${ACC1}'`);
    expect(list.invoices.map((i: any) => i.invoice_number)).toEqual([26700012, 26700011]);
    expect(list.total_incl_vat_per_currency).toEqual({ EUR: 1815 });

    await callJson(mcp, "exact_online_list_sales_invoices", { invoice_number: 26700011 });
    expect(calls[1].query.$filter).toBe("InvoiceNumber eq 26700011");

    const one = await callJson(mcp, "exact_online_get_sales_invoice", { invoice_id: INV1 });
    expect(one.invoice).toMatchObject({ invoice_number: 26700011, amount_excl_vat: 1000, payment_reference: "+++267/0001/10097+++" });
    expect(one.lines.map((l: any) => [l.line_number, l.item_code, l.vat_code])).toEqual([[1, "CONSULT", "5"], [2, "TRANSPORT", "5"]]);
    expect(calls.at(-1)?.query.$filter).toBe(`InvoiceID eq guid'${INV1}'`);
  });

  it("purchase entries: list with totals and one entry with ledger lines", async () => {
    const ENTRY = "dddddddd-dddd-4ddd-8ddd-ddddddddddd1";
    const { client, calls } = makeClient({
      [`${D}/purchaseentry/PurchaseEntries`]: paged([
        { EntryID: ENTRY, EntryNumber: 26600004, EntryDate: odate("2026-10-12"), SupplierName: "Drukkerij Maes", Supplier: ACC2, AmountDC: 242, VATAmountDC: 42, Status: 20, Type: 30, YourRef: "F-2026-118", ReportingYear: 2026, ReportingPeriod: 10 },
      ]),
      [`${D}/purchaseentry/PurchaseEntryLines`]: paged([
        { ID: "pl1", LineNumber: 1, GLAccountCode: "613000", GLAccountDescription: "Drukwerk", AmountFC: 200, VATCode: "5  ", VATPercentage: 0.21, VATAmountFC: 42, VATNonDeductiblePercentage: 0 },
      ]),
    });
    const mcp = await connect(client);
    const list = await callJson(mcp, "exact_online_list_purchase_entries", { date_from: "2026-10-01", date_to: "2026-10-31", supplier_id: ACC2, status: "open" });
    expect(calls[0].query.$filter).toBe(`EntryDate ge datetime'2026-10-01' and EntryDate le datetime'2026-10-31' and Supplier eq guid'${ACC2}' and Status eq 20`);
    expect(list).toMatchObject({ count: 1, total_incl_vat_default_currency: 242, total_vat_default_currency: 42 });
    expect(list.entries[0]).toMatchObject({ supplier: "Drukkerij Maes", your_ref: "F-2026-118", reporting_period: 10 });
    const one = await callJson(mcp, "exact_online_get_entry", { kind: "purchase", entry_id: ENTRY });
    expect(calls[2].path).toBe(`${D}/purchaseentry/PurchaseEntryLines`);
    expect(one.lines[0]).toMatchObject({ gl_account_code: "613000", amount_excl_vat: 200, vat_non_deductible_percentage: 0 });
  });

  it("sales entries use the sales entry resources", async () => {
    const { client, calls } = makeClient({ [`${D}/salesentry/SalesEntries`]: paged([]), [`${D}/salesentry/SalesEntryLines`]: paged([]) });
    const mcp = await connect(client);
    const list = await callJson(mcp, "exact_online_list_sales_entries", { entry_number: 26700011, customer_id: ACC1 });
    expect(list.count).toBe(0);
    expect(calls[0].query.$filter).toBe(`Customer eq guid'${ACC1}' and EntryNumber eq 26700011`);
    await expect(callJson(mcp, "exact_online_get_entry", { kind: "sales", entry_id: INV1 })).rejects.toThrow(/No sales entry/);
  });

  it("list_gl_accounts filters by prefix and text after reading", async () => {
    const { client, calls } = makeClient({
      [`${D}/financial/GLAccounts`]: paged([
        { ID: "g3", Code: "700000", Description: "Verkopen", BalanceType: "W", BalanceSide: "C", Type: 110 },
        { ID: "g1", Code: "613000", Description: "Drukwerk", BalanceType: "W", BalanceSide: "D", Type: 120 },
        { ID: "g2", Code: "610000", Description: "Huur", BalanceType: "W", BalanceSide: "D", Type: 120 },
      ]),
    });
    const mcp = await connect(client);
    const res = await callJson(mcp, "exact_online_list_gl_accounts", { code_prefix: "61", balance_type: "profit_loss" });
    expect(calls[0].query.$filter).toBe("BalanceType eq 'W' and IsBlocked eq false");
    expect(res.accounts_read).toBe(3);
    expect(res.gl_accounts.map((g: any) => g.code)).toEqual(["610000", "613000"]);
    const txt = await callJson(mcp, "exact_online_list_gl_accounts", { search: "verk" });
    expect(txt.gl_accounts).toHaveLength(1);
  });

  it("list_transaction_lines requires year and period together and sums amounts", async () => {
    const { client, calls } = makeClient({
      [`${D}/financialtransaction/TransactionLines`]: paged([
        { ID: "t1", Date: odate("2026-10-12"), GLAccountCode: "613000", AmountDC: 200, EntryNumber: 26600004, JournalCode: "600", Status: 20 },
        { ID: "t2", Date: odate("2026-10-03"), GLAccountCode: "613000", AmountDC: -50.5, EntryNumber: 26600009, JournalCode: "600", Status: 50 },
      ]),
    });
    const mcp = await connect(client);
    await expect(callJson(mcp, "exact_online_list_transaction_lines", { financial_year: 2026 })).rejects.toThrow(/both or neither/);
    const res = await callJson(mcp, "exact_online_list_transaction_lines", { financial_year: 2026, financial_period: 10, gl_account_code: "613000", journal_code: "600" });
    expect(calls[0].query.$filter).toBe("FinancialYear eq 2026 and FinancialPeriod eq 10 and GLAccountCode eq '613000' and JournalCode eq '600'");
    expect(res).toMatchObject({ count: 2, sum_amount_default_currency: 149.5, sum_positive_amounts: 200, sum_negative_amounts: -50.5 });
    expect(res.lines.map((l: any) => l.date)).toEqual(["2026-10-03", "2026-10-12"]);
    await callJson(mcp, "exact_online_list_transaction_lines", { account_id: ACC1 });
    expect(calls[1].query.$filter).toBe(`Date ge datetime'2026-09-16' and Account eq guid'${ACC1}'`);
  });

  it("get_trial_balance aggregates per account and per PCMN class", async () => {
    const { client, calls } = makeClient({
      [`${D}/financial/ReportingBalance`]: paged([
        { GLAccountCode: "613000", GLAccountDescription: "Drukwerk", BalanceType: "W", ReportingPeriod: 1, Amount: 200, AmountDebit: 200, AmountCredit: 0, Count: 2 },
        { GLAccountCode: "613000", GLAccountDescription: "Drukwerk", BalanceType: "W", ReportingPeriod: 2, Amount: 50, AmountDebit: 100, AmountCredit: 50, Count: 3 },
        { GLAccountCode: "700000", GLAccountDescription: "Verkopen", BalanceType: "W", ReportingPeriod: 1, Amount: -1000.55, AmountDebit: 0, AmountCredit: 1000.55, Count: 4 },
      ]),
    });
    const mcp = await connect(client);
    const res = await callJson(mcp, "exact_online_get_trial_balance", { period_from: 1, period_to: 3, balance_type: "profit_loss", code_prefix: "6" });
    expect(calls[0].query.$filter).toBe("ReportingYear eq 2026 and ReportingPeriod ge 1 and ReportingPeriod le 3 and BalanceType eq 'W'");
    expect(res).toMatchObject({ year: 2026, periods_found: [1, 2], rows_read: 3, truncated: false, total_debit: 300, total_credit: 1050.55, account_count: 1 });
    expect(res.accounts).toEqual([{ code: "613000", description: "Drukwerk", balance_type: "W", debit: 300, credit: 50, balance: 250, transactions: 5 }]);
    expect(res.per_class).toEqual([
      { class: "6", name: "Costs", debit: 300, credit: 50, balance: 250 },
      { class: "7", name: "Revenue", debit: 0, credit: 1000.55, balance: -1000.55 },
    ]);
    const slim = await callJson(mcp, "exact_online_get_trial_balance", { year: 2025, include_accounts: false });
    expect(slim.accounts).toBeUndefined();
    expect(calls[1].query.$filter).toBe("ReportingYear eq 2025");
  });

  it("reports truncation on the trial balance instead of presenting partial totals as complete", async () => {
    const rows = Array.from({ length: 130 }, (_, i) => ({ GLAccountCode: String(600000 + i), Amount: 1, AmountDebit: 1, AmountCredit: 0, ReportingPeriod: 1 }));
    const { client } = makeClient({ [`${D}/financial/ReportingBalance`]: paged(rows) });
    const mcp = await connect(client);
    const res = await callJson(mcp, "exact_online_get_trial_balance", { max_rows: 60 });
    expect(res.rows_read).toBe(60);
    expect(res.truncated).toBe(true);
  });

  it("profit and loss overview, bank entries and bank lines", async () => {
    const BANK = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee1";
    const { client, calls } = makeClient({
      [`${D}/read/financial/ProfitLossOverview`]: paged([{ CurrentYear: 2026, CurrentPeriod: 12, CurrencyCode: "EUR", RevenueCurrentYear: 480000, CostsCurrentYear: 410000, ResultCurrentYear: 70000, PreviousYear: 2025 }]),
      [`${D}/financialtransaction/BankEntries`]: paged([
        { EntryID: BANK, EntryNumber: 26200041, JournalCode: "200", FinancialYear: 2026, FinancialPeriod: 11, OpeningBalanceFC: 1000, ClosingBalanceFC: 1500, Status: 50 },
        { EntryID: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee2", EntryNumber: 26200045, JournalCode: "200", FinancialYear: 2026, FinancialPeriod: 12, OpeningBalanceFC: 1500, ClosingBalanceFC: 900, Status: 20 },
      ]),
      [`${D}/financialtransaction/BankEntryLines`]: paged([
        { ID: "b1", EntryID: BANK, Date: odate("2026-11-20"), Description: "+++267/0001/10097+++", AmountFC: 1210, Account: ACC1, AccountName: "Bakkerij Janssens BV", GLAccountCode: "400000" },
        { ID: "b2", EntryID: BANK, Date: odate("2026-11-21"), Description: "Kosten bank", AmountFC: -12.5, GLAccountCode: "656000" },
      ]),
    });
    const mcp = await connect(client);
    const pl = await callJson(mcp, "exact_online_get_profit_loss_overview");
    expect(pl.overview[0]).toMatchObject({ current_year: 2026, result_current_year: 70000, previous_year: 2025 });
    const bank = await callJson(mcp, "exact_online_list_bank_entries", { journal_code: "200" });
    expect(calls[1].query.$filter).toBe("FinancialYear eq 2026 and JournalCode eq '200'");
    expect(bank.bank_entries.map((b: any) => b.entry_number)).toEqual([26200045, 26200041]);
    const lines = await callJson(mcp, "exact_online_list_bank_entry_lines", { entry_id: BANK, only_without_relation: true });
    expect(calls[2].query.$filter).toBe(`EntryID eq guid'${BANK}'`);
    expect(lines).toMatchObject({ lines_read: 2, count: 1, sum_amount: -12.5 });
    expect(lines.lines[0].description).toBe("Kosten bank");
  });

  it("items, VAT codes, journals and financial periods", async () => {
    const { client, calls } = makeClient({
      [`${D}/logistics/Items`]: paged([{ ID: ITEM1, Code: "CONSULT", Description: "Advies per uur", StandardSalesPrice: 100, SalesVatCode: "5  ", IsSalesItem: true, IsStockItem: false }]),
      [`${D}/vat/VATCodes`]: paged([{ ID: "v1", Code: "5  ", Description: "BTW 21%", VATTransactionType: "S", IsBlocked: false }]),
      [`${D}/financial/Journals`]: paged([
        { ID: "j2", Code: "700", Description: "Verkoopboek", Type: 20 },
        { ID: "j1", Code: "200", Description: "Bank", Type: 12, BankAccountIBAN: "BE68539007547034" },
      ]),
      [`${D}/financial/FinancialPeriods`]: paged([
        { FinYear: 2026, FinPeriod: 2, StartDate: odate("2026-02-01"), EndDate: odate("2026-02-28") },
        { FinYear: 2026, FinPeriod: 1, StartDate: odate("2026-01-01"), EndDate: odate("2026-01-31") },
      ]),
    });
    const mcp = await connect(client);
    const items = await callJson(mcp, "exact_online_search_items", { description: "advies", only_sales_items: true });
    expect(calls[0].query.$filter).toBe("substringof('advies',Description) eq true and IsSalesItem eq true");
    expect(items.items[0]).toMatchObject({ id: ITEM1, code: "CONSULT", sales_vat_code: "5", is_stock_item: false });
    const vat = await callJson(mcp, "exact_online_list_vat_codes");
    expect(vat.vat_codes[0]).toMatchObject({ code: "5", description: "BTW 21%", transaction_type: "S" });
    const journals = await callJson(mcp, "exact_online_list_journals");
    expect(journals.journals.map((j: any) => [j.code, j.type])).toEqual([["200", "bank"], ["700", "sales"]]);
    const periods = await callJson(mcp, "exact_online_list_financial_periods", { year: 2026 });
    expect(calls[3].query.$filter).toBe("FinYear eq 2026");
    expect(periods.periods[0]).toEqual({ year: 2026, period: 1, start_date: "2026-01-01", end_date: "2026-01-31" });
  });
});

describe("write tools", () => {
  it("are not callable in read-only mode", async () => {
    const { client, calls } = makeClient({});
    const mcp = await connect(client);
    const res: any = await mcp.callTool({ name: "exact_online_create_account", arguments: { name: "X" } });
    expect(res.isError).toBe(true);
    expect(calls).toHaveLength(0);
  });

  it("create_account posts the documented fields", async () => {
    const { client, calls } = makeClient({
      [`${D}/crm/Accounts`]: ({ body }) => ({ d: { __metadata: {}, ID: ACC1, Code: "              1002", ...body } }),
    });
    const mcp = await connect(client, true);
    const res = await callJson(mcp, "exact_online_create_account", { name: "Garage Peeters", vat_number: "BE 0123.456.789", city: "Leuven", country: "be", is_supplier: true });
    expect(calls[0].method).toBe("POST");
    expect(calls[0].body).toEqual({ Name: "Garage Peeters", Status: "C", IsSupplier: true, VATNumber: "BE0123456789", City: "Leuven", Country: "BE" });
    expect(res).toEqual({ created: "account", id: ACC1, code: "1002", name: "Garage Peeters" });
  });

  it("create_sales_invoice posts header and lines", async () => {
    const { client, calls } = makeClient({
      [`${D}/salesinvoice/SalesInvoices`]: () => ({ d: { InvoiceID: INV1, InvoiceNumber: 26700013, Status: 20, AmountFC: 242 } }),
    });
    const mcp = await connect(client, true);
    const res = await callJson(mcp, "exact_online_create_sales_invoice", {
      customer_id: ACC1,
      journal_code: "700",
      description: "Advies december",
      lines: [{ item_id: ITEM1, quantity: 2, unit_price: 100 }, { item_id: ITEM1 }],
    });
    expect(calls[0].body).toEqual({
      OrderedBy: ACC1,
      Journal: "700",
      Description: "Advies december",
      SalesInvoiceLines: [{ Item: ITEM1, Quantity: 2, UnitPrice: 100 }, { Item: ITEM1, Quantity: 1 }],
    });
    expect(res).toEqual({ created: "sales_invoice", id: INV1, invoice_number: 26700013, status_code: 20, amount_incl_vat: 242 });
  });
});
