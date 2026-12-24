// Offline tests of the client and every tool, against fixtures built from Kiyoh's documentation.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Server } from "node:http";
import { buildQuery, configFromEnv, parsePlatform } from "../src/client.js";
import { createApp, isAuthorized } from "../src/http.js";
import { API_KEY, LOCATION_ID, callJson, connect, makeClient, mockFetch } from "./helpers.js";

const P = "/v1/publication/review";

describe("config", () => {
  it("reads env vars; writes are off unless asked", () => {
    expect(configFromEnv({ KIYOH_API_TOKEN: " k ", KIYOH_LOCATION_ID: " l " })).toMatchObject({
      apiToken: "k",
      locationId: "l",
      platform: "kiyoh",
      allowWrite: false,
    });
    expect(configFromEnv({ KIYOH_ALLOW_WRITE: "1" }).allowWrite).toBe(true);
    expect(configFromEnv({ KIYOH_ALLOW_WRITE: "0" }).allowWrite).toBe(false);
  });

  it("picks the host from the two documented platforms only", () => {
    expect(parsePlatform("")).toBe("kiyoh");
    expect(parsePlatform("Klantenvertellen")).toBe("klantenvertellen");
    expect(makeClient(mockFetch().impl, { platform: "klantenvertellen" }).apiUrl).toBe("https://www.klantenvertellen.nl");
    expect(makeClient(mockFetch().impl).apiUrl).toBe("https://www.kiyoh.com");
    expect(() => parsePlatform("https://evil.test")).toThrow(/KIYOH_PLATFORM must be/);
  });

  it("skips empty query values", () => {
    expect(buildQuery({ a: 1, b: undefined, c: "" })).toBe("?a=1");
  });
});

