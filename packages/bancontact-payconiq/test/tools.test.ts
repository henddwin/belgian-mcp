import { describe, expect, it } from "vitest";
import crypto from "node:crypto";
import { belgianDay, buildQrLink, parseStructuredCommunication, toDateTime } from "../src/tools.js";
import {
  MERCHANT_ID,
  PAYMENT_ID,
  PAYOUT_ID,
  PROFILE_ID,
  REFUND_ID,
  Route,
  callJson,
  connect,
  fixture,
  makeClient,
  mockFetch,
  payment,
  searchPage,
} from "./helpers.js";

const PEM = crypto.generateKeyPairSync("ec", { namedCurve: "P-256" }).privateKey.export({ type: "pkcs8", format: "pem" }).toString();
const JWS = { jwsPrivateKey: PEM, jwsKid: "test-kid", profileId: PROFILE_ID, merchantId: MERCHANT_ID };

async function setup(routes: Route[] = [], extra = {}) {
  const fx = mockFetch(routes);
  const client = await connect(makeClient(fx.impl, extra));
  return { fx, client };
}

describe("helpers", () => {
  it("expands dates and passes ISO date-times through", () => {
    expect(toDateTime("2026-12-01", false)).toBe("2026-12-01T00:00:00.000Z");
    expect(toDateTime("2026-12-01", true)).toBe("2026-12-01T23:59:59.999Z");
    expect(toDateTime("2026-12-01T08:30:00+01:00", false)).toBe("2026-12-01T07:30:00.000Z");
    expect(() => toDateTime("yesterday", false)).toThrow(/not a date/);
  });

  it("groups by the Belgian calendar day, not the UTC day", () => {
    expect(belgianDay("2026-12-14T23:30:00.000Z")).toBe("2026-12-15"); // 00:30 in Brussels (CET)
    expect(belgianDay("2026-07-01T21:59:00.000Z")).toBe("2026-07-01"); // 23:59 in Brussels (CEST)
  });

  it("checks Belgian structured communications", () => {
    expect(parseStructuredCommunication("+++090/9337/55493+++")).toEqual({ digits: "090933755493", valid: true });
    expect(parseStructuredCommunication("+++090/9337/55494+++")).toEqual({ digits: "090933755494", valid: false });
    expect(parseStructuredCommunication("INV-2026-001")).toBeNull();
  });

  it("builds the QR link exactly like the vendor's documented sample", () => {
    const r = buildQrLink({ profileId: PROFILE_ID, description: "Invoice Payment", amountCents: 1000, reference: "123456789101" });
    expect(r.payUrl).toBe("https://pay.bancontact.net/t/1/5c18cbd1296e9a26d3278518?D=Invoice%20Payment&A=1000&R=123456789101");
    expect(r.qrImageUrl).toBe(
      "https://qrcodegenerator.api.bancontact.net/qrcode?f=PNG&s=L&c=https%3A%2F%2Fpay.bancontact.net%2Ft%2F1%2F5c18cbd1296e9a26d3278518%3FD%3DInvoice%2520Payment%26A%3D1000%26R%3D123456789101",
    );
    expect(buildQrLink({ profileId: PROFILE_ID, reference: "sd89sd91?sd9" }).payUrl).toContain("R=sd89sd91%3Fsd9");
    expect(buildQrLink({ profileId: PROFILE_ID, format: "SVG", size: "XL" }).qrImageUrl).toMatch(/\?f=SVG&c=/);
  });
});

