import { describe, expect, it } from "vitest";
import { normalizeMandate, normalizeMandateEvent } from "../src/tools.js";
import { callJson, connect, fixture, form, makeTwikey, mockFetch } from "./helpers.js";

const read = async (routes: Parameters<typeof mockFetch>[0], extra = {}) => {
  const fx = mockFetch(routes);
  return { fx, client: await connect(makeTwikey(fx.impl, extra)) };
};
/** The one request that is not the login. */
const sent = (fx: ReturnType<typeof mockFetch>) => fx.requests.filter((r) => !(r.method === "POST" && r.path === "/creditor"));

describe("read tools", () => {
  it("twikey_check_connection returns the merchant id and the environment", async () => {
    const { fx, client } = await read({});
    const r = await callJson(client, "twikey_check_connection");
    expect(r.data).toMatchObject({ connected: true, merchantId: "1234", environment: "beta (test)", writesEnabled: false, feedsEnabled: false });
    expect(fx.calls()).toEqual(["POST /creditor"]);
  });

  it("twikey_search_mandates sends the documented query parameters", async () => {
    const { fx, client } = await read({ "GET /creditor/mandate/query": () => ({ fixture: "mandate-query", headers: { "X-Rate-Limit-Remaining": "9" } }) });
    const r = await callJson(client, "twikey_search_mandates", { iban: "BE21 7988 5749 7403", customer_number: "c1", state: "SIGNED", page: 0 });
    const q = sent(fx)[0].query;
    expect(Object.fromEntries(q)).toEqual({ customerNumber: "c1", iban: "BE21798857497403", state: "SIGNED", page: "0" });
    expect(r.data.returned).toBe(2);
    expect(r.data.mandates[1]).toMatchObject({ mandateNumber: "MNDT456", suspended: true, iban: "BE21798857497403" });
    expect(r.data.rateLimit).toEqual({ remainingThisMinute: 9 });
  });

  it("twikey_search_mandates needs a search key", async () => {
    const { fx, client } = await read({});
    const r = await callJson(client, "twikey_search_mandates", { state: "SIGNED" });
    expect(r.isError).toBe(true);
    expect(fx.requests).toHaveLength(0);
  });

  it("twikey_get_mandate flattens the Mndt object and reads the state headers", async () => {
    const { fx, client } = await read({
      "GET /creditor/mandate/detail": () => ({ fixture: "mandate-detail", headers: { "X-STATE": "SIGNED", "X-COLLECTABLE": "true" } }),
    });
    const r = await callJson(client, "twikey_get_mandate", { mandate_number: "MNDT8380", include_unsigned: true });
    expect(Object.fromEntries(sent(fx)[0].query)).toEqual({ mndtId: "MNDT8380", force: "true" });
    expect(r.data).toMatchObject({
      state: "SIGNED",
      collectable: true,
      mandateNumber: "MNDT8380",
      type: "CORE",
      iban: "BE31798258915655",
      bic: "GKCCBEBB",
      contract: "Terms and Conditions",
      debtor: { name: "Luke Devon", city: "Gent", email: "debtor@example.com", customerNumber: "custNumber001" },
    });
    expect(r.data.attributes).toMatchObject({ licenseplate: "1-AAA-001", TemplateId: 2223, "SignerMethod#0": "print" });
  });

  it("twikey_list_transactions asks for collection, lastupdate and link, and totals per state", async () => {
    const { fx, client } = await read({ "GET /creditor/transaction/detail": "transaction-detail" });
    const r = await callJson(client, "twikey_list_transactions", { mandate_number: "MNDT123", state: "UNPAID" });
    const q = sent(fx)[0].query;
    expect(q.get("mndtId")).toBe("MNDT123");
    expect(q.get("state")).toBe("UNPAID");
    expect(q.getAll("include")).toEqual(["collection", "lastupdate", "link"]);
    expect(r.data.returned).toBe(2);
    expect(r.data.byState).toEqual({ ERROR: { count: 1, amount: 22 }, OPEN: { count: 1, amount: 10 } });
    expect(r.data.transactions[0]).toMatchObject({ bkerror: "AC04", final: true });
  });

  it("twikey_export_transactions returns the next id from _links.next", async () => {
    const { fx, client } = await read({ "GET /creditor/transaction/query": "transaction-query" });
    const r = await callJson(client, "twikey_export_transactions", { from_id: 4692115 });
    expect(Object.fromEntries(sent(fx)[0].query)).toEqual({ fromId: "4692115" });
    expect(r.data.next_from_id).toBe(4692119);
    expect(r.data.byState).toEqual({ PAID: { count: 2, amount: 1472 } });
  });

  it("twikey_get_invoice accepts a number or a UUID and encodes it in the path", async () => {
    const { fx, client } = await read({ "GET /creditor/invoice/INV%2F2026%2F001": "invoice" });
    const r = await callJson(client, "twikey_get_invoice", { invoice: "INV/2026/001" });
    expect(r.isError).toBe(false);
    expect(sent(fx)[0].url).toContain("https://api.beta.twikey.com/creditor/invoice/INV%2F2026%2F001?include=lastpayment&include=meta&include=customer");
    expect(r.data.invoice).toMatchObject({ state: "PAID", amount: 1.8 });
  });

  it("twikey_get_payment_link looks up by id, reference or transaction", async () => {
    const { fx, client } = await read({ "GET /creditor/payment/link": "payment-link" });
    const r = await callJson(client, "twikey_get_payment_link", { transaction_id: "255733" });
    const q = sent(fx)[0].query;
    expect(q.get("tx")).toBe("255733");
    expect(q.getAll("include")).toEqual(["meta", "refunds"]);
    expect(r.data.paymentLinks).toEqual([{ id: 1, amount: 55.66, msg: "Test", ref: "My Ref", state: "paid" }]);
    expect((await callJson(client, "twikey_get_payment_link", {})).isError).toBe(true);
  });

  it("twikey_get_customer returns the customer", async () => {
    const { client } = await read({ "GET /creditor/customer/customer123": "customer" });
    const r = await callJson(client, "twikey_get_customer", { customer_number: "customer123" });
    expect(r.data.customer).toMatchObject({ vatno: "BE0899784660", peppol: "9925:BE0899784660", delivery: "peppol" });
  });

  it("twikey_list_subscriptions and twikey_get_subscription", async () => {
    const { fx, client } = await read({
      "GET /creditor/subscription/query": "subscription-query",
      "GET /creditor/subscription/MNDT123/MyRef": "subscription",
    });
    const list = await callJson(client, "twikey_list_subscriptions", { customer_number: "123", state: "active" });
    expect(Object.fromEntries(sent(fx)[0].query)).toEqual({ customerNumber: "123", state: "active" });
    expect(list.data.subscriptions[0]).toMatchObject({ recurrence: "1m", next: "2022-12-01" });
    const one = await callJson(client, "twikey_get_subscription", { mandate_number: "MNDT123", reference: "MyRef" });
    expect(one.data.subscription).toMatchObject({ state: "active", amount: 12 });
  });

  it("twikey_list_collections maps the filters and adds a total", async () => {
    const { fx, client } = await read({ "GET /creditor/collect/query": "collect-query" });
    const r = await callJson(client, "twikey_list_collections", { requested_collection_date: "2024-05-06", template_id: 1234, status: "sent" });
    expect(Object.fromEntries(sent(fx)[0].query)).toEqual({ status: "sent", reqcolldt: "2024-05-06", ct: "1234" });
    expect(r.data).toMatchObject({ returned: 2, totalAmount: 600 });
  });
});

