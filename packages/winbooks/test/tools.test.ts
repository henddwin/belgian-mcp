import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { describe, expect, it } from "vitest";
import type { WinbooksClient } from "../src/client.js";
import { createServer } from "../src/tools.js";
import { FOLDER, criteriaRoute, getRoute, makeClient } from "./fake.js";

const TODAY = "2026-12-15";

async function connect(client: WinbooksClient, allowWrite = false) {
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

/** "/Date(ms)/" for a calendar day at midnight UTC */
const msDate = (d: string) => `/Date(${Date.parse(`${d}T00:00:00Z`)})/`;
const conditionsOf = (call: any) => call.body.Conditions.map((c: any) => [c.PropertyName, c.Operator, ...c.Values]);

describe("tool registry", () => {
  it("is read-only by default", async () => {
    const mcp = await connect(makeClient({}).client);
    const { tools } = await mcp.listTools();
    const names = tools.map((t) => t.name);
    expect(names).toContain("winbooks_list_customers");
    expect(names).not.toContain("winbooks_create_customer");
    expect(tools.length).toBeGreaterThanOrEqual(8);
    for (const t of tools) {
      expect(t.name).toMatch(/^winbooks_[a-z]+(_[a-z0-9]+)+$/);
      expect(t.description?.startsWith("Writes:")).toBe(false);
      expect(t.description!.length).toBeGreaterThan(60);
      expect(t.annotations?.readOnlyHint).toBe(true);
    }
  });

  it("exposes write tools only with allowWrite, each starting with 'Writes:'", async () => {
    const mcp = await connect(makeClient({}).client, true);
    const { tools } = await mcp.listTools();
    const writes = tools.filter((t) => t.description?.startsWith("Writes:"));
    expect(writes.map((t) => t.name)).toEqual(["winbooks_create_customer"]);
    for (const t of writes) expect(t.annotations?.readOnlyHint).toBe(false);
    for (const t of tools.filter((t) => !t.description?.startsWith("Writes:"))) expect(t.annotations?.readOnlyHint).toBe(true);
  });
});

describe("customers", () => {
  it("searches by name through the third party and hides hidden customers", async () => {
    const { client, calls } = makeClient({
      [criteriaRoute("Customers")]: () => [
        {
          Id: "c-1",
          Code: "BEBOP",
          VatApplicable: 1,
          IsLocked: false,
          IsHidden: false,
          VatCode: "21",
          PayCodeCode: "30",
          GLAccountCentralCode: "400000",
          Third: { Code: "BEBOP", Name: "Bebop Bikes NV", VatNumber: "0000000196", WebSite: "www.example.test" },
        },
      ],
    });
    const out = await callJson(await connect(client), "winbooks_list_customers", { search: "bebop" });
    expect(out).toEqual({
      count: 1,
      truncated: false,
      customers: [
        { code: "BEBOP", name: "Bebop Bikes NV", vat_number: "0000000196", website: "www.example.test", vat_applicable: "subject", vat_code: "21", pay_code: "30", central_account: "400000", id: "c-1" },
      ],
    });
    const call = calls[0];
    expect(call.query).toEqual({ maxLevel: "2" });
    expect(call.body.EntityType).toBe("Winbooks.TORM.OM.Customer, Winbooks.TORM.OM");
    expect(call.body.Association.third).toMatchObject({ Type: "Winbooks.TORM.OM.Third, Winbooks.TORM.OM", RightProperty: "Third_Id", JoinType: 1 });
    expect(conditionsOf(call)).toEqual([
      ["third.Name", 16, "%bebop%"],
      ["IsHidden", 0, false],
    ]);
    expect(call.body.MaxResult).toBe(51);
  });

  it("marks a list as truncated when more rows exist than the limit", async () => {
    const { client } = makeClient({ [criteriaRoute("Suppliers")]: () => [{ Code: "A" }, { Code: "B" }, { Code: "C" }] });
    const out = await callJson(await connect(client), "winbooks_list_suppliers", { limit: 2 });
    expect(out).toMatchObject({ count: 2, truncated: true, suppliers: [{ code: "A" }, { code: "B" }] });
  });

  it("gets one customer by code in another folder and drops audit fields", async () => {
    const { client, calls } = makeClient({
      [getRoute("Customer", "SARA", "OTHER")]: () => ({ Code: "SARA", Version: 3, Created: msDate("2020-01-01"), Memo: null, Third: { Name: "Sara BV", ModifiedBy: "u" } }),
    });
    const out = await callJson(await connect(client), "winbooks_get_customer", { code: "SARA", folder: "OTHER" });
    expect(out).toEqual({ Code: "SARA", Third: { Name: "Sara BV" } });
    expect(calls[0].query).toEqual({ maxLevel: "3" });
  });
});

describe("ledger", () => {
  it("lists entries of a journal in a date range", async () => {
    const { client, calls } = makeClient({
      [criteriaRoute("GLTransHeaders")]: () => [
        { Id: "h-1", JournalCode: "VERKP", DocNumber: 9, BookDate: msDate("2026-03-15"), DueDate: msDate("2026-04-14"), PaymentStatus: 2, IsTemp: false, IsDoc: true, Memo: "" },
      ],
    });
    const out = await callJson(await connect(client), "winbooks_list_entries", { journal_code: "VERKP", date_from: "2026-03-01", date_to: "2026-03-31" });
    expect(out.entries).toEqual([
      { id: "h-1", journal: "VERKP", doc_number: 9, book_date: "2026-03-15", due_date: "2026-04-14", payment_status: "approved", has_attachment: true },
    ]);
    expect(conditionsOf(calls[0])).toEqual([
      ["jnl.Code", 0, "VERKP"],
      ["BookDate", 3, "2026-03-01T00:00:00"],
      ["BookDate", 14, "2026-03-31T23:59:59"],
    ]);
    expect(calls[0].body.Orders).toEqual([{ PropertyName: "BookDate", Alias: null, Projections: null, Ascending: false }]);
  });

  it("reads the history of an account the documented way (id lookup, then projected rows)", async () => {
    const { client, calls } = makeClient({
      [criteriaRoute("GLAccounts")]: () => ["acc-604000"],
      // row shape of the documented sample: values in the order of the ProjectionsList
      [criteriaRoute("GLTranss")]: () => [
        [msDate("2026-03-10"), "SINV", 1, "Mar 2026", 140, "Wheel", null, null, "EDDYMERCKX"],
        [msDate("2026-03-12"), "SINV", 2, "Mar 2026", 200, "Frame", null, null, "EDDYMERCKX"],
        [msDate("2026-03-20"), "SINV", 3, "Mar 2026", -40, "Credit note", null, null, "EDDYMERCKX"],
      ],
    });
    const out = await callJson(await connect(client), "winbooks_list_account_transactions", { account_code: "604000", date_from: "2026-01-01" });
    expect(out.totals).toEqual({ debit: 340, credit: 40, balance: 300 });
    expect(out.transactions[0]).toEqual({ book_date: "2026-03-10", journal: "SINV", doc_number: 1, period: "Mar 2026", amount: 140, comment: "Wheel", supplier: "EDDYMERCKX" });
    expect(conditionsOf(calls[0])).toEqual([["Code", 0, "604000"]]);
    const tx = calls[1];
    expect(conditionsOf(tx)).toEqual([
      ["GLAccount_Id", 0, "acc-604000"],
      ["header.BookDate", 3, "2026-01-01T00:00:00"],
    ]);
    expect(tx.body.ProjectionsList.map((p: any) => p.PropertyName)).toEqual([
      "header.BookDate", "jnl.Code", "header.DocNumber", "period.Name", "Amount", "CommentBooking", "CommentExternal", "cust.Code", "sup.Code",
    ]);
    expect(tx.body.Association.sup.JoinType).toBe(2);
    expect(tx.body.Association.jnl.OwnerAlias).toBe("header");
  });

  it("says so when the account does not exist", async () => {
    const { client } = makeClient({ [criteriaRoute("GLAccounts")]: () => [] });
    const mcp = await connect(client);
    const res: any = await mcp.callTool({ name: "winbooks_list_account_transactions", arguments: { account_code: "999999" } });
    expect(res.isError).toBe(true);
    expect(res.content[0].text).toContain(`No general ledger account with code 999999 in folder ${FOLDER}`);
  });
});

describe("open items", () => {
  it("lists unmatched customer lines with days overdue and totals per customer", async () => {
    const { client, calls } = makeClient({
      [criteriaRoute("GLTranss")]: () => [
        ["BEBOP", msDate("2026-10-01"), "VERKP", 12, "Oct 2026", 1210, "Invoice 12", null, msDate("2026-10-31")],
        ["BEBOP", msDate("2026-12-01"), "VERKP", 30, "Dec 2026", 605, "Invoice 30", null, msDate("2026-12-31")],
        ["SARA", msDate("2026-11-10"), "VERKP", 20, "Nov 2026", -121, "Credit note 20", null, msDate("2026-11-10")],
      ],
    });
    const out = await callJson(await connect(client), "winbooks_list_open_items", { kind: "customer" });
    expect(out.as_of).toBe(TODAY);
    expect(out.total_open).toBe(1694);
    expect(out.per_party).toEqual({ BEBOP: { open: 1815, overdue: 1210, items: 2 }, SARA: { open: -121, overdue: -121, items: 1 } });
    expect(out.items[0]).toEqual({ party: "BEBOP", book_date: "2026-10-01", journal: "VERKP", doc_number: 12, period: "Oct 2026", amount: 1210, comment: "Invoice 12", due_date: "2026-10-31", days_overdue: 45 });
    expect(out.items[1].days_overdue).toBeUndefined();
    expect(calls[0].body.Conditions).toEqual([
      // only lines on the customer's central account, not the revenue and VAT lines that also carry Customer_Id
      { Operator: 1, PropertyName: "GLAccount_Id", OtherPropertyName: "party.GLAccount2_Id", Values: [] },
      // unmatched = GLMatch_Id null or the empty GUID
      {
        Operator: 19,
        PropertyName: "",
        OtherPropertyName: "",
        Values: [
          { Operator: 10, PropertyName: "GLMatch_Id", OtherPropertyName: "", Values: [] },
          { Operator: 0, PropertyName: "GLMatch_Id", OtherPropertyName: "", Values: ["00000000-0000-0000-0000-000000000000"] },
        ],
      },
    ]);
    expect(calls[0].body.Association.party).toMatchObject({ Type: "Winbooks.TORM.OM.Customer, Winbooks.TORM.OM", RightProperty: "Customer_Id", JoinType: 1 });
  });

  it("joins the supplier for payables and filters on its code", async () => {
    const { client, calls } = makeClient({ [criteriaRoute("GLTranss")]: () => [] });
    const out = await callJson(await connect(client), "winbooks_list_open_items", { kind: "supplier", code: "EDDYMERCKX" });
    expect(out).toMatchObject({ count: 0, total_open: 0, items: [] });
    expect(calls[0].body.Association.party.RightProperty).toBe("Supplier_Id");
    expect(calls[0].body.Conditions.map((c: any) => [c.PropertyName, c.Operator])).toEqual([["party.Code", 0], ["GLAccount_Id", 1], ["", 19]]);
  });

  it("shows matched and unmatched lines in a party statement", async () => {
    const { client, calls } = makeClient({
      [criteriaRoute("GLTranss")]: () => [
        [msDate("2026-01-10"), "VERKP", 1, "Jan 2026", 121, "Invoice 1", null, msDate("2026-02-09"), "match-1"],
        [msDate("2026-02-05"), "BANK", 4, "Feb 2026", -121, "Payment", null, null, "match-1"],
        [msDate("2026-03-10"), "VERKP", 7, "Mar 2026", 242, "Invoice 7", null, msDate("2026-04-09"), null],
        // unset foreign keys come back as the empty GUID in the documented samples
        [msDate("2026-03-20"), "VERKP", 8, "Mar 2026", 100, "Invoice 8", null, msDate("2026-04-19"), "00000000-0000-0000-0000-000000000000"],
      ],
    });
    const out = await callJson(await connect(client), "winbooks_list_party_transactions", { kind: "customer", code: "BEBOP" });
    expect(out.totals).toEqual({ debit: 463, credit: 121, balance: 342 });
    expect(out.transactions.map((t: any) => t.matched)).toEqual([true, true, false, false]);
    expect(calls[0].body.Conditions[1]).toEqual({ Operator: 1, PropertyName: "GLAccount_Id", OtherPropertyName: "party.GLAccount2_Id", Values: [] });
    expect(out.transactions[0].match_id).toBeUndefined();
  });
});

describe("documents and generic access", () => {
  it("lists invoicing documents of a customer", async () => {
    const { client, calls } = makeClient({
      // header fields from the documented DocumentHeader sample
      [criteriaRoute("DocumentHeaders")]: () => [
        { Id: "d-1", JournalLogCode: "ORDER", Number: 2018004, Date: msDate("2026-03-14"), DueDate: msDate("2026-03-21"), CustomerCode: "BEBOP", CurrencyCode: "EUR", PayCodeCode: "7", TotalBase: 500, TotalVat: 102.38, TotalToPay: 602.38, IsVatIncluded: false },
      ],
    });
    const out = await callJson(await connect(client), "winbooks_list_documents", { customer_code: "BEBOP" });
    expect(out.documents).toEqual([
      { id: "d-1", journal: "ORDER", number: 2018004, date: "2026-03-14", due_date: "2026-03-21", customer: "BEBOP", currency: "EUR", pay_code: "7", total_excl_vat: 500, total_vat: 102.38, total_to_pay: 602.38 },
    ]);
    expect(calls[0].body.EntityType).toBe("Winbooks.TORM.OM.Logistics.DocumentHeader, Winbooks.TORM.OM");
    expect(conditionsOf(calls[0])).toEqual([["cust.Code", 0, "BEBOP"]]);
  });

  it("runs a free criteria query and names the selected columns", async () => {
    const { client, calls } = makeClient({ [criteriaRoute("BookPeriods")]: () => [["Mar 2026", 3]] });
    const out = await callJson(await connect(client), "winbooks_query_records", {
      entity: "BookPeriod",
      namespace: "Accounting",
      conditions: [
        { property: "RelatedYear", operator: "eq", value: 2026 },
        { property: "Number", operator: "in", values: [3, 4] },
      ],
      select: ["Name", "Number"],
      order_by: [{ property: "Number" }],
    });
    expect(out.results).toEqual([{ Name: "Mar 2026", Number: 3 }]);
    expect(calls[0].body.EntityType).toBe("Winbooks.TORM.OM.Accounting.BookPeriod, Winbooks.TORM.OM");
    expect(conditionsOf(calls[0])).toEqual([["RelatedYear", 0, 2026], ["Number", 7, 3, 4]]);
  });

  it("gets any record by code", async () => {
    const { client, calls } = makeClient({ [getRoute("Vat", "21")]: () => ({ Id: "v-21", Code: "21" }) });
    expect(await callJson(await connect(client), "winbooks_get_record", { entity: "Vat", code_or_id: "21" })).toEqual({ Id: "v-21", Code: "21" });
    expect(calls[0].query).toEqual({ maxLevel: "1" });
  });

  it("passes upstream errors through as tool errors", async () => {
    const { client } = makeClient({});
    const res: any = await (await connect(client)).callTool({ name: "winbooks_get_gl_account", arguments: { code: "123" } });
    expect(res.isError).toBe(true);
    expect(res.content[0].text).toMatch(/failed \(404\)/);
  });
});

describe("write tools", () => {
  const createRoute = `POST /app/Customer/WB6/Folder/${FOLDER}`;

  it("creates a customer with the documented friendly-code body", async () => {
    const { client, calls } = makeClient({
      [criteriaRoute("Customers")]: () => [],
      [createRoute]: () => ({ Href: `https://rapi.example.test/app/Customer/WB6/Folder/${FOLDER}` }),
    });
    const out = await callJson(await connect(client, true), "winbooks_create_customer", {
      code: "WB6",
      name: "Customer WB6",
      vat_number: "0000000394",
      vat_country_code: "BE",
      vat_applicable: "subject",
      address: "330 Lemonierlaan (WB6)",
      zip: "2000",
      town: "Antwerpen",
      country_code: "BE",
      phone: "+3223456789",
      civility_code: "NV",
      language_code: "en",
      currency_code: "EUR",
      vat_code: "21",
      category_code: "EU",
      default_account_code: "700000",
      central_account_code: "400000",
      pay_code: "30",
    });
    expect(out).toEqual({ created: "WB6", href: `https://rapi.example.test/app/Customer/WB6/Folder/${FOLDER}` });
    // the sample body from "Examples using the Rest API with Customer" (version >= 2.5)
    expect(calls[1].body).toEqual({
      $type: "Winbooks.TORM.OM.Customer, Winbooks.TORM.OM",
      TotalLevel: 5,
      Code: "WB6",
      VatApplicable: 1,
      Third: {
        $type: "Winbooks.TORM.OM.Third, Winbooks.TORM.OM",
        TotalLevel: 4,
        Code: "WB6",
        Name: "Customer WB6",
        VatNumber: "0000000394",
        Addresses: [
          {
            $type: "Winbooks.TORM.OM.Third_Address, Winbooks.TORM.OM",
            TotalLevel: 3,
            IsDelivering: true,
            IsDeliveringDefault: true,
            IsPosting: true,
            IsPostingDefault: true,
            IsInvoicing: true,
            IsInvoicingDefault: true,
            Index: 0,
            Address: { $type: "Winbooks.TORM.OM.Address, Winbooks.TORM.OM", TotalLevel: 2, Address1: "330 Lemonierlaan (WB6)", Town: "Antwerpen", Zip: "2000", PhoneNo: "+3223456789", CountryCode: "BE" },
          },
        ],
        CivilityCode: "NV",
        VatCountryCode: "BE",
        LanguageCode: "en",
        CurrencyCode: "EUR",
      },
      VatCode: "21",
      CategoryCode: "EU",
      GLAccountDefaultCode: "700000",
      GLAccountCentralCode: "400000",
      PayCodeCode: "30",
    });
  });

  it("refuses to overwrite an existing customer", async () => {
    const { client, calls } = makeClient({ [criteriaRoute("Customers")]: () => ["c961989a-afb3-4c2e-aba0-a8b3008e9942"] });
    const res: any = await (await connect(client, true)).callTool({ name: "winbooks_create_customer", arguments: { code: "WB6", name: "Again" } });
    expect(res.isError).toBe(true);
    expect(res.content[0].text).toContain("already exists");
    expect(calls).toHaveLength(1);
  });

  it("is not callable in read-only mode", async () => {
    const res: any = await (await connect(makeClient({}).client)).callTool({ name: "winbooks_create_customer", arguments: { code: "X", name: "Y" } });
    expect(res.isError).toBe(true);
  });
});
