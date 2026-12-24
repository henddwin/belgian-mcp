import { describe, expect, it } from "vitest";
import { BolError, buildQuery, configFromEnv, problemText } from "../src/client.js";
import { isAuthorized } from "../src/http.js";
import { CLIENT_ID, CLIENT_SECRET, callJson, connect, fixture, makeBol, mockFetch } from "./helpers.js";

describe("configuration", () => {
  it("reads the environment; writes and demo are off unless set to exactly 1", () => {
    const c = configFromEnv({ BOL_CLIENT_ID: " id ", BOL_CLIENT_SECRET: "secret", BOL_ALLOW_WRITE: "true", BOL_DEMO: "yes" });
    expect(c.clientId).toBe("id");
    expect(c.apiBase).toBe("https://api.bol.com");
    expect(c.tokenUrl).toBe("https://login.bol.com/token");
    expect(c.allowWrite).toBe(false);
    expect(c.demo).toBe(false);
    expect(configFromEnv({ BOL_ALLOW_WRITE: "1", BOL_DEMO: "1" })).toMatchObject({ allowWrite: true, demo: true });
  });

  it("answers with a clear error when credentials are missing, without calling bol", async () => {
    const m = mockFetch();
    const client = await connect(makeBol(m.impl, { clientId: "", clientSecret: "" }));
    const r = await callJson(client, "bol_get_retailer");
    expect(r.isError).toBe(true);
    expect(r.data.error).toMatch(/BOL_CLIENT_ID and BOL_CLIENT_SECRET are not set/);
    expect(m.requests).toHaveLength(0);
    expect(m.tokenRequests).toHaveLength(0);
  });
});

describe("authentication", () => {
  it("requests a token with Basic auth and grant_type=client_credentials, as bol documents", async () => {
    const m = mockFetch();
    await makeBol(m.impl).get("/retailer/orders");
    expect(m.tokenRequests).toHaveLength(1);
    const t = m.tokenRequests[0];
    expect(t.method).toBe("POST");
    expect(t.url.href).toBe("https://login.bol.com/token");
    expect(t.headers.Authorization).toBe(`Basic ${Buffer.from(`${CLIENT_ID}:${CLIENT_SECRET}`).toString("base64")}`);
    expect(t.headers.Accept).toBe("application/json");
    expect(t.headers["Content-Type"]).toBe("application/x-www-form-urlencoded");
    expect(t.body).toBe("grant_type=client_credentials");
    expect(m.requests[0].headers.Authorization).toBe("Bearer synthetic-access-token-1");
  });

  it("reuses the token across calls, also when they start at the same time", async () => {
    const m = mockFetch();
    const bol = makeBol(m.impl);
    await Promise.all([bol.get("/retailer/orders"), bol.get("/retailer/returns"), bol.get("/retailer/inventory")]);
    await bol.get("/retailer/shipments");
    expect(m.tokenRequests).toHaveLength(1);
    expect(m.requests).toHaveLength(4);
  });

  it("asks for one new token when the API answers 401, then gives up with the status", async () => {
    const once = mockFetch((_req, n) => (n === 0 ? { status: 401, body: { title: "Unauthorized", status: 401, detail: "Token expired" } } : undefined));
    const res = await makeBol(once.impl).get("/retailer/orders");
    expect(res.status).toBe(200);
    expect(once.tokenRequests).toHaveLength(2);
    expect(once.requests[1].headers.Authorization).toBe("Bearer synthetic-access-token-2");

    const always = mockFetch(() => ({ status: 401, body: { title: "Unauthorized", status: 401, detail: "Token expired" } }));
    await expect(makeBol(always.impl).get("/retailer/orders")).rejects.toThrow(/HTTP 401 .*Unauthorized - Token expired/);
    expect(always.requests).toHaveLength(2);
  });

  it("reports a refused login with the HTTP status and bol's message", async () => {
    const impl = (async () =>
      new Response(JSON.stringify({ error: "invalid_client", error_description: "Bad client credentials" }), { status: 401 })) as unknown as typeof fetch;
    await expect(makeBol(impl).get("/retailer/orders")).rejects.toThrow(/bol login failed with HTTP 401: Bad client credentials\. Check BOL_CLIENT_ID/);
  });
});

