import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { describe, expect, it } from "vitest";
import type { PontoClient } from "../src/client.js";
import { createServer, formatOgm, isValidIban, isValidOgm, localDate, ogmDigits } from "../src/tools.js";
import { ACC1, ACC2, BANK, TODAY, account, bank, id, makeClient, paged, reply, tx, type Handler } from "./fake.js";

async function connect(client: PontoClient, allowWrite = false) {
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

const txPath = (acc: string) => `/accounts/${acc}/transactions`;

// synthetic organisation: two accounts at one bank
const acc1Rows = [
  tx(1, ACC1, "2026-12-01", 1210, {
    counterpartName: "Bakkerij Peeters BV",
    counterpartReference: "BE62510007547061",
    remittanceInformation: "090933755493",
    remittanceInformationType: "structured",
  }),
  tx(2, ACC1, "2026-11-28", -450.5, { counterpartName: "Électricité du Nord", counterpartReference: "FR7630006000011234567890189", remittanceInformation: "Factuur 2026-118", remittanceInformationType: "unstructured" }),
  tx(3, ACC1, "2026-11-15", 300, { counterpartName: "Jan Janssens", remittanceInformation: "+++123/4567/89002+++ dank u", remittanceInformationType: "unstructured" }),
  tx(4, ACC1, "2026-10-20", -6000, { counterpartName: "RSZ", remittanceInformation: "Q3 bijdragen" }),
  tx(5, ACC1, "2026-10-05", 80, { counterpartName: "Jan Janssens" }),
];
const acc2Rows = [
  tx(11, ACC2, "2026-11-30", -1000, { counterpartName: "Voorbeeld BV", counterpartReference: "BE68 5390 0754 7034" }),
  tx(12, ACC2, "2026-11-10", 2500, { counterpartName: "Klant NV" }),
];

const org: Record<string, Handler> = {
  "GET /accounts": paged("/accounts", [account(ACC1), account(ACC2, { currentBalance: 250.25, availableBalance: 250.25 })]),
  [`GET /financial-institutions/${BANK}`]: () => ({ data: bank() }),
  [`GET ${txPath(ACC1)}`]: paged(txPath(ACC1), acc1Rows),
  [`GET ${txPath(ACC2)}`]: paged(txPath(ACC2), acc2Rows),
};

describe("tool registry", () => {
  it("is read-only by default", async () => {
    const mcp = await connect(makeClient({}).client);
    const { tools } = await mcp.listTools();
    const names = tools.map((t) => t.name);
    expect(names).toContain("ponto_list_accounts");
    expect(names).not.toContain("ponto_create_payment");
    expect(names).not.toContain("ponto_start_synchronization");
    expect(tools.length).toBeGreaterThanOrEqual(8);
    for (const t of tools) {
      expect(t.name).toMatch(/^ponto_[a-z]+(_[a-z0-9]+)+$/);
      expect(t.description?.startsWith("Writes:")).toBe(false);
      expect(t.description?.length).toBeGreaterThan(60);
      expect(t.annotations?.readOnlyHint).toBe(true);
      expect(t.annotations?.openWorldHint).toBe(true);
    }
  });

  it("exposes write tools only with allowWrite, each starting with 'Writes:'", async () => {
    const mcp = await connect(makeClient({}).client, true);
    const { tools } = await mcp.listTools();
    const writes = tools.filter((t) => t.description?.startsWith("Writes:"));
    expect(writes.map((t) => t.name).sort()).toEqual([
      "ponto_create_bulk_payment",
      "ponto_create_payment",
      "ponto_create_payment_request",
      "ponto_delete_bulk_payment",
      "ponto_delete_payment",
      "ponto_delete_payment_request",
      "ponto_start_synchronization",
    ]);
    for (const t of writes) {
      expect(t.annotations?.readOnlyHint).toBe(false);
      expect(t.annotations?.destructiveHint).toBe(t.name.startsWith("ponto_delete_"));
    }
    for (const name of ["ponto_create_payment", "ponto_create_bulk_payment"]) {
      expect(tools.find((t) => t.name === name)?.description).toMatch(/^Writes: money movement/);
    }
    expect(tools.length).toBeLessThanOrEqual(25);
  });
});

describe("helpers", () => {
  it("validates IBANs and Belgian structured communications", () => {
    expect(isValidIban("BE68 5390 0754 7034")).toBe(true);
    expect(isValidIban("BE68539007547035")).toBe(false);
    expect(ogmDigits("+++090/9337/55493+++")).toBe("090933755493");
    expect(isValidOgm("090933755493")).toBe(true);
    expect(isValidOgm("090933755494")).toBe(false);
    expect(formatOgm("090933755493")).toBe("+++090/9337/55493+++");
    expect(ogmDigits("Factuur 12")).toBeUndefined();
  });

  it("turns bank timestamps into Belgian calendar dates", () => {
    expect(localDate("2026-11-30T23:00:00.000Z")).toBe("2026-12-01"); // midnight in Brussels
    expect(localDate("2026-12-01T00:00:00.000Z")).toBe("2026-12-01");
    expect(localDate(null)).toBeUndefined();
  });
});

describe("accounts", () => {
  it("lists accounts with bank name, balances, totals and days until the authorization expires", async () => {
    const { client, calls } = makeClient(org);
    const out = await callJson(await connect(client), "ponto_list_accounts");
    expect(out.count).toBe(2);
    expect(out.totals_per_currency).toEqual({ EUR: { current_balance: 1250.25, available_balance: 1150.25, accounts: 2 } });
    expect(out.accounts[0]).toMatchObject({
      id: ACC1,
      reference: "BE68539007547034",
      financial_institution: "Voorbeeldbank",
      current_balance: 1000,
      days_until_authorization_expires: 28,
      latest_synchronization: { status: "success", subtype: "accountDetails" },
    });
    // the bank is looked up once for both accounts
    expect(calls.filter((c) => c.path === `/financial-institutions/${BANK}`)).toHaveLength(1);
  });

  it("flags expiring authorizations, failed and stale synchronizations", async () => {
    const failing = account(
      ACC2,
      { authorizationExpirationExpectedAt: "2026-11-25T09:00:00.000Z" },
      {
        synchronizedAt: "2026-11-25T06:00:00.000Z",
        latestSynchronization: {
          id: id(701),
          type: "synchronization",
          attributes: { status: "error", subtype: "accountTransactions", errors: [{ code: "authorizationRevoked", detail: "The authorization for the account has been revoked." }] },
        },
      },
    );
    const { client } = makeClient({ ...org, "GET /accounts": paged("/accounts", [account(ACC1, { authorizationExpirationExpectedAt: "2027-02-20T09:00:00.000Z" }), failing]) });
    const out = await callJson(await connect(client), "ponto_list_account_issues");
    expect(out.accounts_checked).toBe(2);
    expect(out.accounts_with_issues).toBe(1);
    expect(out.accounts[0].id).toBe(ACC2);
    expect(out.accounts[0].issues.join(" ")).toMatch(/expired 7 day\(s\) ago/);
    expect(out.accounts[0].issues.join(" ")).toMatch(/accountTransactions\) failed: authorizationRevoked/);
    expect(out.accounts[0].issues.join(" ")).toMatch(/Not synchronized for \d+ hours/);
  });
});

