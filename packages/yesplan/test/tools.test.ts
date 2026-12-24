// Offline tests of the client and every tool, against the manual's documented samples.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Server } from "node:http";
import { buildQuery, configFromEnv, encodeQuerySegment, normalizeBaseUrl } from "../src/client.js";
import { createApp, isAuthorized } from "../src/http.js";
import { API_KEY, BASE_URL, callJson, connect, makeClient, mockFetch } from "./helpers.js";

const EVENT = "2677668865-1351067918";
const DATAVIEW = "289503489-1510822734";

describe("config", () => {
  it("reads env vars; writes are off unless asked", () => {
    expect(configFromEnv({ YESPLAN_API_KEY: " k ", YESPLAN_URL: "https://theater.yesplan.be/" })).toMatchObject({
      apiKey: "k",
      baseUrl: "https://theater.yesplan.be",
      allowWrite: false,
    });
    expect(configFromEnv({ YESPLAN_ALLOW_WRITE: "1" }).allowWrite).toBe(true);
    expect(configFromEnv({ YESPLAN_ALLOW_WRITE: "0" }).allowWrite).toBe(false);
    expect(configFromEnv({}).baseUrl).toBe("");
  });

  it("keeps the installation URL on yesplan.be", () => {
    expect(normalizeBaseUrl("https://Theater.Yesplan.be")).toBe("https://theater.yesplan.be");
    expect(() => normalizeBaseUrl("https://theater.yesplan.nl")).toThrow(/yesplan\.be/);
    expect(() => normalizeBaseUrl("not a url")).toThrow(/not a valid URL/);
    expect(() => normalizeBaseUrl("https://theater.yesplan.be/?api_key=x")).toThrow(/yesplan\.be/);
  });

  it("builds bare flags and encodes queries as one path segment", () => {
    expect(buildQuery({ a: 1, b: undefined, c: "", valuesonly: true, off: false })).toBe("?a=1&valuesonly");
    expect(encodeQuerySegment("date:28-03-2013")).toBe("date:28-03-2013");
    expect(encodeQuerySegment('name:"The Film Festival"')).toBe("name:%22The%20Film%20Festival%22");
    expect(encodeQuerySegment("date:15-03-2013 TO 30-03-2013")).toBe("date:15-03-2013%20TO%2030-03-2013");
    expect(encodeQuerySegment("date:#thisweek")).toBe("date:%23thisweek");
    expect(encodeQuerySegment("a/b")).toBe("a%2Fb");
  });
});