describe("read tools", () => {
  it("get_connection_status tests the key and reports the setup", async () => {
    const { client, fx } = await setup();
    const { isError, data } = await callJson(client, "bancontact_payconiq_get_connection_status");
    expect(isError).toBe(false);
    expect(data).toMatchObject({
      connected: true,
      environment: "prod",
      apiHost: "https://merchant.api.bancontact.net",
      writeToolsEnabled: false,
      signedRequestsConfigured: false,
      merchant: { name: "Voorbeeld Bakkerij", profileId: PROFILE_ID },
    });
    expect(fx.requests).toHaveLength(1);
    expect(fx.requests[0].path).toBe("/v3/payments/search");
    expect(fx.requests[0].url.searchParams.get("size")).toBe("1");
  });

  it("get_payment normalizes the documented fields and adds euro amounts", async () => {
    const { client, fx } = await setup();
    const { data } = await callJson(client, "bancontact_payconiq_get_payment", { paymentId: PAYMENT_ID, qrFormat: "PNG", qrSize: "XL" });
    expect(data).toMatchObject({
      paymentId: PAYMENT_ID,
      status: "SUCCEEDED",
      final: true,
      amountCents: 1250,
      amountEur: 12.5,
      currency: "EUR",
      expiresAt: "2026-12-14T09:17:02.000Z",
      reference: "19848995",
      debtor: { firstName: "John", ibanMasked: "*************12636" },
      creditor: { name: "Voorbeeld Bakkerij", iban: "BE68539007547034" },
    });
    expect(data.links.deeplink).toBe(`https://pay.bancontact.net/pay/2/${PAYMENT_ID}`);
    const qr = new URL(data.links.qrcode);
    expect(qr.searchParams.get("f")).toBe("PNG");
    expect(qr.searchParams.get("s")).toBe("XL");
    expect(qr.searchParams.get("c")).toBe(`https://pay.bancontact.net/pay/2/${PAYMENT_ID}`);
    expect(fx.requests[0].path).toBe(`/v3/payments/${PAYMENT_ID}`);
  });

  it("get_payment rejects an ID that is not 24 characters before calling the API", async () => {
    const { client, fx } = await setup();
    const res: any = await client.callTool({ name: "bancontact_payconiq_get_payment", arguments: { paymentId: "abc" } });
    expect(res.isError).toBe(true);
    expect(fx.requests).toHaveLength(0);
  });

  it("search_payments sends the documented query and body", async () => {
    const { client, fx } = await setup();
    const { data } = await callJson(client, "bancontact_payconiq_search_payments", {
      from: "2026-12-01",
      to: "2026-12-14",
      statuses: ["SUCCEEDED", "PENDING"],
      reference: "19848995",
      page: 2,
      size: 50,
    });
    const r = fx.requests[0];
    expect(r.method).toBe("POST");
    expect(Object.fromEntries(r.url.searchParams)).toEqual({ page: "2", size: "50" });
    expect(r.body).toEqual({
      from: "2026-12-01T00:00:00.000Z",
      to: "2026-12-14T23:59:59.999Z",
      paymentStatuses: ["SUCCEEDED", "PENDING"],
      reference: "19848995",
    });
    expect(data).toMatchObject({ page: 0, returned: 1, totalPages: 1, totalElements: 1 });
    expect(data.payments[0].paymentId).toBe(PAYMENT_ID);
  });

  it("search_payments sends an empty body when nothing is filtered", async () => {
    const { client, fx } = await setup();
    await callJson(client, "bancontact_payconiq_search_payments");
    expect(fx.requests[0].body).toEqual({});
    expect(Object.fromEntries(fx.requests[0].url.searchParams)).toEqual({ page: "0", size: "25" });
  });

  it("summarize_payments walks the pages and totals per status and Belgian day", async () => {
    const pages = [
      [payment(), payment({ paymentId: "5f91483d78a74914bc6f0002", amount: 850, createdAt: "2026-12-14T23:30:00.000Z" })],
      [payment({ paymentId: "5f91483d78a74914bc6f0003", amount: 400, status: "EXPIRED", succeededAt: undefined })],
    ];
    const { client, fx } = await setup([
      ["POST", /^\/v3\/payments\/search$/, (req) => {
        const page = Number(req.url.searchParams.get("page"));
        return { json: searchPage(pages[page], page, 2, 3) };
      }],
    ]);
    const { data } = await callJson(client, "bancontact_payconiq_summarize_payments", { from: "2026-12-14" });
    expect(fx.requests.map((r) => r.url.searchParams.get("page"))).toEqual(["0", "1"]);
    expect(fx.requests.every((r) => r.url.searchParams.get("size") === "100")).toBe(true);
    expect(data).toMatchObject({
      payments: 3,
      succeededCount: 2,
      succeededCents: 2100,
      succeededEur: 21,
      totalInPeriod: 3,
      pagesRead: 2,
      truncated: false,
    });
    expect(data.byStatus.EXPIRED).toEqual({ count: 1, amountCents: 400, amountEur: 4 });
    expect(data.byBelgianDay["2026-12-14"]).toMatchObject({ succeededCount: 1, succeededCents: 1250, otherCount: 1 });
    expect(data.byBelgianDay["2026-12-15"]).toMatchObject({ succeededCount: 1, succeededCents: 850 });
  });

  it("summarize_payments says so when it did not read everything", async () => {
    const { client } = await setup([["POST", /^\/v3\/payments\/search$/, { json: searchPage([payment()], 0, 4, 400) }]]);
    const { data } = await callJson(client, "bancontact_payconiq_summarize_payments", { from: "2026-11-01", maxPages: 2 });
    expect(data.truncated).toBe(true);
    expect(data.pagesRead).toBe(2);
    expect(data.note).toMatch(/Only the newest 2 of 400 payments/);
  });

  it("check_reference_paid reports paid, unpaid and double payments", async () => {
    const paid = await setup();
    const a = await callJson(paid.client, "bancontact_payconiq_check_reference_paid", { reference: "19848995", from: "2026-12-01" });
    expect(a.data).toMatchObject({ paid: true, paidCents: 1250, paidEur: 12.5, attempts: 1 });
    expect(paid.fx.requests[0].body.reference).toBe("19848995");

    const none = await setup([["POST", /^\/v3\/payments\/search$/, { json: searchPage([]) }]]);
    const b = await callJson(none.client, "bancontact_payconiq_check_reference_paid", { reference: "+++090/9337/55493+++", from: "2026-12-01" });
    expect(b.data).toMatchObject({ paid: false, paidCents: 0, attempts: 0, reference: "090933755493" });
    expect(b.data.note).toMatch(/does not prove non-payment/);
    expect(none.fx.requests[0].body.reference).toBe("090933755493");

    const twice = await setup([["POST", /^\/v3\/payments\/search$/, { json: searchPage([payment(), payment({ paymentId: "5f91483d78a74914bc6f0002" })]) }]]);
    const c = await callJson(twice.client, "bancontact_payconiq_check_reference_paid", { reference: "19848995", from: "2026-12-01" });
    expect(c.data.succeededPayments).toBe(2);
    expect(c.data.note).toMatch(/double payment/);
  });

  it("get_refund_iban calls the documented path", async () => {
    const { client, fx } = await setup();
    const { data } = await callJson(client, "bancontact_payconiq_get_refund_iban", { paymentId: PAYMENT_ID });
    expect(data).toEqual({ paymentId: PAYMENT_ID, iban: "BE12 3456 7890 1234" });
    expect(fx.requests[0].path).toBe(`/v3/payments/${PAYMENT_ID}/debtor/refundIban`);
    expect(fx.requests[0].method).toBe("GET");
  });

  it("build_qr_link works offline and needs a profile ID", async () => {
    const withId = await setup([], { profileId: PROFILE_ID });
    const a = await callJson(withId.client, "bancontact_payconiq_build_qr_link", { amountCents: 250, description: "Invoice Payment", reference: "+++090/9337/55493+++" });
    expect(a.data.payUrl).toBe(`https://pay.bancontact.net/t/1/${PROFILE_ID}?D=Invoice%20Payment&A=250&R=090933755493`);
    expect(a.data.amountEur).toBe(2.5);
    expect(a.data.notes.join(" ")).toMatch(/12 digits/);
    expect(withId.fx.requests).toHaveLength(0);

    const without = await setup();
    const b = await callJson(without.client, "bancontact_payconiq_build_qr_link", { amountCents: 250 });
    expect(b.isError).toBe(true);
    expect(b.data.error).toMatch(/BANCONTACT_PAYCONIQ_PROFILE_ID/);
  });

  it("list_payouts totals what was paid out", async () => {
    const { client, fx } = await setup([], JWS);
    const { data } = await callJson(client, "bancontact_payconiq_list_payouts", { date: "2026-12-15" });
    expect(fx.requests[0].url.search).toBe("?date=2026-12-15");
    expect(data).toMatchObject({ paidOutCents: 1600, paidOutEur: 16, totalElements: 1 });
    expect(data.payouts[0]).toMatchObject({
      payoutId: PAYOUT_ID,
      status: "SUCCEEDED",
      iban: "BE68539007547034",
      totalPayments: 2,
      totalRefunds: 1,
      totalPaymentAmountEur: 21,
      totalRefundAmountEur: 5,
      payoutAmountEur: 16,
    });
  });

  it("list_payout_payments and list_payout_refunds use the documented query names", async () => {
    const { client, fx } = await setup([], JWS);
    const a = await callJson(client, "bancontact_payconiq_list_payout_payments", { payoutId: PAYOUT_ID });
    expect(fx.requests[0].url.search).toBe(`?payout-id=${PAYOUT_ID}`);
    expect(a.data).toMatchObject({ totalCents: 2100, totalEur: 21 });
    expect(a.data.payments[0]).toMatchObject({ paymentId: PAYMENT_ID, channel: "INSTORE", amountEur: 12.5, payoutId: PAYOUT_ID });

    const b = await callJson(client, "bancontact_payconiq_list_payout_refunds", { startDate: "2026-12-01", endDate: "2026-12-14", page: 1 });
    expect(fx.requests[1].path).toBe("/v3/reconciliation/refunds");
    expect(Object.fromEntries(fx.requests[1].url.searchParams)).toEqual({ "start-date": "2026-12-01", "end-date": "2026-12-14", page: "1" });
    expect(b.data.refunds[0]).toMatchObject({ refundId: REFUND_ID, amountCents: 500 });
    expect(b.data.totalEur).toBe(5);
  });

  it("reconciliation tools validate the date rules locally", async () => {
    const { client, fx } = await setup([], JWS);
    const a = await callJson(client, "bancontact_payconiq_list_payout_payments", { startDate: "2026-12-01" });
    expect(a.data.error).toMatch(/startDate and endDate together/);
    const b = await callJson(client, "bancontact_payconiq_list_payout_payments", {});
    expect(b.data.error).toMatch(/payoutId, or a startDate and endDate/);
    const c = await callJson(client, "bancontact_payconiq_list_payout_refunds", { startDate: "2026-10-01", endDate: "2026-12-01" });
    expect(c.data.error).toMatch(/at most 30 days/);
    expect(fx.requests).toHaveLength(0);
  });

  it("get_refund returns the refund status", async () => {
    const { client, fx } = await setup([], JWS);
    const { data } = await callJson(client, "bancontact_payconiq_get_refund", { paymentId: PAYMENT_ID, refundId: REFUND_ID });
    expect(fx.requests[0].path).toBe(`/v3/payments/${PAYMENT_ID}/refunds/${REFUND_ID}`);
    expect(data).toMatchObject({ refundId: REFUND_ID, status: "REFUNDED", amountCents: 500, amountEur: 5 });
  });

  it("write tools do not exist without the flag", async () => {
    const { client } = await setup();
    const res: any = await client.callTool({ name: "bancontact_payconiq_create_payment", arguments: { amountCents: 100 } });
    expect(res.isError).toBe(true);
    expect(JSON.stringify(res)).toMatch(/not found/i);
  });
});