describe("transactions", () => {
  it("lists transactions of one account and formats the structured communication", async () => {
    const { client } = makeClient(org);
    const out = await callJson(await connect(client), "ponto_list_transactions", { account_id: ACC1 });
    expect(out.count).toBe(5);
    expect(out.truncated).toBe(false);
    expect(out.transactions[0]).toMatchObject({
      id: id(1001),
      account_id: ACC1,
      date: "2026-12-01",
      amount: 1210,
      counterpart_name: "Bakkerij Peeters BV",
      structured_communication: "+++090/9337/55493+++",
    });
  });

  it("filters by date, direction and amount", async () => {
    const { client } = makeClient(org);
    const mcp = await connect(client);
    const nov = await callJson(mcp, "ponto_list_transactions", { account_id: ACC1, from: "2026-11-01", to: "2026-11-30" });
    expect(nov.transactions.map((t: any) => t.id)).toEqual([id(1002), id(1003)]);
    const out = await callJson(mcp, "ponto_list_transactions", { account_id: ACC1, direction: "out", min_amount: 1000 });
    expect(out.transactions.map((t: any) => t.amount)).toEqual([-6000]);
  });

  it("stops reading once a whole page is older than `from`", async () => {
    const rows = Array.from({ length: 300 }, (_, i) => tx(i, ACC1, i < 150 ? "2026-11-20" : "2026-09-01", 10));
    const { client, calls } = makeClient({ [`GET ${txPath(ACC1)}`]: paged(txPath(ACC1), rows) });
    const out = await callJson(await connect(client), "ponto_list_transactions", { account_id: ACC1, from: "2026-11-01", limit: 500 });
    expect(out.matched).toBe(150);
    expect(out.truncated).toBe(false);
    expect(out.scanned).toBe(300);
    expect(calls.filter((c) => c.path === txPath(ACC1))).toHaveLength(3);
  });

  it("says so when it stops at max_scan before the end of the history", async () => {
    const rows = Array.from({ length: 300 }, (_, i) => tx(i, ACC1, "2026-11-20", 10));
    const { client } = makeClient({ [`GET ${txPath(ACC1)}`]: paged(txPath(ACC1), rows) });
    const out = await callJson(await connect(client), "ponto_list_transactions", { account_id: ACC1, from: "2026-11-01", limit: 500, max_scan: 200 });
    expect(out.scanned).toBe(200);
    expect(out.truncated).toBe(true);
    expect(out.note).toMatch(/max_scan/);
  });

  it("searches all accounts by structured communication, text and counterpart account", async () => {
    const { client } = makeClient(org);
    const mcp = await connect(client);
    const byOgm = await callJson(mcp, "ponto_search_transactions", { structured_communication: "+++090/9337/55493+++" });
    expect(byOgm.matched).toBe(1);
    expect(byOgm.structured_communication_valid).toBe(true);
    expect(byOgm.transactions[0].id).toBe(id(1001));
    // also found when the bank delivered it inside free text
    const inText = await callJson(mcp, "ponto_search_transactions", { structured_communication: "123456789002" });
    expect(inText.transactions.map((t: any) => t.id)).toEqual([id(1003)]);
    // accents and case are ignored
    const byText = await callJson(mcp, "ponto_search_transactions", { text: "electricite NORD" });
    expect(byText.transactions.map((t: any) => t.id)).toEqual([id(1002)]);
    const byIban = await callJson(mcp, "ponto_search_transactions", { counterpart_reference: "BE68 5390 0754 7034" });
    expect(byIban.transactions.map((t: any) => t.account_id)).toEqual([ACC2]);
    expect(byIban.accounts).toHaveLength(2);
  });

  it("refuses a search without filters", async () => {
    const mcp = await connect(makeClient(org).client);
    await expect(callJson(mcp, "ponto_search_transactions", {})).rejects.toThrow(/at least one filter/);
  });

  it("summarises cash flow per month with top counterparts and own transfers", async () => {
    const { client } = makeClient(org);
    const out = await callJson(await connect(client), "ponto_summarize_cash_flow", { from: "2026-11-01", to: "2026-12-02" });
    expect(out.totals_per_currency.EUR).toEqual({ money_in: 4010, money_out: 1450.5, net: 2559.5, transactions: 5 });
    expect(Object.keys(out.periods)).toEqual(["2026-11", "2026-12"]);
    expect(out.periods["2026-12"].EUR).toEqual({ money_in: 1210, money_out: 0, net: 1210, transactions: 1 });
    expect(out.top_money_in[0]).toMatchObject({ counterpart: "Klant NV", total: 2500 });
    expect(out.top_money_out[0]).toMatchObject({ counterpart: "Voorbeeld BV", total: 1000, account: "BE68539007547034" });
    expect(out.own_account_transfers).toEqual({ money_in: 0, money_out: 1000, transactions: 1 });
  });

  it("groups cash flow per week starting on Monday", async () => {
    const { client } = makeClient(org);
    const out = await callJson(await connect(client), "ponto_summarize_cash_flow", { from: "2026-11-23", account_ids: [ACC1], group_by: "week" });
    expect(Object.keys(out.periods)).toEqual(["week of 2026-11-23", "week of 2026-11-30"]);
  });

  it("lists pending transactions with their net effect", async () => {
    const path = `/accounts/${ACC1}/pending-transactions`;
    const rows = [tx(50, ACC1, "2026-12-02", -100, { executionDate: null }), tx(51, ACC1, "2026-12-02", 40)];
    const { client } = makeClient({ [`GET ${path}`]: paged(path, rows) });
    const out = await callJson(await connect(client), "ponto_list_pending_transactions", { account_id: ACC1 });
    expect(out.count).toBe(2);
    expect(out.net_per_currency).toEqual({ EUR: -60 });
  });

  it("returns the API error for an unknown transaction", async () => {
    const mcp = await connect(makeClient(org).client);
    await expect(callJson(mcp, "ponto_get_transaction", { account_id: ACC1, transaction_id: id(9999) })).rejects.toThrow(/failed \(404\): resourceNotFound/);
  });
});