describe("read tools", () => {
  it("yesplan_check_connection sends the key as the documented api_key parameter and never shows it", async () => {
    const fx = mockFetch({ "GET /api/locations": "events-date" });
    const client = makeClient(fx.impl);
    const r = await callJson(await connect(client), "yesplan_check_connection");
    expect(r.isError).toBe(false);
    expect(r.data).toMatchObject({ connected: true, installation: BASE_URL, locations_on_first_page: 1, more_pages: false, writesEnabled: false });
    expect(fx.requests[0].url).toBe(`${BASE_URL}/api/locations?api_key=${API_KEY}`);
    expect(r.text).not.toContain(API_KEY);
    expect(client.calls.join(" ")).not.toContain(API_KEY);
  });

  it("yesplan_search_events puts the query in the path and returns the page", async () => {
    const fx = mockFetch({ "GET /api/events/date:28-03-2013": "events-date" });
    const r = await callJson(await connect(makeClient(fx.impl)), "yesplan_search_events", { query: "date:28-03-2013" });
    expect(fx.requests[0].path).toBe("/api/events/date:28-03-2013");
    expect(Object.fromEntries(fx.requests[0].query)).toEqual({ api_key: API_KEY });
    expect(r.data.returned).toBe(1);
    expect(r.data.data[0]).toMatchObject({ id: EVENT, name: "Nieuw", starttime: "2013-03-28T07:00:00+01:00" });
    expect(r.data.next_page).toBeNull();
  });

  it("yesplan_search_events follows pagination with next_page, on the same host only", async () => {
    const fx = mockFetch({ "GET /api/events": (req, n) => ({ fixture: req.query.get("page") === "2" ? "events-page2" : "events-page1" }) });
    const mcp = await connect(makeClient(fx.impl));
    const p1 = await callJson(mcp, "yesplan_search_events", { customdata_keywords: ["xls_prognose", "xls_opkomst"] });
    expect(fx.requests[0].query.get("customdata_keywords")).toBe("xls_prognose,xls_opkomst");
    expect(p1.data.next_page).toBe("https://theater.yesplan.be/api/events?page=2&book=1018634753");
    expect(p1.data.next_page_expires).toBe("2014-02-17T15:26:14+01:00");
    const p2 = await callJson(mcp, "yesplan_search_events", { next_page: `${p1.data.next_page}&api_key=SOMEONEELSE` });
    expect(Object.fromEntries(fx.requests[1].query)).toEqual({ page: "2", book: "1018634753", api_key: API_KEY });
    expect(p2.data.data[0].id).toBe("727241985-1339168163");
    const bad = await callJson(mcp, "yesplan_search_events", { next_page: "https://evil.test/api/events?page=2" });
    expect(bad.isError).toBe(true);
    expect(bad.data.error).toMatch(/Refused: next_page/);
    const wrongPath = await callJson(mcp, "yesplan_search_events", { next_page: "https://theater.yesplan.be/api/contacts?page=2" });
    expect(wrongPath.data.error).toMatch(/not a page of \/api\/events/);
    expect(fx.requests).toHaveLength(2);
  });

  it("yesplan_get_event asks for custom data keywords", async () => {
    const fx = mockFetch({ [`GET /api/event/${EVENT}`]: "event-customdata" });
    const r = await callJson(await connect(makeClient(fx.impl)), "yesplan_get_event", { id: EVENT, customdata_keywords: ["xls_prognose", "xls_opkomst"] });
    expect(fx.requests[0].url).toBe(`${BASE_URL}/api/event/${EVENT}?customdata_keywords=xls_prognose%2Cxls_opkomst&api_key=${API_KEY}`);
    expect(r.data.event.customdata[1]).toMatchObject({ keyword: "xls_opkomst", value: 533 });
  });

  it("yesplan_search_entities lists another collection by query", async () => {
    const fx = mockFetch({ "GET /api/contacts/name:doe": "events-date" });
    const r = await callJson(await connect(makeClient(fx.impl)), "yesplan_search_entities", { collection: "contacts", query: "name:doe" });
    expect(r.isError).toBe(false);
    expect(r.data.collection).toBe("contacts");
    expect(fx.requests[0].path).toBe("/api/contacts/name:doe");
  });

  it("yesplan_get_entity reads one object by kind and id", async () => {
    const fx = mockFetch({ "GET /api/location/803222785-1347529798": "location" });
    const r = await callJson(await connect(makeClient(fx.impl)), "yesplan_get_entity", { kind: "location", id: "803222785-1347529798" });
    expect(r.data.object).toMatchObject({ _type: "location", name: "Concertzaal" });
    const bad = await callJson(await connect(makeClient(fx.impl)), "yesplan_get_entity", { kind: "location", id: "../../x" });
    expect(bad.isError).toBe(true);
  });

  it("yesplan_get_custom_data supports keywords and valuesonly", async () => {
    const fx = mockFetch({
      [`GET /api/event/${EVENT}/customdata`]: (req) => ({ fixture: req.url.includes("valuesonly") ? "customdata-valuesonly" : "customdata-keywords" }),
    });
    const mcp = await connect(makeClient(fx.impl));
    const k = await callJson(mcp, "yesplan_get_custom_data", { kind: "event", id: EVENT, keywords: ["xls_prognose", "xls_opkomst"] });
    expect(fx.requests[0].query.get("keywords")).toBe("xls_prognose,xls_opkomst");
    expect(k.data.items).toHaveLength(2);
    const v = await callJson(mcp, "yesplan_get_custom_data", { kind: "event", id: EVENT, values_only: true });
    expect(fx.requests[1].url).toBe(`${BASE_URL}/api/event/${EVENT}/customdata?valuesonly&api_key=${API_KEY}`);
    expect(v.data.items).toMatchObject({ xls_opkomst: 533, xls_prognose: 500 });
    const both = await callJson(mcp, "yesplan_get_custom_data", { kind: "event", id: EVENT, keywords: ["a"], values_only: true });
    expect(both.isError).toBe(true);
  });

  it("yesplan_get_costings sends the summarized flag", async () => {
    const fx = mockFetch({ [`GET /api/group/${EVENT}/costings`]: () => ({ body: JSON.stringify({ any: "body" }) }) });
    const r = await callJson(await connect(makeClient(fx.impl)), "yesplan_get_costings", { kind: "group", id: EVENT, summarized: true });
    expect(fx.requests[0].url).toBe(`${BASE_URL}/api/group/${EVENT}/costings?summarized&api_key=${API_KEY}`);
    expect(r.data).toEqual({ any: "body" });
  });

  it("dataview tools: request (allowed POST while read-only), status and rows", async () => {
    const fx = mockFetch({
      [`POST /api/dataviewresult/${DATAVIEW}/json`]: () => ({ status: 201, fixture: "dataview-running" }),
      [`GET /api/dataviewresult/${DATAVIEW}/json/335990017/status`]: "dataview-ready",
      [`GET /api/dataviewresult/${DATAVIEW}/json/335990017`]: "dataview-rows",
    });
    const mcp = await connect(makeClient(fx.impl));
    const req = await callJson(mcp, "yesplan_request_dataview", { dataview_id: DATAVIEW, parameters: { start: "2017-01-01", end: "2018-01-01" } });
    expect(req.isError).toBe(false);
    expect(fx.requests[0].method).toBe("POST");
    expect(JSON.parse(fx.requests[0].body)).toEqual({ start: "2017-01-01", end: "2018-01-01" });
    expect(req.data).toMatchObject({ result_id: "199122177", status: "running", newly_started: true });
    const st = await callJson(mcp, "yesplan_get_dataview_status", { dataview_id: DATAVIEW, result_id: "335990017" });
    expect(st.data).toMatchObject({ status: "success", numberofresults: 70386, maxpagesize: 750 });
    const rows = await callJson(mcp, "yesplan_get_dataview_result", { dataview_id: DATAVIEW, result_id: "335990017", from: 1, to: 500 });
    expect(Object.fromEntries(fx.requests[2].query)).toEqual({ from: "1", to: "500", api_key: API_KEY });
    expect(rows.data.result).toHaveLength(2);
    const tooMany = await callJson(mcp, "yesplan_get_dataview_result", { dataview_id: DATAVIEW, result_id: "335990017", from: 1, to: 751 });
    expect(tooMany.isError).toBe(true);
    expect(fx.requests).toHaveLength(3);
  });

  it("passes the vendor's error through, with a hint and without the key", async () => {
    const fx = mockFetch({
      "GET /api/locations": () => ({ status: 401, body: "" }),
      [`GET /api/event/${EVENT}`]: () => ({ status: 429, body: `slow down ${API_KEY}`, headers: { "Retry-After": "30" } }),
    });
    const mcp = await connect(makeClient(fx.impl));
    const r = await callJson(mcp, "yesplan_check_connection");
    expect(r.isError).toBe(true);
    expect(r.data.error).toMatch(/HTTP 401 for GET \/api\/locations: no error body\..*YESPLAN_API_KEY/);
    const rl = await callJson(mcp, "yesplan_get_event", { id: EVENT });
    expect(rl.data.error).toMatch(/HTTP 429.*retry after 30 seconds/);
    expect(rl.text).not.toContain(API_KEY);
  });

  it("network errors never leak the key that is in the URL", async () => {
    const impl = (async (input: string) => {
      throw new Error(`connect failed for ${input}`);
    }) as unknown as typeof fetch;
    const r = await callJson(await connect(makeClient(impl)), "yesplan_check_connection");
    expect(r.isError).toBe(true);
    expect(r.text).not.toContain(API_KEY);
    expect(r.text).toContain("***");
  });

  it("says clearly when nothing is set, without calling the API", async () => {
    const fx = mockFetch({});
    const r = await callJson(await connect(makeClient(fx.impl, { apiKey: "", baseUrl: "" })), "yesplan_check_connection");
    expect(r.isError).toBe(true);
    expect(r.data.error).toMatch(/YESPLAN_URL and YESPLAN_API_KEY are not set/);
    expect(fx.requests).toHaveLength(0);
  });
});

