import { afterAll, beforeAll, describe, expect, it } from "vitest";
import crypto from "node:crypto";
import type { Server } from "node:http";
import { BancontactClient, configFromEnv, resolveBaseUrl, signDetachedJws } from "../src/client.js";
import { createApp, isAuthorized } from "../src/http.js";
import { TOOL_NAMES, READ_TOOL_NAMES } from "../src/tools.js";
import { API_KEY, MERCHANT_ID, PAYMENT_ID, PROFILE_ID, callJson, connect, fixture, makeClient, mockFetch } from "./helpers.js";

const { privateKey, publicKey } = crypto.generateKeyPairSync("ec", { namedCurve: "P-256" });
const PEM = privateKey.export({ type: "pkcs8", format: "pem" }).toString();
const JWS = { jwsPrivateKey: PEM, jwsKid: "test-kid", profileId: PROFILE_ID, merchantId: MERCHANT_ID };

function verify(signatureHeader: string, payload: string) {
  const [h, middle, s] = signatureHeader.split(".");
  expect(middle).toBe(""); // detached: no payload inside the header value
  const header = JSON.parse(Buffer.from(h, "base64url").toString());
  const signingInput = `${h}.${Buffer.from(payload).toString("base64url")}`;
  const valid = crypto.verify("sha256", Buffer.from(signingInput), { key: publicKey, dsaEncoding: "ieee-p1363" }, Buffer.from(s, "base64url"));
  return { header, valid };
}

describe("config", () => {
  it("defaults to production, knows preprod, accepts an https override", () => {
    expect(resolveBaseUrl({})).toEqual({ baseUrl: "https://merchant.api.bancontact.net", environment: "prod" });
    expect(resolveBaseUrl({ BANCONTACT_PAYCONIQ_ENV: "PREPROD" }).baseUrl).toBe("https://merchant.api.preprod.bancontact.net");
    expect(resolveBaseUrl({ BANCONTACT_PAYCONIQ_BASE_URL: "https://example.test/x/" })).toEqual({ baseUrl: "https://example.test", environment: "custom" });
    expect(() => resolveBaseUrl({ BANCONTACT_PAYCONIQ_ENV: "ext" })).toThrow(/Unknown BANCONTACT_PAYCONIQ_ENV/);
    expect(() => resolveBaseUrl({ BANCONTACT_PAYCONIQ_BASE_URL: "http://example.test" })).toThrow(/https/);
  });

  it("reads env vars and unfolds a one-line PEM", () => {
    const c = configFromEnv({ BANCONTACT_PAYCONIQ_API_KEY: " k ", BANCONTACT_PAYCONIQ_JWS_PRIVATE_KEY: "a\\nb", BANCONTACT_PAYCONIQ_PROFILE_ID: "p" });
    expect(c).toMatchObject({ apiKey: "k", jwsPrivateKey: "a\nb", profileId: "p", allowWrite: false, environment: "prod" });
  });
});

