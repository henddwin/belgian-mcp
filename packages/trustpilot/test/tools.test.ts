// Offline tests of the client and every tool, against the documented samples in test/fixtures.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Server } from "node:http";
import { buildQuery, configFromEnv } from "../src/client.js";
import { createApp, isAuthorized } from "../src/http.js";
import { API_KEY, API_SECRET, BU, callJson, connect, makeClient, mockFetch, type Routes } from "./helpers.js";

const TOKEN = "POST /v1/oauth/oauth-business-users-for-applications/accesstoken";
const BASIC = `Basic ${Buffer.from(`${API_KEY}:${API_SECRET}`).toString("base64")}`;

function noSecretsIn(text: string) {
  expect(text).not.toContain(API_KEY);
  expect(text).not.toContain(API_SECRET);
  expect(text).not.toContain("AccessToken");
}

describe("config", () => {
  it("reads env vars; writes are off unless asked", () => {
    expect(configFromEnv({ TRUSTPILOT_API_KEY: " k ", TRUSTPILOT_API_SECRET: "s", TRUSTPILOT_BUSINESS_UNIT_ID: "bu" })).toMatchObject({
      apiKey: "k",
      apiSecret: "s",
      businessUnitId: "bu",
      allowWrite: false,
    });
    expect(configFromEnv({ TRUSTPILOT_ALLOW_WRITE: "1" }).allowWrite).toBe(true);
    expect(configFromEnv({ TRUSTPILOT_ALLOW_WRITE: "0" }).allowWrite).toBe(false);
  });

  it("skips empty query values", () => {
    expect(buildQuery({ a: 1, b: undefined, c: "" })).toBe("?a=1");
  });
});