describe("feed tools (TWIKEY_ENABLE_FEEDS=1)", () => {
  it("are not callable when feeds are off", async () => {
    const { fx, client } = await read({ "GET /creditor/transaction": "transaction-feed" });
    const r = await callJson(client, "twikey_read_transaction_feed");
    expect(r.isError).toBe(true);
    expect(fx.requests).toHaveLength(0);
  });

  it("twikey_read_mandate_feed labels signed, updated and cancelled events", async () => {
    const { fx, client } = await read(
      { "GET /creditor/mandate": () => ({ fixture: "mandate-feed", headers: { "X-LAST": "1005" } }) },
      { enableFeeds: true },
    );
    const r = await callJson(client, "twikey_read_mandate_feed", { resume_after: "1000", types: ["CORE", "B2B"] });
    const req = sent(fx)[0];
    expect(req.headers["X-RESUME-AFTER"]).toBe("1000");
    expect(req.headers["X-TYPES"]).toBe("CORE,B2B");
    expect(req.query.getAll("include")).toEqual(["mandate", "person", "signature", "plan", "cancelled_mandate"]);
    expect(r.data.events.map((e: any) => [e.event, e.mandateNumber, e.reason])).toEqual([
      ["signed", "CF2491", null],
      ["updated", "CF2498", "uncollectable|user"],
      ["cancelled", "CF2506", "Custom cancel reason"],
    ]);
    expect(r.data.events[0].mandate.debtor.name).toBe("John Doe");
    expect(r.data.events[2].mandate).toBeNull();
    expect(r.data).toMatchObject({ returned: 3, last: "1005", more: true });
  });

  it("twikey_read_transaction_feed sends no resume header by default and reports an empty feed", async () => {
    const { fx, client } = await read(
      { "GET /creditor/transaction": (_r, n) => (n === 1 ? { fixture: "transaction-feed" } : { body: '{"Entries":[]}' }) },
      { enableFeeds: true },
    );
    const first = await callJson(client, "twikey_read_transaction_feed");
    expect(sent(fx)[0].headers["X-RESUME-AFTER"]).toBeUndefined();
    expect(first.data.transactions[0]).toMatchObject({ state: "ERROR", bkerror: "AM04", collection: 9314 });
    expect(first.data.byState).toEqual({ ERROR: { count: 1, amount: 5.63 } });
    const second = await callJson(client, "twikey_read_transaction_feed");
    expect(second.data).toMatchObject({ returned: 0, more: false });
    expect(second.data.note).toMatch(/No changes/);
  });

  it("invoice, invoice payment and payment link feeds read the documented keys", async () => {
    const { fx, client } = await read(
      {
        "GET /creditor/invoice": "invoice-feed",
        "GET /creditor/invoice/payment/feed": "invoice-payment-feed",
        "GET /creditor/payment/link/feed": "payment-link-feed",
      },
      { enableFeeds: true },
    );
    expect((await callJson(client, "twikey_read_invoice_feed")).data.invoices[0].state).toBe("PAID");
    const pay = await callJson(client, "twikey_read_invoice_payment_feed");
    expect(pay.data.payments[0]).toMatchObject({ eventType: "payment", details: { source: "direct_debit" } });
    const links = await callJson(client, "twikey_read_payment_link_feed", { include_unpaid: true });
    expect(links.data.paymentLinks[0]).toMatchObject({ state: "paid", meta: { method: "bancontact" } });
    expect(sent(fx)[2].query.get("all")).toBe("true");
  });

  it("payment link feed also reads the bare array the reference shows without includes", async () => {
    const bare = JSON.stringify([
      { amount: 17.95, id: 3354, msg: "Betaling Factuur 123", ref: "J7F079OG00000", state: "paid" },
      { amount: 19.95, id: 3821, msg: "Rappel Factuur 101", ref: "KJEVMD5", state: "paid" },
    ]);
    const { client } = await read({ "GET /creditor/payment/link/feed": () => ({ body: bare, headers: { "X-LAST": "77" } }) }, { enableFeeds: true });
    const r = await callJson(client, "twikey_read_payment_link_feed");
    expect(r.data).toMatchObject({ returned: 2, last: "77", more: true });
    expect(r.data.paymentLinks[1].id).toBe(3821);
  });

  it("payment link status unwraps an object with Links, as the official Python client reads it", async () => {
    const wrapped = JSON.stringify({ Links: [{ id: 1, amount: 55.66, msg: "Test", ref: "My Ref", state: "paid" }] });
    const { client } = await read({ "GET /creditor/payment/link": () => ({ body: wrapped }) });
    const r = await callJson(client, "twikey_get_payment_link", { link_id: "1" });
    expect(r.data.paymentLinks).toEqual([{ id: 1, amount: 55.66, msg: "Test", ref: "My Ref", state: "paid" }]);
  });
});