describe("read tools", () => {
  it("kiyoh_get_location_statistics sends the token as X-Publication-Api-Token, never in the URL", async () => {
    const fx = mockFetch({ [`GET ${P}/external/location/statistics`]: "location-statistics" });
    const r = await callJson(await connect(makeClient(fx.impl)), "kiyoh_get_location_statistics");
    expect(r.isError).toBe(false);
    expect(r.data).toMatchObject({ platform: "kiyoh", writesEnabled: false, statistics: { averageRating: 8.4, recommendation: 95 } });
    expect(fx.requests[0].headers["X-Publication-Api-Token"]).toBe(API_KEY);
    expect(Object.fromEntries(fx.requests[0].query)).toEqual({ locationId: LOCATION_ID });
    expect(fx.requests[0].url).not.toContain(API_KEY);
    expect(r.text).not.toContain(API_KEY);
  });

  it("a location id in the call wins over KIYOH_LOCATION_ID; none at all is a clear error without a call", async () => {
    const fx = mockFetch({ [`GET ${P}/external/location/statistics`]: "location-statistics" });
    await callJson(await connect(makeClient(fx.impl)), "kiyoh_get_location_statistics", { location_id: "other", show_question_id: true });
    expect(Object.fromEntries(fx.requests[0].query)).toEqual({ locationId: "other", showQuestionId: "true" });
    const none = mockFetch({});
    const r = await callJson(await connect(makeClient(none.impl, { locationId: "" })), "kiyoh_get_location_statistics");
    expect(r.isError).toBe(true);
    expect(r.data.error).toMatch(/No location id/);
    expect(none.requests).toHaveLength(0);
  });

  it("kiyoh_list_reviews sends the documented parameters and splits statistics from reviews", async () => {
    const fx = mockFetch({ [`GET ${P}/external`]: "reviews" });
    const r = await callJson(await connect(makeClient(fx.impl)), "kiyoh_list_reviews", {
      locale: "nl",
      order_by: "RATING",
      sort_order: "ASC",
      date_since: "2026-01-01",
      page: 1,
      limit: 10,
      include_non_public: false,
    });
    expect(r.isError).toBe(false);
    expect(fx.requests[0].path).toBe(`${P}/external`);
    expect(Object.fromEntries(fx.requests[0].query)).toEqual({
      locationId: LOCATION_ID,
      locale: "nl",
      orderBy: "RATING",
      sortOrder: "ASC",
      dateSince: "2026-01-01",
      pageNumber: "1",
      limit: "10",
      includeNonPublicReviews: "false",
    });
    expect(r.data.location).toMatchObject({ locationName: "Voorbeeld BV", numberReviews: 120 });
    expect(r.data.location.reviews).toBeUndefined();
    expect(r.data.reviews[0]).toMatchObject({ reviewId: "REVIEW-ID", rating: 9 });
    expect(r.data).toMatchObject({ returned: 1, page: 1, next_page: null });
  });

  it("kiyoh_list_reviews refuses an undocumented sort and a bad date before calling", async () => {
    const fx = mockFetch({});
    const mcp = await connect(makeClient(fx.impl));
    expect((await callJson(mcp, "kiyoh_list_reviews", { order_by: "UPDATE_DATE" })).isError).toBe(true);
    expect((await callJson(mcp, "kiyoh_list_reviews", { date_since: "01/01/2026" })).isError).toBe(true);
    expect(fx.requests).toHaveLength(0);
  });

  it("kiyoh_list_updated_locations needs a date and always sends start and limit", async () => {
    const fx = mockFetch({ [`GET ${P}/locations/latest`]: "locations-latest" });
    const mcp = await connect(makeClient(fx.impl));
    const bad = await callJson(mcp, "kiyoh_list_updated_locations", {});
    expect(bad.isError).toBe(true);
    expect(bad.data.error).toMatch(/date_since or updated_since/);
    expect(fx.requests).toHaveLength(0);
    const r = await callJson(mcp, "kiyoh_list_updated_locations", { updated_since: "2026-12-01T00:00:00.000Z" });
    expect(Object.fromEntries(fx.requests[0].query)).toEqual({ updatedSince: "2026-12-01T00:00:00.000Z", start: "0", limit: "50" });
    expect(r.data.returned).toBe(1);
    expect(r.data.locations[0]).toMatchObject({ locationId: LOCATION_ID, percentageRecommendation: 95 });
  });

  it("kiyoh_list_removed_reviews sends updatedSince", async () => {
    const fx = mockFetch({ [`GET ${P}/removed/latest`]: "removed-latest" });
    const r = await callJson(await connect(makeClient(fx.impl)), "kiyoh_list_removed_reviews", { updated_since: "2026-12-01" });
    expect(Object.fromEntries(fx.requests[0].query)).toEqual({ updatedSince: "2026-12-01" });
    expect(r.data.removed[0]).toMatchObject({ tenantId: 98, reviewId: "REVIEW-ID-2" });
  });

  it("kiyoh_get_group_statistics works with and without a group id", async () => {
    const fx = mockFetch({ [`GET ${P}/external/group/statistics`]: "group-statistics" });
    const mcp = await connect(makeClient(fx.impl));
    const r = await callJson(mcp, "kiyoh_get_group_statistics");
    expect(Object.fromEntries(fx.requests[0].query)).toEqual({});
    expect(r.data.groups[0]).toMatchObject({ locationGroupId: "GROEP_ID", numberLocations: 3 });
    await callJson(mcp, "kiyoh_get_group_statistics", { location_group_id: "GROEP_ID" });
    expect(Object.fromEntries(fx.requests[1].query)).toEqual({ locationGroupId: "GROEP_ID" });
  });

  it("kiyoh_list_group_reviews sends groupId and returns group and reviews", async () => {
    const fx = mockFetch({ [`GET ${P}/external/group`]: "group-reviews" });
    const r = await callJson(await connect(makeClient(fx.impl)), "kiyoh_list_group_reviews", { group_id: "GROEP_ID", limit: 1 });
    expect(Object.fromEntries(fx.requests[0].query)).toEqual({ groupId: "GROEP_ID", limit: "1" });
    expect(r.data.group).toMatchObject({ groupName: "Voorbeeld Groep" });
    expect(r.data).toMatchObject({ returned: 1, next_page: 1 });
  });

  it("passes Kiyoh's error through, with a hint, instead of an empty answer", async () => {
    const fx = mockFetch({ [`GET ${P}/external/location/statistics`]: () => ({ status: 401, fixture: "error-unauthorized" }) });
    const r = await callJson(await connect(makeClient(fx.impl)), "kiyoh_get_location_statistics");
    expect(r.isError).toBe(true);
    expect(r.data.error).toMatch(/HTTP 401 for GET \/v1\/publication\/review\/external\/location\/statistics: UNAUTHORIZED \(INVALID_TOKEN: Token is not valid\).*KIYOH_API_TOKEN/);
    expect(r.text).not.toContain(API_KEY);
  });

  it("says clearly when no token is set, without calling the API", async () => {
    const fx = mockFetch({});
    const r = await callJson(await connect(makeClient(fx.impl, { apiToken: "" })), "kiyoh_get_location_statistics");
    expect(r.isError).toBe(true);
    expect(r.data.error).toMatch(/KIYOH_API_TOKEN is not set/);
    expect(fx.requests).toHaveLength(0);
  });
});