describe("requests", () => {
  it("sends the versioned media type and reads rate limit headers whatever their capitalisation", async () => {
    const m = mockFetch();
    const bol = makeBol(m.impl);
    const res = await bol.get("/retailer/orders", { query: { page: 2, status: "ALL", skipped: undefined } });
    expect(m.requests[0].headers.Accept).toBe("application/vnd.retailer.v10+json");
    expect(m.requests[0].headers["Content-Type"]).toBeUndefined();
    expect(m.requests[0].url.href).toBe("https://api.bol.com/retailer/orders?page=2&status=ALL");
    expect(res.rateLimit).toEqual({ limit: 25, remaining: 24, resetSeconds: 38 });
    await bol.get("/retailer/offers", { version: 11 });
    expect(m.requests[1].headers.Accept).toBe("application/vnd.retailer.v11+json");
  });

  it("repeats array query parameters", () => {
    expect(buildQuery({ eans: ["0000007740404", "9789076174082"], "for-sale": true, none: undefined })).toBe(
      "?eans=0000007740404&eans=9789076174082&for-sale=true",
    );
    expect(buildQuery({})).toBe("");
  });

  it("uses the demo paths when demo is on", async () => {
    const m = mockFetch(() => ({ body: {} }));
    const bol = makeBol(m.impl, { demo: true });
    await bol.get("/retailer/orders");
    await bol.get("/shared/process-status/1");
    expect(m.requests.map((r) => r.path)).toEqual(["/retailer-demo/orders", "/shared-demo/process-status/1"]);
  });

  it("turns a problem answer into an error with status, detail and violations", async () => {
    const m = mockFetch(() => ({ status: 400, body: fixture("problem-400") }));
    const err = await makeBol(m.impl)
      .get("/retailer/offers", { version: 11 })
      .catch((e) => e);
    expect(err).toBeInstanceOf(BolError);
    expect(err.status).toBe(400);
    expect(err.message).toMatch(/^bol returned HTTP 400 for GET \/retailer\/offers: Error validating request/);
    expect(err.message).toContain("RetailerOffers[0].condition: Request contains invalid value(s): 'UNKNOWN'");
    expect(problemText(fixture("problem-429"))).toBe("Too Many Requests - Too many requests, retry in 4 seconds.");
  });

  it("does not retry on 429 and passes on how long to wait", async () => {
    const m = mockFetch(() => ({ status: 429, body: fixture("problem-429"), headers: { "Retry-After": "4" } }));
    const client = await connect(makeBol(m.impl));
    const r = await callJson(client, "bol_list_orders");
    expect(r.isError).toBe(true);
    expect(r.data.error).toMatch(/HTTP 429 .*Too many requests, retry in 4 seconds\. Wait 4 seconds before trying again\./);
    expect(m.requests).toHaveLength(1);
  });

  it("refuses anything but GET when writes are off, before any network call", async () => {
    const m = mockFetch();
    const bol = makeBol(m.impl);
    for (const method of ["POST", "PUT", "PATCH", "DELETE"] as const) {
      await expect(bol.request(method, "/retailer/shipments", { body: {} })).rejects.toThrow(/Refused: .* read-only\. Set BOL_ALLOW_WRITE=1/);
    }
    expect(m.requests).toHaveLength(0);
    expect(m.tokenRequests).toHaveLength(0);
  });

  it("never puts the client secret or the access token in tool output", async () => {
    const m = mockFetch((_req, n) => (n === 1 ? { status: 500, body: { title: "Internal Server Error", status: 500, detail: "boom" } } : undefined));
    const client = await connect(makeBol(m.impl));
    const good = await callJson(client, "bol_get_retailer");
    const bad = await callJson(client, "bol_list_orders");
    expect(bad.data.error).toMatch(/HTTP 500/);
    for (const text of [good.text, bad.text]) {
      expect(text).not.toContain(CLIENT_SECRET);
      expect(text).not.toContain("synthetic-access-token");
      expect(text).not.toContain(Buffer.from(`${CLIENT_ID}:${CLIENT_SECRET}`).toString("base64"));
    }
  });
});

describe("http access key", () => {
  it("fails closed without a key and accepts bearer or path key", () => {
    const key = "0123456789abcdef0123456789abcdef";
    expect(isAuthorized("", "Bearer anything", undefined)).toBe(false);
    expect(isAuthorized("short", "Bearer short", undefined)).toBe(false);
    expect(isAuthorized(key, `Bearer ${key}`, undefined)).toBe(true);
    expect(isAuthorized(key, undefined, key)).toBe(true);
    expect(isAuthorized(key, "Bearer wrong", "wrong")).toBe(false);
  });
});