describe("write tools", () => {
  it("the client refuses PUT without YESPLAN_ALLOW_WRITE and any other POST always", async () => {
    const fx = mockFetch({});
    await expect(makeClient(fx.impl).request("PUT", `/api/event/${EVENT}/customdata`, { json: [] })).rejects.toThrow(/YESPLAN_ALLOW_WRITE/);
    await expect(makeClient(fx.impl, { allowWrite: true }).request("POST", "/api/event/x", { json: {} })).rejects.toThrow(/only POST/);
    expect(fx.requests).toHaveLength(0);
  });

  it("yesplan_update_custom_data sends the documented keyword/value array and accepts 204", async () => {
    const fx = mockFetch({ [`PUT /api/event/${EVENT}/customdata`]: () => ({ status: 204 }) });
    const r = await callJson(await connect(makeClient(fx.impl, { allowWrite: true })), "yesplan_update_custom_data", {
      kind: "event",
      id: EVENT,
      fields: [
        { keyword: "comments", value: "Some comments on\nthis event" },
        { keyword: "invoice_date", value: "2013-12-01" },
      ],
    });
    expect(r.isError).toBe(false);
    expect(fx.requests[0].headers["Content-Type"]).toBe("application/json");
    expect(JSON.parse(fx.requests[0].body)).toEqual([
      { keyword: "comments", value: "Some comments on\nthis event" },
      { keyword: "invoice_date", value: "2013-12-01" },
    ]);
    expect(r.data).toMatchObject({ updated: true, status: 204 });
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
    expect(body.result.tools.map((t: { name: string }) => t.name)).toContain("yesplan_check_connection");
    const health = await (await fetch(`${base}/health`)).json();
    expect(JSON.stringify(health)).not.toContain(KEY);
  });
});
