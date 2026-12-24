// Offline tests of the client and every tool, against fixtures from the Recruitee reference: the exact request sent
// (method, path, query, body, auth header), the shape returned, and the error paths.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Server } from "node:http";
import { buildQuery, configFromEnv, normalizeCompanyId } from "../src/client.js";
import { createApp, isAuthorized } from "../src/http.js";
import { API_KEY, callJson, connect, makeClient, mockFetch } from "./helpers.js";

describe("config", () => {
  it("reads env vars; writes are off unless asked", () => {
    expect(configFromEnv({ RECRUITEE_API_TOKEN: " t ", RECRUITEE_COMPANY_ID: " 1111 " })).toMatchObject({
      apiToken: "t",
      companyId: "1111",
      allowWrite: false,
    });
    expect(configFromEnv({ RECRUITEE_ALLOW_WRITE: "1" }).allowWrite).toBe(true);
    expect(configFromEnv({ RECRUITEE_ALLOW_WRITE: "0" }).allowWrite).toBe(false);
  });

  it("accepts a numeric company id or a subdomain, nothing else", () => {
    expect(normalizeCompanyId("")).toBe("");
    expect(normalizeCompanyId("155616")).toBe("155616");
    expect(normalizeCompanyId("voorbeeld-bv")).toBe("voorbeeld-bv");
    expect(() => normalizeCompanyId("../x")).toThrow(/RECRUITEE_COMPANY_ID/);
    expect(() => normalizeCompanyId("x.recruitee.com")).toThrow(/RECRUITEE_COMPANY_ID/);
  });

  it("skips empty query values and sends arrays as key[]=value", () => {
    expect(buildQuery({ a: 1, b: undefined, c: "" })).toBe("?a=1");
    expect(decodeURIComponent(buildQuery({ statuses: ["published", "internal"], page: 2 }))).toBe("?statuses[]=published&statuses[]=internal&page=2");
  });
});