describe("public read tools (apikey header)", () => {
  it("trustpilot_get_status checks the key on the default business unit and gets a token with the secret", async () => {
    const fx = mockFetch({ [`GET /v1/business-units/${BU}`]: "business-unit", [TOKEN]: "token" });
    const r = await callJson(await connect(makeClient(fx.impl)), "trustpilot_get_status");
    expect(r.isError).toBe(false);
    expect(r.data).toMatchObject({ connected: true, checkedBusinessUnit: { id: BU, displayName: "Trustpilot" }, privateApis: "token obtained", writesEnabled: false });
    expect(fx.requests[0].headers.apikey).toBe(API_KEY);
    expect(fx.requests[0].url).not.toContain(API_KEY);
    expect(fx.requests[1].url).toBe("https://api.trustpilot.com/v1/oauth/oauth-business-users-for-applications/accesstoken");
    expect(fx.requests[1].headers.Authorization).toBe(BASIC);
    expect(fx.requests[1].headers["Content-Type"]).toBe("application/x-www-form-urlencoded");
    expect(fx.requests[1].body).toBe("grant_type=client_credentials");
    noSecretsIn(r.text);
  });

  it("trustpilot_get_status without a business unit looks up trustpilot.com and says the secret is missing", async () => {
    const fx = mockFetch({ "GET /v1/business-units/find": "business-unit" });
    const r = await callJson(await connect(makeClient(fx.impl, { businessUnitId: "", apiSecret: "" })), "trustpilot_get_status");
    expect(r.isError).toBe(false);
    expect(fx.requests[0].query.get("name")).toBe("trustpilot.com");
    expect(r.data.privateApis).toMatch(/TRUSTPILOT_API_SECRET not set/);
    expect(fx.requests).toHaveLength(1);
  });

  it("trustpilot_find_business_unit sends name=<domain> and returns the score without links", async () => {
    const fx = mockFetch({ "GET /v1/business-units/find": "business-unit" });
    const r = await callJson(await connect(makeClient(fx.impl)), "trustpilot_find_business_unit", { domain: "trustpilot.com" });
    expect(fx.requests[0].url).toBe("https://api.trustpilot.com/v1/business-units/find?name=trustpilot.com");
    expect(r.data.businessUnit).toMatchObject({ id: BU, score: { trustScore: 4.6, stars: 4.5 }, numberOfReviews: { total: 14 } });
    expect(r.data.businessUnit.links).toBeUndefined();
  });

  it("trustpilot_search_business_units maps the documented query names", async () => {
    const fx = mockFetch({ "GET /v1/business-units/search": "search" });
    const r = await callJson(await connect(makeClient(fx.impl)), "trustpilot_search_business_units", { query: "voorbeeld", country: "BE", page: 2, per_page: 10 });
    expect(Object.fromEntries(fx.requests[0].query)).toEqual({ query: "voorbeeld", country: "BE", page: "2", perpage: "10" });
    expect(r.data.returned).toBe(1);
    expect(r.data.businessUnits[0]).toMatchObject({ id: BU, displayName: "Trustpilot" });
  });

  it("trustpilot_get_business_unit uses the argument over the default", async () => {
    const fx = mockFetch({ "GET /v1/business-units/abc123": "business-unit" });
    const r = await callJson(await connect(makeClient(fx.impl)), "trustpilot_get_business_unit", { business_unit_id: "abc123" });
    expect(r.isError).toBe(false);
    expect(fx.calls()).toEqual(["GET /v1/business-units/abc123"]);
  });

  it("refuses an id that could change the path, and asks for an id when none is known", async () => {
    const fx = mockFetch({});
    const mcp = await connect(makeClient(fx.impl, { businessUnitId: "" }));
    const bad = await callJson(mcp, "trustpilot_get_business_unit", { business_unit_id: "../private/x" });
    expect(bad.isError).toBe(true);
    expect(bad.data.error).toMatch(/not a valid Trustpilot id/);
    const none = await callJson(mcp, "trustpilot_get_business_unit", {});
    expect(none.data.error).toMatch(/TRUSTPILOT_BUSINESS_UNIT_ID/);
    expect(fx.requests).toHaveLength(0);
  });

  it("trustpilot_get_business_unit_profile reads profileinfo", async () => {
    const fx = mockFetch({ [`GET /v1/business-units/${BU}/profileinfo`]: "profileinfo" });
    const r = await callJson(await connect(makeClient(fx.impl)), "trustpilot_get_business_unit_profile");
    expect(r.data.profile).toMatchObject({ companyName: "Voorbeeld BV", isClaimed: true, address: { countryCode: "BE" } });
  });

  it("trustpilot_get_review_links sends the locale", async () => {
    const fx = mockFetch({ [`GET /v1/business-units/${BU}/web-links`]: "web-links" });
    const r = await callJson(await connect(makeClient(fx.impl)), "trustpilot_get_review_links", { locale: "nl-BE" });
    expect(fx.requests[0].query.get("locale")).toBe("nl-BE");
    expect(r.data.evaluateUrl).toContain("/evaluate/");
  });

  it("trustpilot_list_reviews sends the documented filters with the apikey header", async () => {
    const fx = mockFetch({ [`GET /v1/business-units/${BU}/reviews`]: "reviews" });
    const r = await callJson(await connect(makeClient(fx.impl)), "trustpilot_list_reviews", {
      stars: 1,
      language: "nl",
      responded: false,
      order_by: "createdat.desc",
      page: 1,
    });
    expect(Object.fromEntries(fx.requests[0].query)).toEqual({
      stars: "1",
      language: "nl",
      responded: "false",
      orderBy: "createdat.desc",
      page: "1",
      perPage: "20",
    });
    expect(fx.requests[0].headers.apikey).toBe(API_KEY);
    expect(fx.requests[0].headers.Authorization).toBeUndefined();
    expect(r.data.returned).toBe(1);
    expect(r.data.reviews[0]).toMatchObject({ stars: 5, title: "My review" });
  });

  it("trustpilot_get_review reads one review", async () => {
    const fx = mockFetch({ "GET /v1/reviews/rev1": "review" });
    const r = await callJson(await connect(makeClient(fx.impl)), "trustpilot_get_review", { review_id: "rev1" });
    expect(r.data.review).toMatchObject({ text: "This shop is great", isVerified: true });
  });

  it("passes the vendor's error through, with a hint, instead of an empty answer", async () => {
    const fx = mockFetch({ "GET /v1/reviews/rev1": () => ({ status: 401, body: '{"message":"Unauthorized"}' }) });
    const r = await callJson(await connect(makeClient(fx.impl)), "trustpilot_get_review", { review_id: "rev1" });
    expect(r.isError).toBe(true);
    expect(r.data.error).toMatch(/HTTP 401 for GET \/v1\/reviews\/rev1: \{"message":"Unauthorized"\}\..*TRUSTPILOT_API_KEY/);
  });

  it("names the rate limit on 429", async () => {
    const fx = mockFetch({ [`GET /v1/business-units/${BU}/reviews`]: () => ({ status: 429, body: "" }) });
    const r = await callJson(await connect(makeClient(fx.impl)), "trustpilot_list_reviews", {});
    expect(r.data.error).toMatch(/HTTP 429.*833 calls per 5 minutes/);
  });

  it("says clearly when no key is set, without calling the API", async () => {
    const fx = mockFetch({});
    const r = await callJson(await connect(makeClient(fx.impl, { apiKey: "" })), "trustpilot_get_status");
    expect(r.isError).toBe(true);
    expect(r.data.error).toMatch(/TRUSTPILOT_API_KEY is not set/);
    expect(fx.requests).toHaveLength(0);
  });
});