describe("banks and synchronizations", () => {
  it("lists banks filtered by name and country", async () => {
    const other = { ...bank({ name: "Andere Bank", country: "NL", paymentsEnabled: false }), id: id(901) };
    const { client } = makeClient({ "GET /financial-institutions": paged("/financial-institutions", [bank(), other]) });
    const mcp = await connect(client);
    const out = await callJson(mcp, "ponto_list_financial_institutions", { country: "be" });
    expect(out.financial_institutions).toHaveLength(1);
    expect(out.financial_institutions[0]).toMatchObject({ name: "Voorbeeldbank", bic: "NBBEBEBB203", payments_enabled: true });
    expect((await callJson(mcp, "ponto_list_financial_institutions", { name: "andere" })).financial_institutions[0].id).toBe(id(901));
  });

  it("maps only documented financial institution attributes", async () => {
    const { client } = makeClient({ [`GET /financial-institutions/${BANK}`]: () => ({ data: bank() }) });
    const mcp = await connect(client);
    const out = await callJson(mcp, "ponto_get_financial_institution", { financial_institution_id: BANK });
    expect(out).toMatchObject({
      status: "stable",
      bulk_payments_enabled: true,
      future_dated_payments_allowed: true,
      payments_product_types: ["sepaCreditTransfer"],
      bulk_payments_product_types: ["sepaCreditTransfer"],
      time_zone: "Europe/Brussels",
    });
    // not in the documented financial institution object
    expect(out).not.toHaveProperty("pending_transactions_available");
  });

  it("reads a synchronization and the transactions it updated", async () => {
    const sync = id(800);
    const { client, calls } = makeClient({
      [`GET /synchronizations/${sync}`]: () => ({
        data: { id: sync, type: "synchronization", attributes: { status: "success", errors: [], subtype: "accountTransactions", resourceId: ACC1, resourceType: "account", createdAt: "2026-12-02T08:00:00.000Z", updatedAt: "2026-12-02T08:00:05.000Z" } },
      }),
      [`GET /synchronizations/${sync}/updated-transactions`]: paged(`/synchronizations/${sync}/updated-transactions`, [acc1Rows[0]]),
      [`GET /synchronizations/${sync}/updated-pending-transactions`]: paged(`/synchronizations/${sync}/updated-pending-transactions`, []),
    });
    const mcp = await connect(client);
    expect(await callJson(mcp, "ponto_get_synchronization", { synchronization_id: sync })).toMatchObject({ status: "success", account_id: ACC1 });
    const updates = await callJson(mcp, "ponto_list_synchronization_updates", { synchronization_id: sync });
    expect(updates.transactions[0]).toMatchObject({ id: id(1001), account_id: ACC1 });
    await callJson(mcp, "ponto_list_synchronization_updates", { synchronization_id: sync, pending: true });
    expect(calls.at(-1)?.path).toBe(`/synchronizations/${sync}/updated-pending-transactions`);
  });

  it("reports the scopes of the integration", async () => {
    const mcp = await connect(makeClient({}).client);
    expect(await callJson(mcp, "ponto_get_integration_scope")).toEqual({ scopes: ["ai", "pi"], account_information: true, payment_initiation: true, write_tools_enabled: false });
  });
});