describe("write tools", () => {
  it("the client refuses anything but GET without KIYOH_ALLOW_WRITE", async () => {
    const fx = mockFetch({});
    await expect(makeClient(fx.impl).request("POST", "/v1/invite/external", { json: {} })).rejects.toThrow(/KIYOH_ALLOW_WRITE/);
    expect(fx.requests).toHaveLength(0);
  });

  it("the client refuses paths outside the documented APIs", async () => {
    const fx = mockFetch({});
    await expect(makeClient(fx.impl).request("GET", "/v1/review/feed.xml")).rejects.toThrow(/unexpected Kiyoh path/);
    expect(fx.requests).toHaveLength(0);
  });

  it("kiyoh_send_review_invite posts the documented JSON body when writes are on", async () => {
    const fx = mockFetch({ "POST /v1/invite/external": () => ({ status: 200, body: "" }) });
    const r = await callJson(await connect(makeClient(fx.impl, { allowWrite: true })), "kiyoh_send_review_invite", {
      email: "klant@voorbeeld.test",
      delay_days: 1,
      language: "nl",
      first_name: "First",
      ref_code: "XYZ123",
    });
    expect(r.isError).toBe(false);
    expect(fx.requests[0].headers["Content-Type"]).toBe("application/json");
    expect(fx.requests[0].headers["X-Publication-Api-Token"]).toBe(API_KEY);
    expect(JSON.parse(fx.requests[0].body)).toEqual({
      location_id: LOCATION_ID,
      invite_email: "klant@voorbeeld.test",
      delay: 1,
      first_name: "First",
      ref_code: "XYZ123",
      language: "nl",
    });
    expect(r.data).toMatchObject({ scheduled: true, status: 200 });
  });

  it("kiyoh_send_review_invite returns Kiyoh's refusal of a repeat invite", async () => {
    const fx = mockFetch({ "POST /v1/invite/external": () => ({ status: 400, fixture: "error-invite-placed" }) });
    const r = await callJson(await connect(makeClient(fx.impl, { allowWrite: true })), "kiyoh_send_review_invite", {
      email: "klant@voorbeeld.test",
      delay_days: 0,
      language: "nl",
    });
    expect(r.isError).toBe(true);
    expect(r.data.error).toMatch(/INVITATION_ALREADY_PLACED: An invitation has already been sent/);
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
    expect(body.result.tools.map((t: { name: string }) => t.name)).toContain("kiyoh_get_location_statistics");
    const health = await (await fetch(`${base}/health`)).json();
    expect(JSON.stringify(health)).not.toContain(KEY);
  });
});