describe("private read tools (client credentials token)", () => {
  const routes: Routes = {
    [TOKEN]: "token",
    [`GET /v1/private/business-units/${BU}/reviews`]: "private-reviews",
    "GET /v1/private/reviews/rev1": "private-review",
    [`GET /v1/private/business-units/${BU}/templates`]: "templates",
  };

  it("trustpilot_list_private_reviews sends a Bearer token and the documented filters", async () => {
    const fx = mockFetch(routes);
    const r = await callJson(await connect(makeClient(fx.impl)), "trustpilot_list_private_reviews", {
      reference_id: "12345",
      reported: true,
      start_date_time: "2026-12-01T00:00:00",
      end_date_time: "2026-12-24T00:00:00",
    });
    expect(fx.calls()).toEqual([TOKEN, `GET /v1/private/business-units/${BU}/reviews`]);
    const req = fx.requests[1];
    expect(req.headers.Authorization).toBe("Bearer AccessToken");
    expect(req.headers.apikey).toBeUndefined();
    expect(Object.fromEntries(req.query)).toEqual({
      reported: "true",
      referenceId: "12345",
      startDateTime: "2026-12-01T00:00:00",
      endDateTime: "2026-12-24T00:00:00",
      perPage: "20",
    });
    expect(r.data.reviews[0]).toMatchObject({ status: "active", referenceId: "12345" });
  });

  it("reuses the token within one client", async () => {
    const fx = mockFetch(routes);
    const mcp = await connect(makeClient(fx.impl));
    await callJson(mcp, "trustpilot_get_private_review", { review_id: "rev1" });
    await callJson(mcp, "trustpilot_get_private_review", { review_id: "rev1" });
    expect(fx.calls().filter((c) => c === TOKEN)).toHaveLength(1);
  });

  it("trustpilot_list_invitation_templates calls the invitations host", async () => {
    const fx = mockFetch(routes);
    const r = await callJson(await connect(makeClient(fx.impl)), "trustpilot_list_invitation_templates");
    expect(fx.requests[1].url).toBe(`https://invitations-api.trustpilot.com/v1/private/business-units/${BU}/templates`);
    expect(r.data.templates[0]).toMatchObject({ type: "ServiceReview", isDefaultTemplate: true });
    noSecretsIn(r.text);
  });

  it("asks for the secret instead of calling without one", async () => {
    const fx = mockFetch(routes);
    const r = await callJson(await connect(makeClient(fx.impl, { apiSecret: "" })), "trustpilot_get_private_review", { review_id: "rev1" });
    expect(r.isError).toBe(true);
    expect(r.data.error).toMatch(/TRUSTPILOT_API_SECRET is not set/);
    expect(fx.requests).toHaveLength(0);
  });

  it("passes a failed token request through with a hint", async () => {
    const fx = mockFetch({ [TOKEN]: () => ({ status: 401, body: "invalid client" }) });
    const r = await callJson(await connect(makeClient(fx.impl)), "trustpilot_get_private_review", { review_id: "rev1" });
    expect(r.data.error).toMatch(/HTTP 401 for the access token request: invalid client\..*same application/);
    noSecretsIn(r.text);
  });
});