describe("read tools", () => {
  it("recruitee_check_connection sends the token as a Bearer header, never in the URL", async () => {
    const fx = mockFetch({ "GET /c/1111/departments": "departments" });
    const r = await callJson(await connect(makeClient(fx.impl)), "recruitee_check_connection");
    expect(r.isError).toBe(false);
    expect(r.data).toEqual({ connected: true, companyId: "1111", departments: 2, writesEnabled: false });
    expect(fx.requests[0].url).toBe("https://api.recruitee.com/c/1111/departments");
    expect(fx.requests[0].headers.Authorization).toBe(`Bearer ${API_KEY}`);
    expect(fx.requests[0].url).not.toContain(API_KEY);
    expect(r.text).not.toContain(API_KEY);
  });

  it("recruitee_list_offers sends the new /offers filters as arrays and returns offers with meta", async () => {
    const fx = mockFetch({ "GET /c/1111/offers": "offers" });
    const r = await callJson(await connect(makeClient(fx.impl)), "recruitee_list_offers", {
      statuses: ["published", "internal"],
      department_ids: [95727],
      include: ["counters"],
      page: 1,
      limit: 100,
    });
    expect(r.isError).toBe(false);
    const q = fx.requests[0].query;
    expect(q.getAll("statuses[]")).toEqual(["published", "internal"]);
    expect(q.getAll("department_ids[]")).toEqual(["95727"]);
    expect(q.getAll("include[]")).toEqual(["counters"]);
    expect(q.get("page")).toBe("1");
    expect(q.get("limit")).toBe("100");
    expect([...q.keys()].sort()).toEqual(["department_ids[]", "include[]", "limit", "page", "statuses[]", "statuses[]"].sort());
    expect(r.data.returned).toBe(1);
    expect(r.data.offers[0]).toMatchObject({ id: 945, status: "published", candidates_count: 12 });
    expect(r.data.meta).toEqual({ limit: 1000, page: 1, total_count: 1 });
  });

  it("recruitee_list_offers sends no query at all without arguments", async () => {
    const fx = mockFetch({ "GET /c/1111/offers": "offers" });
    await callJson(await connect(makeClient(fx.impl)), "recruitee_list_offers");
    expect(fx.requests[0].url).toBe("https://api.recruitee.com/c/1111/offers");
  });

  it("recruitee_list_offers rejects an undocumented status before calling Recruitee", async () => {
    const fx = mockFetch({});
    const r = await callJson(await connect(makeClient(fx.impl)), "recruitee_list_offers", { statuses: ["open"] });
    expect(r.isError).toBe(true);
    expect(fx.requests).toHaveLength(0);
  });

  it("recruitee_get_offer reads one offer by id", async () => {
    const fx = mockFetch({ "GET /c/1111/offers/945": "offer" });
    const r = await callJson(await connect(makeClient(fx.impl)), "recruitee_get_offer", { offer_id: "945" });
    expect(r.isError).toBe(false);
    expect(fx.calls()).toEqual(["GET /c/1111/offers/945"]);
    expect(r.data.offer).toMatchObject({ id: 945, status: "draft", pipeline_template: { stages: [{ name: "Referred" }] } });
  });

  it("recruitee_get_offer refuses an id that would change the path", async () => {
    const fx = mockFetch({});
    const r = await callJson(await connect(makeClient(fx.impl)), "recruitee_get_offer", { offer_id: "945/../../admin" });
    expect(r.isError).toBe(true);
    expect(fx.requests).toHaveLength(0);
  });

  it("recruitee_search_candidates sends text and filters as one filters_json array and slims the hits", async () => {
    const fx = mockFetch({ "GET /c/1111/search/new/candidates": "candidates" });
    const r = await callJson(await connect(makeClient(fx.impl)), "recruitee_search_candidates", {
      text: "Wood",
      filters: [{ field: "status", in: ["qualified"] }],
      sort_by: "created_at_desc",
      limit: 30,
      page: 1,
    });
    expect(r.isError).toBe(false);
    const q = fx.requests[0].query;
    expect(JSON.parse(q.get("filters_json") ?? "null")).toEqual([
      { field: "all", query: "Wood" },
      { field: "status", in: ["qualified"] },
    ]);
    expect(q.get("sort_by")).toBe("created_at_desc");
    expect(q.get("limit")).toBe("30");
    expect(q.get("page")).toBe("1");
    expect(r.data.total).toBe(1);
    expect(r.data.candidates[0]).toEqual({
      id: 1711504,
      name: "Stephanie Wood",
      emails: ["stephanie.wood@example.com"],
      phones: ["123456789"],
      source: "manual",
      tags: [],
      created_at: "2021-10-27T15:20:20Z",
      updated_at: "2022-03-25T09:00:33Z",
      last_activity_at: "2021-10-27T15:21:43Z",
      gdpr_status: "no_consent",
      gdpr_expires_at: "2022-04-25T15:20:20Z",
      placements: [
        {
          id: 2001897,
          offer: { id: 433778, kind: "job", slug: "backend-developer", status: "internal", title: "Backend Developer" },
          stage: { id: 2216727, name: "Phone interview" },
          disqualified: false,
          disqualify_reason: null,
          overdue_at: "2021-11-03T15:21:43Z",
        },
      ],
    });
  });

  it("recruitee_search_candidates without filters sends no filters_json", async () => {
    const fx = mockFetch({ "GET /c/1111/search/new/candidates": "candidates" });
    await callJson(await connect(makeClient(fx.impl)), "recruitee_search_candidates");
    expect(fx.requests[0].query.has("filters_json")).toBe(false);
  });

  it("recruitee_list_departments returns the departments", async () => {
    const fx = mockFetch({ "GET /c/1111/departments": "departments" });
    const r = await callJson(await connect(makeClient(fx.impl)), "recruitee_list_departments");
    expect(r.data.returned).toBe(2);
    expect(r.data.departments[1]).toMatchObject({ id: 95727, name: "Product", offers_count: 2 });
  });

  it("recruitee_list_locations sends the documented query parameters", async () => {
    const fx = mockFetch({ "GET /c/1111/locations": "locations" });
    const r = await callJson(await connect(makeClient(fx.impl)), "recruitee_list_locations", {
      query: "Warsaw",
      scope: "active",
      view_mode: "brief",
      page: 1,
      limit: 50,
    });
    expect(Object.fromEntries(fx.requests[0].query)).toEqual({ query: "Warsaw", scope: "active", view_mode: "brief", page: "1", limit: "50" });
    expect(r.data.returned).toBe(2);
    expect(r.data.locations[0]).toMatchObject({ id: 214600, city: "Warsaw", country_code: "PL" });
    expect(r.data.meta.total_count).toBe(2);
  });

  it("passes Recruitee's error through, with a hint, instead of an empty answer", async () => {
    const fx = mockFetch({ "GET /c/1111/offers": () => ({ status: 401, fixture: "error-unauthorized" }) });
    const r = await callJson(await connect(makeClient(fx.impl)), "recruitee_list_offers");
    expect(r.isError).toBe(true);
    expect(r.data.error).toMatch(/HTTP 401 for GET \/c\/1111\/offers: Resource access requires authentication!\..*RECRUITEE_API_TOKEN/);
  });

  it("reports an answer without the documented array as an error, never as an empty list", async () => {
    const fx = mockFetch({
      "GET /c/1111/offers": () => ({ body: JSON.stringify({ data: [] }) }),
      "GET /c/1111/offers/945": () => ({ body: "{}" }),
    });
    const mcp = await connect(makeClient(fx.impl));
    const list = await callJson(mcp, "recruitee_list_offers");
    expect(list.isError).toBe(true);
    expect(list.data.error).toMatch(/without the documented offers array/);
    const one = await callJson(mcp, "recruitee_get_offer", { offer_id: "945" });
    expect(one.isError).toBe(true);
    expect(one.data.error).toMatch(/without the documented offer object/);
  });

  it("reports a 429 with the x-ratelimit header", async () => {
    const fx = mockFetch({ "GET /c/1111/departments": () => ({ status: 429, body: "", headers: { "x-ratelimit": "0" } }) });
    const r = await callJson(await connect(makeClient(fx.impl)), "recruitee_list_departments");
    expect(r.isError).toBe(true);
    expect(r.data.error).toMatch(/HTTP 429.*rate limited.*x-ratelimit: 0/);
  });

  it("says clearly when no token or company id is set, without calling the API", async () => {
    const fx = mockFetch({});
    const noToken = await callJson(await connect(makeClient(fx.impl, { apiToken: "" })), "recruitee_check_connection");
    expect(noToken.isError).toBe(true);
    expect(noToken.data.error).toMatch(/RECRUITEE_API_TOKEN is not set/);
    const noCompany = await callJson(await connect(makeClient(fx.impl, { companyId: "" })), "recruitee_check_connection");
    expect(noCompany.data.error).toMatch(/RECRUITEE_COMPANY_ID is not set/);
    expect(fx.requests).toHaveLength(0);
  });
});