describe("write tools (BANCONTACT_PAYCONIQ_ALLOW_WRITE=1)", () => {
  const W = { allowWrite: true };

  it("create_payment posts cents and EUR and returns the QR links", async () => {
    const { client, fx } = await setup([], W);
    const { isError, data } = await callJson(client, "bancontact_payconiq_create_payment", {
      amountCents: 1999,
      description: "Order 42",
      reference: "ORDER42",
      callbackUrl: "https://shop.example.com/callback",
    });
    expect(isError).toBe(false);
    const r = fx.requests[0];
    expect(`${r.method} ${r.path}`).toBe("POST /v3/payments");
    expect(r.body).toEqual({ amount: 1999, currency: "EUR", description: "Order 42", reference: "ORDER42", callbackUrl: "https://shop.example.com/callback" });
    expect(data).toMatchObject({ paymentId: "5f91483d78a74914bc6f0009", status: "PENDING", final: false, amountEur: 19.99, expiresAt: "2026-12-15T10:02:00.000Z" });
    expect(data.links.qrcode).toContain("qrcodegenerator.api.bancontact.net");
  });

  it("create_payment refuses a non-integer amount and an http callback before calling the API", async () => {
    const { client, fx } = await setup([], W);
    const a: any = await client.callTool({ name: "bancontact_payconiq_create_payment", arguments: { amountCents: 19.99 } });
    const b: any = await client.callTool({ name: "bancontact_payconiq_create_payment", arguments: { amountCents: 100, callbackUrl: "http://shop.example.com" } });
    expect(a.isError).toBe(true);
    expect(b.isError).toBe(true);
    expect(fx.requests).toHaveLength(0);
  });

  it("create_pos_payment posts to /v3/payments/pos with the posId", async () => {
    const { client, fx } = await setup([], W);
    await callJson(client, "bancontact_payconiq_create_pos_payment", { amountCents: 500, posId: "POS00001", shopName: "Bun café" });
    expect(fx.requests[0].path).toBe("/v3/payments/pos");
    expect(fx.requests[0].body).toEqual({ amount: 500, currency: "EUR", posId: "POS00001", shopName: "Bun café" });
  });

  it("cancel_payment sends DELETE and passes the vendor's refusal through", async () => {
    const ok = await setup([], W);
    const a = await callJson(ok.client, "bancontact_payconiq_cancel_payment", { paymentId: PAYMENT_ID });
    expect(a.data).toEqual({ paymentId: PAYMENT_ID, cancelled: true, status: "CANCELLED" });
    expect(`${ok.fx.requests[0].method} ${ok.fx.requests[0].path}`).toBe(`DELETE /v3/payments/${PAYMENT_ID}`);

    const refused = await setup(
      [["DELETE", /^\/v3\/payments\/[^/]+$/, { status: 422, json: { code: "PAYMENT_NOT_PENDING", message: "payment is not in pending or identify state", traceId: "t1", spanId: "s1" } }]],
      W,
    );
    const b = await callJson(refused.client, "bancontact_payconiq_cancel_payment", { paymentId: PAYMENT_ID });
    expect(b.isError).toBe(true);
    expect(b.data.error).toMatch(/HTTP 422 PAYMENT_NOT_PENDING/);
  });

  it("acknowledge_payment posts currency and amount", async () => {
    const { client, fx } = await setup([], W);
    const { data } = await callJson(client, "bancontact_payconiq_acknowledge_payment", { paymentId: PAYMENT_ID, amountCents: 1250, reference: "19848995" });
    expect(fx.requests[0].path).toBe(`/v3/payments/${PAYMENT_ID}/acknowledge`);
    expect(fx.requests[0].body).toEqual({ currency: "EUR", amount: 1250, reference: "19848995" });
    expect(data.acknowledged).toBe(true);
  });

  it("create_refund sends an Idempotency-Key and returns it", async () => {
    const { client, fx } = await setup([], { ...W, ...JWS });
    const { data } = await callJson(client, "bancontact_payconiq_create_refund", { paymentId: PAYMENT_ID, amountCents: 500, description: "refund for Cookie Shop" });
    const r = fx.requests[0];
    expect(`${r.method} ${r.path}`).toBe(`POST /v3/payments/${PAYMENT_ID}/refunds`);
    expect(r.body).toEqual({ amount: 500, currency: "EUR", description: "refund for Cookie Shop" });
    expect(r.headers["Idempotency-Key"]).toMatch(/^[0-9a-f-]{36}$/);
    expect(r.headers.Signature).toMatch(/^[\w-]+\.\.[\w-]+$/);
    expect(data).toMatchObject({ refundId: REFUND_ID, status: "PENDING", amountEur: 5, idempotencyKey: r.headers["Idempotency-Key"] });
  });

  it("create_refund reuses a given key and repeats it in the error for a safe retry", async () => {
    const { client, fx } = await setup(
      [["POST", /^\/v3\/payments\/[^/]+\/refunds$/, { status: 422, json: { code: "INVALID_REFUND_AMOUNT", message: "refund amount is too high" } }]],
      { ...W, ...JWS },
    );
    const { isError, data } = await callJson(client, "bancontact_payconiq_create_refund", { paymentId: PAYMENT_ID, amountCents: 999999, idempotencyKey: "retry-key-1" });
    expect(fx.requests[0].headers["Idempotency-Key"]).toBe("retry-key-1");
    expect(isError).toBe(true);
    expect(data.error).toMatch(/HTTP 422 INVALID_REFUND_AMOUNT.*refund amount is too high.*idempotencyKey "retry-key-1"/);
  });

  it("create_refund without signing keys never reaches the API", async () => {
    const { client, fx } = await setup([], W);
    const { isError, data } = await callJson(client, "bancontact_payconiq_create_refund", { paymentId: PAYMENT_ID, amountCents: 500 });
    expect(isError).toBe(true);
    expect(data.error).toMatch(/needs a signed request \(JWS\)/);
    expect(fx.requests).toHaveLength(0);
  });
});

describe("fixtures", () => {
  it("are synthetic and carry the required fields of the documented schemas", () => {
    const p = fixture("payment-succeeded");
    for (const k of ["paymentId", "createdAt", "expireAt", "currency", "status", "creditor", "amount"]) expect(p[k], k).toBeDefined();
    expect(p.paymentId).toHaveLength(24);
    const payout = fixture("payouts").payouts[0];
    for (const k of ["payoutId", "merchantId", "bulkId", "iban", "payoutStatus", "payoutDate", "payoutCurrency", "totalPayments", "totalRefunds", "totalPaymentAmount", "totalRefundAmount", "payoutAmount"]) {
      expect(payout[k], k).toBeDefined();
    }
  });
});