describe("write tools", () => {
  it("starts a synchronization with the customer's IP address", async () => {
    const { client, calls } = makeClient({
      "POST /synchronizations": ({ body }) => ({ data: { id: id(801), type: "synchronization", attributes: { ...body.data.attributes, status: "pending", errors: [] } } }),
    });
    const out = await callJson(await connect(client, true), "ponto_start_synchronization", { account_id: ACC1, subtype: "accountTransactions", customer_ip_address: "203.0.113.7" });
    expect(out).toMatchObject({ id: id(801), status: "pending", subtype: "accountTransactions", account_id: ACC1 });
    expect(calls.at(-1)?.body).toEqual({
      data: { type: "synchronization", attributes: { resourceType: "account", resourceId: ACC1, subtype: "accountTransactions", customerIpAddress: "203.0.113.7" } },
    });
  });

  it("creates a payment with the documented payload and returns it unsigned", async () => {
    const { client, calls } = makeClient({
      [`POST /accounts/${ACC1}/payments`]: ({ body }) => ({
        data: { id: id(600), type: "payment", attributes: { status: "unsigned", ...body.data.attributes }, links: { redirect: "https://authorize.myponto.com/example" } },
      }),
    });
    const out = await callJson(await connect(client, true), "ponto_create_payment", {
      account_id: ACC1,
      amount: 59,
      creditor_name: "Alex Creditor",
      creditor_iban: "BE71 0961 2345 6769",
      remittance_information: "+++090/9337/55493+++",
      remittance_information_type: "structured",
      requested_execution_date: "2026-12-10",
      redirect_uri: "https://example.com/done",
    });
    expect(calls.at(-1)?.body).toEqual({
      data: {
        type: "payment",
        attributes: {
          currency: "EUR",
          amount: 59,
          creditorName: "Alex Creditor",
          creditorAccountReference: "BE71096123456769",
          creditorAccountReferenceType: "IBAN",
          remittanceInformation: "090933755493",
          remittanceInformationType: "structured",
          requestedExecutionDate: "2026-12-10",
          redirectUri: "https://example.com/done",
        },
      },
    });
    expect(out).toMatchObject({ id: id(600), status: "unsigned", redirect_link: "https://authorize.myponto.com/example" });
    expect(out.next_step).toMatch(/sign/);
  });

  it("rejects a bad IBAN, a bad structured communication and unsupported characters before calling Ponto", async () => {
    const { client, calls } = makeClient({});
    const mcp = await connect(client, true);
    const base = { account_id: ACC1, amount: 10, creditor_name: "Alex Creditor", creditor_iban: "BE71096123456769" };
    await expect(callJson(mcp, "ponto_create_payment", { ...base, creditor_iban: "BE71096123456760" })).rejects.toThrow(/not a valid IBAN/);
    await expect(callJson(mcp, "ponto_create_payment", { ...base, remittance_information: "090933755494", remittance_information_type: "structured" })).rejects.toThrow(/structured communication/);
    await expect(callJson(mcp, "ponto_create_payment", { ...base, creditor_name: "Café Noël" })).rejects.toThrow();
    expect(calls.filter((c) => c.method === "POST" && c.path !== "/oauth2/token")).toHaveLength(0);
  });

  it("creates a bulk payment and reports the total", async () => {
    const { client, calls } = makeClient({
      [`POST /accounts/${ACC1}/bulk-payments`]: ({ body }) => ({
        data: { id: id(601), type: "bulkPayment", attributes: { status: "unsigned", reference: body.data.attributes.reference, batchBookingPreferred: true } },
      }),
    });
    const out = await callJson(await connect(client, true), "ponto_create_bulk_payment", {
      account_id: ACC1,
      reference: "Leveranciers week 49",
      batch_booking_preferred: true,
      payments: [
        { amount: 59, creditor_name: "Alex Creditor", creditor_iban: "BE71096123456769", remittance_information: "payment 1" },
        { amount: 25.5, creditor_name: "Pat Smith", creditor_iban: "BE68539007547034", creditor_bic: "NBBEBEBB203" },
      ],
    });
    expect(out).toMatchObject({ id: id(601), status: "unsigned", payments_sent: 2, total_amount: 84.5 });
    const sent = calls.at(-1)?.body.data;
    expect(sent.type).toBe("bulkPayment");
    expect(sent.attributes.payments[1]).toEqual({
      currency: "EUR",
      amount: 25.5,
      creditorName: "Pat Smith",
      creditorAccountReference: "BE68539007547034",
      creditorAccountReferenceType: "IBAN",
      creditorAgent: "NBBEBEBB203",
      creditorAgentType: "BIC",
    });
  });

  it("creates, reads and deletes a payment request", async () => {
    const pr = id(602);
    const data = { id: pr, type: "paymentRequest", attributes: { currency: "EUR", amount: 59, signedAt: null, closedAt: null, signingUri: "https://pay.myponto.com/example" } };
    const { client, calls } = makeClient({
      [`POST /accounts/${ACC1}/payment-requests`]: () => ({ data }),
      [`GET /accounts/${ACC1}/payment-requests/${pr}`]: () => ({ data }),
      [`DELETE /accounts/${ACC1}/payment-requests/${pr}`]: () => ({ data: { id: pr, type: "paymentRequest" } }),
    });
    const mcp = await connect(client, true);
    const created = await callJson(mcp, "ponto_create_payment_request", { account_id: ACC1, amount: 59, remittance_information: "Factuur 2026-120" });
    expect(created.signingUri).toBe("https://pay.myponto.com/example");
    expect(calls.at(-1)?.body.data).toEqual({ type: "paymentRequest", attributes: { amount: 59, remittanceInformation: "Factuur 2026-120", remittanceInformationType: "unstructured" } });
    expect((await callJson(mcp, "ponto_get_payment_request", { account_id: ACC1, payment_request_id: pr })).amount).toBe(59);
    expect(await callJson(mcp, "ponto_delete_payment_request", { account_id: ACC1, payment_request_id: pr })).toEqual({ deleted: { id: pr, type: "paymentRequest" } });
    expect(calls.at(-1)?.method).toBe("DELETE");
  });

  it("passes Ponto's refusal through with the status", async () => {
    const { client } = makeClient({
      [`POST /accounts/${ACC1}/payments`]: () => reply(403, { errors: [{ code: "forbidden", detail: "The integration has no payment initiation scope." }] }),
    });
    const mcp = await connect(client, true);
    await expect(callJson(mcp, "ponto_create_payment", { account_id: ACC1, amount: 1, creditor_name: "A", creditor_iban: "BE71096123456769" })).rejects.toThrow(
      /failed \(403\): forbidden: The integration has no payment initiation scope\./,
    );
  });
});