describe("write tools", () => {
  it("the client refuses anything but GET without RECRUITEE_ALLOW_WRITE", async () => {
    const fx = mockFetch({});
    await expect(makeClient(fx.impl).request("POST", "/candidates", { json: {} })).rejects.toThrow(/RECRUITEE_ALLOW_WRITE/);
    expect(fx.requests).toHaveLength(0);
  });

  it("recruitee_create_candidate posts the documented JSON body when writes are on", async () => {
    const fx = mockFetch({ "POST /c/1111/candidates": () => ({ status: 201, fixture: "candidate-create" }) });
    const r = await callJson(await connect(makeClient(fx.impl, { allowWrite: true })), "recruitee_create_candidate", {
      name: "John Smith",
      emails: ["john@example.com"],
      phones: ["123123123"],
      offer_ids: [487967],
    });
    expect(r.isError).toBe(false);
    expect(fx.requests[0].headers["Content-Type"]).toBe("application/json");
    expect(JSON.parse(fx.requests[0].body)).toEqual({
      candidate: { name: "John Smith", emails: ["john@example.com"], phones: ["123123123"] },
      offers: [487967],
    });
    expect(r.data.candidate).toMatchObject({ id: 27746490, name: "John Smith" });
  });

  it("recruitee_create_candidate passes a 422 validation error through", async () => {
    const fx = mockFetch({ "POST /c/1111/candidates": () => ({ status: 422, fixture: "error-validation" }) });
    const r = await callJson(await connect(makeClient(fx.impl, { allowWrite: true })), "recruitee_create_candidate", { name: "x" });
    expect(r.isError).toBe(true);
    expect(r.data.error).toMatch(/HTTP 422 for POST \/c\/1111\/candidates: Name can't be blank/);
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
    expect(body.result.tools.map((t: { name: string }) => t.name)).toContain("recruitee_check_connection");
    const health = await (await fetch(`${base}/health`)).json();
    expect(JSON.stringify(health)).not.toContain(KEY);
  });
});