describe("BancontactClient", () => {
  it("sends the API key as a Bearer token to the documented path", async () => {
    const fx = mockFetch();
    await makeClient(fx.impl).call("getPayment", { pathParams: { id: PAYMENT_ID } });
    const r = fx.requests[0];
    expect(r.method).toBe("GET");
    expect(r.url.toString()).toBe(`https://merchant.api.bancontact.net/v3/payments/${PAYMENT_ID}`);
    expect(r.headers.Authorization).toBe(`Bearer ${API_KEY}`);
    expect(r.headers.Signature).toBeUndefined();
  });

  it("refuses every write operation before any request when writes are off", async () => {
    const fx = mockFetch();
    const c = makeClient(fx.impl, JWS);
    await expect(c.call("createPayment", { body: { amount: 100 } })).rejects.toThrow(/BANCONTACT_PAYCONIQ_ALLOW_WRITE/);
    await expect(c.call("createPosPayment", { body: {} })).rejects.toThrow(/ALLOW_WRITE/);
    await expect(c.call("cancelPayment", { pathParams: { id: PAYMENT_ID } })).rejects.toThrow(/ALLOW_WRITE/);
    await expect(c.call("acknowledgePayment", { pathParams: { id: PAYMENT_ID }, body: {} })).rejects.toThrow(/ALLOW_WRITE/);
    await expect(c.call("createRefund", { pathParams: { paymentId: PAYMENT_ID }, body: {} })).rejects.toThrow(/ALLOW_WRITE/);
    await expect(c.call("deleteEverything" as any)).rejects.toThrow(/not an operation/);
    expect(fx.requests).toHaveLength(0);
  });

  it("gives a clear error when the API key is missing, without calling the API", async () => {
    const fx = mockFetch();
    const client = await connect(makeClient(fx.impl, { apiKey: "" }));
    const { isError, data } = await callJson(client, "bancontact_payconiq_get_payment", { paymentId: PAYMENT_ID });
    expect(isError).toBe(true);
    expect(data.error).toMatch(/BANCONTACT_PAYCONIQ_API_KEY is not set/);
    expect(fx.requests).toHaveLength(0);
  });

  it("reports the HTTP status, the vendor's code, message and traceId", async () => {
    const fx = mockFetch([["GET", /^\/v3\/payments\/[^/]+$/, { status: 404, json: fixture("error-not-found") }]]);
    const client = await connect(makeClient(fx.impl));
    const { isError, data } = await callJson(client, "bancontact_payconiq_get_payment", { paymentId: PAYMENT_ID });
    expect(isError).toBe(true);
    expect(data.error).toMatch(/HTTP 404 PAYMENT_NOT_FOUND for getPayment: no payment could be found \(traceId abc123xyz456/);
  });

  it("explains 401 and 429 without retrying or inventing data", async () => {
    const fx = mockFetch([
      ["POST", /^\/v3\/payments\/search$/, (_r, n) => (n === 1 ? { status: 401, json: fixture("error-unauthorized") } : { status: 429, headers: { "Retry-After": "7" } })],
    ]);
    const client = await connect(makeClient(fx.impl));
    const a = await callJson(client, "bancontact_payconiq_search_payments");
    expect(a.isError).toBe(true);
    expect(a.data.error).toMatch(/HTTP 401 UNAUTHORIZED.*each product has its own key/);
    const b = await callJson(client, "bancontact_payconiq_search_payments");
    expect(b.isError).toBe(true);
    expect(b.data.error).toMatch(/HTTP 429.*retry after 7 seconds/);
    expect(fx.requests).toHaveLength(2);
  });

  it("turns a network failure into a clear error", async () => {
    const impl = (async () => {
      throw new Error("getaddrinfo ENOTFOUND");
    }) as unknown as typeof fetch;
    await expect(makeClient(impl).call("getPayment", { pathParams: { id: PAYMENT_ID } })).rejects.toThrow(/Network error calling Bancontact Pro \(getPayment\): getaddrinfo/);
  });

  it("never puts the API key or the private key in tool output", async () => {
    const fx = mockFetch([["GET", /^\/v3\/payments\/[^/]+$/, { status: 403, json: { code: "ACCESS_DENIED", message: "denied", traceId: "t", spanId: "s" } }]]);
    const client = await connect(makeClient(fx.impl, JWS));
    const outputs = [
      await client.callTool({ name: "bancontact_payconiq_get_connection_status", arguments: {} }),
      await client.callTool({ name: "bancontact_payconiq_get_payment", arguments: { paymentId: PAYMENT_ID } }),
      await client.callTool({ name: "bancontact_payconiq_list_payouts", arguments: {} }),
    ];
    const text = JSON.stringify(outputs);
    expect(text).not.toContain(API_KEY);
    expect(text).not.toContain("PRIVATE KEY");
  });
});

describe("signed requests (JWS)", () => {
  it("builds a detached ES256 signature with the documented header claims", () => {
    const now = new Date("2026-12-15T10:00:00.123Z");
    const sig = signDetachedJws({ privateKeyPem: PEM, kid: "test-kid", sub: PROFILE_ID, iss: "Payconiq", path: "/v3/payments/x/refunds", payload: '{"amount":500}', now, jti: "jti-1" });
    const { header, valid } = verify(sig, '{"amount":500}');
    expect(valid).toBe(true);
    expect(header).toEqual({
      typ: "jose+json",
      kid: "test-kid",
      alg: "ES256",
      "https://payconiq.com/sub": PROFILE_ID,
      "https://payconiq.com/iss": "Payconiq",
      "https://payconiq.com/iat": "2026-12-15T10:00:00.123Z",
      "https://payconiq.com/jti": "jti-1",
      "https://payconiq.com/path": "/v3/payments/x/refunds",
      crit: ["https://payconiq.com/sub", "https://payconiq.com/iss", "https://payconiq.com/iat", "https://payconiq.com/jti", "https://payconiq.com/path"],
    });
    expect(verify(sig, '{"amount":501}').valid).toBe(false);
  });

  it("signs reconciliation calls with the merchant ID as issuer and sends no API key", async () => {
    const fx = mockFetch();
    await makeClient(fx.impl, JWS).call("listPayouts", { query: { date: "2026-12-15" } });
    const r = fx.requests[0];
    expect(r.url.toString()).toBe("https://merchant.api.bancontact.net/v3/reconciliation/payouts?date=2026-12-15");
    expect(r.headers.Authorization).toBeUndefined();
    const { header, valid } = verify(r.headers.Signature, "");
    expect(valid).toBe(true);
    expect(header["https://payconiq.com/iss"]).toBe(MERCHANT_ID);
    expect(header["https://payconiq.com/sub"]).toBe(PROFILE_ID);
    expect(header["https://payconiq.com/path"]).toBe("/v3/reconciliation/payouts");
  });

  it("signs the exact refund body with issuer Payconiq", async () => {
    const fx = mockFetch();
    await makeClient(fx.impl, { ...JWS, allowWrite: true }).call("createRefund", {
      pathParams: { paymentId: PAYMENT_ID },
      headers: { "Idempotency-Key": "k1" },
      body: { amount: 500, currency: "EUR" },
    });
    const r = fx.requests[0];
    expect(r.headers["Idempotency-Key"]).toBe("k1");
    const { header, valid } = verify(r.headers.Signature, r.bodyText!);
    expect(valid).toBe(true);
    expect(header["https://payconiq.com/iss"]).toBe("Payconiq");
    expect(header["https://payconiq.com/path"]).toBe(`/v3/payments/${PAYMENT_ID}/refunds`);
  });

  it("names the missing variables instead of calling the API unsigned", async () => {
    const fx = mockFetch();
    const client = await connect(makeClient(fx.impl, { profileId: PROFILE_ID }));
    const { isError, data } = await callJson(client, "bancontact_payconiq_list_payouts", { date: "2026-12-15" });
    expect(isError).toBe(true);
    expect(data.error).toMatch(/BANCONTACT_PAYCONIQ_JWS_PRIVATE_KEY, BANCONTACT_PAYCONIQ_JWS_KID, BANCONTACT_PAYCONIQ_MERCHANT_ID missing/);
    expect(data.error).not.toMatch(/PROFILE_ID/);
    expect(fx.requests).toHaveLength(0);
  });

  it("explains a refused signed call in terms of JWS activation, not the API key", async () => {
    const fx = mockFetch([["GET", /^\/v3\/reconciliation\/payouts$/, { status: 401, json: { code: "UNAUTHORIZED", message: "invalid signature", traceId: "t1", spanId: "s1" } }]]);
    await expect(makeClient(fx.impl, JWS).call("listPayouts", { query: { date: "2026-12-15" } })).rejects.toThrow(
      /HTTP 401 UNAUTHORIZED for listPayouts: invalid signature.*signed \(JWS\).*JWKS/,
    );
    await expect(makeClient(fx.impl, JWS).call("listPayouts", { query: { date: "2026-12-15" } })).rejects.not.toThrow(/each product has its own key/);
  });

  it("rejects a private key that is not usable", async () => {
    const c = makeClient(mockFetch().impl, { ...JWS, jwsPrivateKey: "not a pem" });
    await expect(c.call("listPayouts")).rejects.toThrow(/BANCONTACT_PAYCONIQ_JWS_PRIVATE_KEY could not be used/);
  });
});

describe("HTTP auth", () => {
  const SECRET = "s3cret-s3cret-s3cret-123";
  let server: Server;
  let base: string;

  beforeAll(async () => {
    process.env.MCP_ACCESS_KEY = SECRET;
    process.env.BANCONTACT_PAYCONIQ_API_KEY = "";
    delete process.env.BANCONTACT_PAYCONIQ_ALLOW_WRITE;
    server = createApp().listen(0);
    await new Promise((r) => server.once("listening", r));
    const addr = server.address() as { port: number };
    base = `http://127.0.0.1:${addr.port}`;
  });
  afterAll(() => server.close());

  const init = {
    jsonrpc: "2.0",
    id: 1,
    method: "initialize",
    params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "t", version: "1" } },
  };
  const post = (path: string, headers: Record<string, string> = {}) =>
    fetch(base + path, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream", ...headers },
      body: JSON.stringify(init),
    });

  it("isAuthorized fails closed", () => {
    expect(isAuthorized("", undefined, "")).toBe(false);
    expect(isAuthorized("short", undefined, "short")).toBe(false);
    expect(isAuthorized(SECRET, `Bearer ${SECRET}`, undefined)).toBe(true);
    expect(isAuthorized(SECRET, undefined, SECRET)).toBe(true);
    expect(isAuthorized(SECRET, "Bearer nope", "nope")).toBe(false);
  });

  it("rejects requests without the secret", async () => {
    expect((await post("/mcp")).status).toBe(401);
    expect((await post("/mcp/wrong-key-wrong-key")).status).toBe(401);
  });

  it("accepts the secret in the path and as Bearer", async () => {
    const a = await post(`/mcp/${SECRET}`);
    expect(a.status).toBe(200);
    const body = await a.json();
    expect(body.result.serverInfo.name).toBe("belgian-mcp-bancontact-payconiq");
    expect((await post("/mcp", { Authorization: `Bearer ${SECRET}` })).status).toBe(200);
  });

  it("lists only the read tools over HTTP when writes are off", async () => {
    const res = await fetch(`${base}/mcp/${SECRET}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/list", params: {} }),
    });
    const body = await res.json();
    expect(body.result.tools).toHaveLength(READ_TOOL_NAMES.length);
    expect(TOOL_NAMES.length).toBeGreaterThan(READ_TOOL_NAMES.length);
  });

  it("health does not leak secrets", async () => {
    const res = await fetch(`${base}/health`);
    const text = await res.text();
    expect(JSON.parse(text)).toMatchObject({ ok: true, bancontact_configured: false, write_tools_enabled: false, mcp_access_key_configured: true });
    expect(text).not.toContain(SECRET);
  });

  it("GET /mcp is 405", async () => {
    expect((await fetch(`${base}/mcp/${SECRET}`)).status).toBe(405);
  });
});

export type _Unused = BancontactClient;