describe("write tools (TWIKEY_ALLOW_WRITE=1)", () => {
  const W = { allowWrite: true };

  it("are not callable when writes are off", async () => {
    const { fx, client } = await read({ "POST /creditor/transaction": "transaction-create" });
    const r = await callJson(client, "twikey_create_transaction", { mandate_number: "MNDT123", amount: 10, message: "Monthly payment" });
    expect(r.isError).toBe(true);
    expect(fx.requests).toHaveLength(0);
  });

  it("twikey_create_mandate_invite posts the documented form fields", async () => {
    const { fx, client } = await read({ "POST /creditor/invite": "invite" }, W);
    const r = await callJson(client, "twikey_create_mandate_invite", {
      template_id: 2223,
      customer_number: "customer123",
      email: "support@twikey.com",
      firstname: "Twikey",
      lastname: "Support",
      language: "nl",
      address: "Stationstraat 43",
      zip: "9051",
      city: "Sint Denijs Westrem",
      country: "BE",
      send_invite: "email",
    });
    const req = sent(fx)[0];
    expect(req.headers["Content-Type"]).toBe("application/x-www-form-urlencoded");
    expect(form(req.body)).toEqual({
      ct: "2223",
      l: "nl",
      customerNumber: "customer123",
      email: "support@twikey.com",
      lastname: "Support",
      firstname: "Twikey",
      address: "Stationstraat 43",
      city: "Sint Denijs Westrem",
      zip: "9051",
      country: "BE",
      sendInvite: "true",
    });
    expect(r.data.invite).toEqual(JSON.parse(fixture("invite")));
    expect(r.data.inviteSentByTwikey).toBe("email");
  });

  it("twikey_cancel_mandate sends DELETE with mndtId and rsn in the query", async () => {
    const { fx, client } = await read({ "DELETE /creditor/mandate": () => ({ status: 200, body: "" }) }, W);
    const r = await callJson(client, "twikey_cancel_mandate", { mandate_number: "MNDT123", reason: "Customer left" });
    expect(Object.fromEntries(sent(fx)[0].query)).toEqual({ mndtId: "MNDT123", rsn: "Customer left" });
    expect(r.data).toMatchObject({ cancelled: true, mandateNumber: "MNDT123" });
  });

  it("twikey_create_transaction posts a form with an Idempotency-Key", async () => {
    const { fx, client } = await read({ "POST /creditor/transaction": "transaction-create" }, W);
    const r = await callJson(client, "twikey_create_transaction", {
      mandate_number: "MNDT123",
      amount: 10,
      message: "Monthly payment",
      reference: "INV-1",
      requested_collection_date: "2027-01-05",
      idempotency_key: "retry-safe-1",
    });
    const req = sent(fx)[0];
    expect(req.headers["Idempotency-Key"]).toBe("retry-safe-1");
    expect(form(req.body)).toEqual({ mndtId: "MNDT123", amount: "10", message: "Monthly payment", ref: "INV-1", reqcolldt: "2027-01-05" });
    expect(r.data).toMatchObject({ created: true, transaction: { id: 381563, mndtId: "MNDT123" } });
  });

  it("twikey_create_transaction generates an Idempotency-Key and refuses a zero amount", async () => {
    const { fx, client } = await read({ "POST /creditor/transaction": "transaction-create" }, W);
    await callJson(client, "twikey_create_transaction", { mandate_number: "MNDT123", amount: 10, message: "m" });
    expect(sent(fx)[0].headers["Idempotency-Key"]).toMatch(/^[0-9a-f-]{36}$/);
    const bad = await callJson(client, "twikey_create_transaction", { mandate_number: "MNDT123", amount: 0, message: "m" });
    expect(bad.isError).toBe(true);
    expect(sent(fx)).toHaveLength(1);
  });

  it("twikey_create_invoice posts JSON with the documented field names", async () => {
    const { fx, client } = await read({ "POST /creditor/invoice": "invoice-create" }, W);
    const r = await callJson(client, "twikey_create_invoice", {
      number: "Inv20200001",
      title: "Invoice July",
      remittance: "596843697521",
      template_id: 1988,
      amount: 100,
      date: "2020-01-31",
      due_date: "2020-02-28",
      locale: "nl",
      customer_number: "123456",
      lines: [{ description: "Service", quantity: 1, unitprice: 82.64, vatrate: 21 }],
    });
    const req = sent(fx)[0];
    expect(req.headers["Content-Type"]).toBe("application/json");
    expect(JSON.parse(req.body)).toEqual({
      number: "Inv20200001",
      title: "Invoice July",
      remittance: "596843697521",
      ct: 1988,
      amount: 100,
      date: "2020-01-31",
      duedate: "2020-02-28",
      locale: "nl",
      customerByRef: "123456",
      lines: [{ description: "Service", quantity: 1, unitprice: 82.64, vatrate: 21 }],
    });
    expect(r.data.invoice).toMatchObject({ state: "BOOKED", url: "https://app.twikey.com/1/fec44175-b4fe-414c-92aa-9d0a7dd0dbf2" });
  });

  it("twikey_create_invoice needs exactly one way to name the customer", async () => {
    const { fx, client } = await read({ "POST /creditor/invoice": "invoice-create" }, W);
    const base = { number: "N1", amount: 1, date: "2027-01-01", due_date: "2027-01-31" };
    expect((await callJson(client, "twikey_create_invoice", base)).isError).toBe(true);
    expect((await callJson(client, "twikey_create_invoice", { ...base, customer_number: "1", customer_mandate_number: "M" })).isError).toBe(true);
    expect((await callJson(client, "twikey_create_invoice", { ...base, customer: { firstname: "A" } })).isError).toBe(true);
    expect(sent(fx)).toHaveLength(0);
  });

  it("twikey_send_invoice_action posts type=<action>; refund is not offered", async () => {
    const id = "b3340469-2bc6-4d20-b717-5d3015979038";
    const { fx, client } = await read({ [`POST /creditor/invoice/${id}/action`]: () => ({ status: 204 }) }, W);
    const r = await callJson(client, "twikey_send_invoice_action", { invoice_id: id, action: "reminder" });
    expect(form(sent(fx)[0].body)).toEqual({ type: "reminder" });
    expect(r.data).toMatchObject({ done: true, httpStatus: 204 });
    const refund = await callJson(client, "twikey_send_invoice_action", { invoice_id: id, action: "refund" });
    expect(refund.isError).toBe(true);
    expect(sent(fx)).toHaveLength(1);
  });

  it("twikey_create_payment_link posts the documented form fields", async () => {
    const { fx, client } = await read({ "POST /creditor/payment/link": "payment-link-create" }, W);
    const r = await callJson(client, "twikey_create_payment_link", {
      title: "Test",
      amount: 55.66,
      email: "no-reply@twikey.com",
      remittance: "My Ref",
      invoice_number: "Inv20200001",
      send_invite: "email",
    });
    const req = sent(fx)[0];
    expect(req.headers["Idempotency-Key"]).toBeTruthy();
    expect(form(req.body)).toEqual({ email: "no-reply@twikey.com", title: "Test", remittance: "My Ref", amount: "55.66", invoice: "Inv20200001", sendInvite: "email" });
    expect(r.data.paymentLink.url).toBe("https://mycompany.twikey.com/payment/tr_l2iKz0LT8HvRrmf0");
    const noCustomer = await callJson(client, "twikey_create_payment_link", { title: "T", amount: 1 });
    expect(noCustomer.isError).toBe(true);
    const sms = await callJson(client, "twikey_create_payment_link", { title: "T", amount: 1, email: "a@example.com", send_invite: "sms" });
    expect(sms.isError).toBe(true);
    expect(sent(fx)).toHaveLength(1);
  });
});

describe("normalizers", () => {
  it("normalizeMandate copes with missing parts", () => {
    expect(normalizeMandate(null)).toBeNull();
    expect(normalizeMandate({ MndtId: "X" })).toMatchObject({ mandateNumber: "X", debtor: null, iban: null, attributes: {} });
  });
  it("normalizeMandateEvent takes the mandate number from OrgnlMndtId on a cancel", () => {
    expect(normalizeMandateEvent({ CxlRsn: { Rsn: "r" }, OrgnlMndtId: "M1", EvtTime: "t" })).toMatchObject({ event: "cancelled", mandateNumber: "M1", reason: "r" });
  });
});