describe("write tools", () => {
  it("the client refuses anything but GET without TRUSTPILOT_ALLOW_WRITE", async () => {
    const fx = mockFetch({});
    await expect(makeClient(fx.impl).request("POST", "/v1/private/reviews/x/reply", { auth: "oauth", json: {} })).rejects.toThrow(/TRUSTPILOT_ALLOW_WRITE/);
    expect(fx.requests).toHaveLength(0);
  });

  it("trustpilot_reply_to_review posts the message with the business user as author", async () => {
    const fx = mockFetch({ [TOKEN]: "token", "POST /v1/private/reviews/rev1/reply": () => ({ status: 201, body: "" }) });
    const r = await callJson(await connect(makeClient(fx.impl, { allowWrite: true, businessUserId: "user1" })), "trustpilot_reply_to_review", {
      review_id: "rev1",
      message: "Bedankt voor je review!",
    });
    expect(r.isError).toBe(false);
    expect(fx.requests[1].headers.Authorization).toBe("Bearer AccessToken");
    expect(JSON.parse(fx.requests[1].body)).toEqual({ authorBusinessUserId: "user1", message: "Bedankt voor je review!" });
  });

  it("trustpilot_reply_to_review needs an author", async () => {
    const fx = mockFetch({ [TOKEN]: "token" });
    const r = await callJson(await connect(makeClient(fx.impl, { allowWrite: true })), "trustpilot_reply_to_review", { review_id: "rev1", message: "x" });
    expect(r.data.error).toMatch(/needs an author/);
    expect(fx.requests).toHaveLength(0);
  });

  it("trustpilot_create_invitation_link posts the documented body to the invitations host", async () => {
    const fx = mockFetch({ [TOKEN]: "token", [`POST /v1/private/business-units/${BU}/invitation-links`]: "invitation-link" });
    const r = await callJson(await connect(makeClient(fx.impl, { allowWrite: true })), "trustpilot_create_invitation_link", {
      email: "jan@voorbeeld.example",
      name: "Jan",
      reference_id: "inv00001",
      locale: "nl-BE",
    });
    expect(fx.requests[1].url).toBe(`https://invitations-api.trustpilot.com/v1/private/business-units/${BU}/invitation-links`);
    expect(JSON.parse(fx.requests[1].body)).toEqual({ referenceId: "inv00001", email: "jan@voorbeeld.example", name: "Jan", locale: "nl-BE" });
    expect(r.data.invitationLink.url).toContain("/evaluate-link/");
  });

  it("trustpilot_send_email_invitation sends x-business-user-id and a service review invitation", async () => {
    const fx = mockFetch({ [TOKEN]: "token", [`POST /v1/private/business-units/${BU}/email-invitations`]: () => ({ status: 202, body: "" }) });
    const r = await callJson(await connect(makeClient(fx.impl, { allowWrite: true, businessUserId: "user1" })), "trustpilot_send_email_invitation", {
      consumer_email: "jan@voorbeeld.example",
      consumer_name: "Jan",
      reference_number: "inv00001",
      locale: "nl-BE",
      template_id: "507f191e810c19729de860ea",
    });
    expect(r.isError).toBe(false);
    expect(fx.requests[1].headers["x-business-user-id"]).toBe("user1");
    expect(JSON.parse(fx.requests[1].body)).toEqual({
      locale: "nl-BE",
      referenceNumber: "inv00001",
      consumerName: "Jan",
      consumerEmail: "jan@voorbeeld.example",
      type: "email",
      serviceReviewInvitation: { templateId: "507f191e810c19729de860ea" },
    });
  });

  it("trustpilot_send_email_invitation refuses without TRUSTPILOT_BUSINESS_USER_ID", async () => {
    const fx = mockFetch({ [TOKEN]: "token" });
    const r = await callJson(await connect(makeClient(fx.impl, { allowWrite: true })), "trustpilot_send_email_invitation", {
      consumer_email: "jan@voorbeeld.example",
      consumer_name: "Jan",
      reference_number: "inv00001",
      locale: "nl-BE",
    });
    expect(r.data.error).toMatch(/TRUSTPILOT_BUSINESS_USER_ID/);
    expect(fx.calls()).not.toContain(`POST /v1/private/business-units/${BU}/email-invitations`);
  });
});

describe("http mode", () => {
  let server: Server;
  let base = "";
  const KEY = "k".repeat(32);
  const saved = process.env.MCP_ACCESS_KEY;

  beforeAll(async () => {
    process.env.MCP_ACCESS_KEY = KEY;
    server = createApp().listen(0);
    await new Promise((r) => server.once("listening", r));
    const addr = server.address();
    base = `http://127.0.0.1:${typeof addr === "object" && addr ? addr.port : 0}`;
  });
  afterAll(() => {
    server.close();
    if (saved === undefined) delete process.env.MCP_ACCESS_KEY;
    else process.env.MCP_ACCESS_KEY = saved;
  });

  it("checks the access key in constant time and fails closed", () => {
    expect(isAuthorized("", "Bearer x", undefined)).toBe(false);
    expect(isAuthorized("short", "Bearer short", undefined)).toBe(false);
    expect(isAuthorized(KEY, `Bearer ${KEY}`, undefined)).toBe(true);
    expect(isAuthorized(KEY, undefined, KEY)).toBe(true);
    expect(isAuthorized(KEY, "Bearer wrong", "wrong")).toBe(false);
  });

  it("answers 401 without the key and lists tools with it", async () => {
    const init = (auth?: string) => ({
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream", ...(auth ? { Authorization: auth } : {}) },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }),
    });
    expect((await fetch(`${base}/mcp`, init())).status).toBe(401);
    const res = await fetch(`${base}/mcp`, init(`Bearer ${KEY}`));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.result.tools.map((t: { name: string }) => t.name)).toContain("trustpilot_get_status");
    const health = await (await fetch(`${base}/health`)).json();
    expect(JSON.stringify(health)).not.toContain(KEY);
  });
});
