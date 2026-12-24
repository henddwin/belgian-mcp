// Offline tests of the client and every tool, against the documented sample responses in test/fixtures.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Server } from "node:http";
import { buildQuery, configFromEnv } from "../src/client.js";
import { createApp, isAuthorized } from "../src/http.js";
import { API_KEY, callJson, connect, makeClient, mockFetch, type Routes } from "./helpers.js";

async function run(routes: Routes, tool: string, args: Record<string, unknown> = {}) {
  const fx = mockFetch(routes);
  const r = await callJson(await connect(makeClient(fx.impl)), tool, args);
  return { ...r, fx, req: fx.requests[0] };
}

describe("config", () => {
  it("reads env vars; writes are off unless asked", () => {
    expect(configFromEnv({ SHIFTBASE_API_KEY: " k " })).toMatchObject({ apiKey: "k", apiUrl: "https://api.shiftbase.com/api", allowWrite: false });
    expect(configFromEnv({ SHIFTBASE_ALLOW_WRITE: "1" }).allowWrite).toBe(true);
    expect(configFromEnv({ SHIFTBASE_ALLOW_WRITE: "0" }).allowWrite).toBe(false);
  });

  it("skips empty query values", () => {
    expect(buildQuery({ a: 1, b: undefined, c: "" })).toBe("?a=1");
  });
});

describe("read tools", () => {
  it("shiftbase_get_account sends the key as 'Authorization: API <key>', never in the URL", async () => {
    const r = await run({ "GET /api/accounts": "account" }, "shiftbase_get_account");
    expect(r.isError).toBe(false);
    expect(r.req.url).toBe("https://api.shiftbase.com/api/accounts");
    expect(r.req.headers.Authorization).toBe(`API ${API_KEY}`);
    expect(r.req.url).not.toContain(API_KEY);
    expect(r.text).not.toContain(API_KEY);
    expect(r.data).toMatchObject({ connected: true, account: { id: "10654", company: "Shiftbase Design", time_zone: "Europe/Amsterdam" }, writesEnabled: false });
    // Billing and bank fields of the account are not passed on.
    expect(r.text).not.toContain("debit_banknr");
  });

  it("shiftbase_list_departments unwraps the Department objects", async () => {
    const r = await run({ "GET /api/departments": "departments" }, "shiftbase_list_departments", { include_deleted: true });
    expect(Object.fromEntries(r.req.query)).toEqual({ allow_deleted: "1" });
    expect(r.data.returned).toBe(1);
    expect(r.data.departments[0]).toMatchObject({ id: "100955", name: "Restaurant" });
  });

  it("shiftbase_list_employees sends the filters and leaves out sensitive HR fields", async () => {
    const r = await run({ "GET /api/users": "users" }, "shiftbase_list_employees", { active: false, department_id: "13218" });
    expect(Object.fromEntries(r.req.query)).toEqual({ active: "0", department_id: "13218" });
    expect(r.data.employees[0]).toMatchObject({ id: "91337", name: "Aimée Schipper", employee_nr: "10", department_ids: ["13218"] });
    expect(r.data.employees[0].teams[0]).toEqual({ id: "28805", name: "South Londen 1", department_id: "13218" });
    for (const field of ["birthdate", "ssn", "banknr", "passport_number", "street_address", "nationality"]) {
      expect(r.data.employees[0], field).not.toHaveProperty(field);
    }
    expect(r.text).not.toContain("1977-05-28");
  });

  it("shiftbase_get_employee encodes the identifier into the path", async () => {
    const r = await run({ "GET /api/users/aron%40example.com": "user" }, "shiftbase_get_employee", { identifier: "aron@example.com" });
    expect(r.isError).toBe(false);
    expect(r.req.url).toBe("https://api.shiftbase.com/api/users/aron%40example.com");
    expect(r.data.employee).toMatchObject({ id: "235134", name: "Aron de Hoog", department_ids: ["13218"] });
    expect(r.data.employee).not.toHaveProperty("birthdate");
  });

  it("shiftbase_get_employee cannot be steered to another path", async () => {
    const r = await run({}, "shiftbase_get_employee", { identifier: "../accounts?x=1" });
    expect(r.isError).toBe(true);
    expect(r.data.error).toMatch(/Refused: unexpected Shiftbase path/);
    expect(r.fx.requests).toHaveLength(0);
  });

  it("shiftbase_list_rosters sends the date range and filters", async () => {
    const r = await run({ "GET /api/rosters": "rosters" }, "shiftbase_list_rosters", {
      min_date: "2022-05-27",
      max_date: "2022-05-28",
      user_id: "233039",
      department_id: "33209",
    });
    expect(Object.fromEntries(r.req.query)).toEqual({ min_date: "2022-05-27", max_date: "2022-05-28", user_id: "233039", department_id: "33209" });
    expect(r.data.returned).toBe(2);
    expect(r.data.rosters[0]).toMatchObject({ id: "20657072", date: "2022-05-27", starttime: "08:00:00", endtime: "16:30:00", exchange: null });
  });

  it("shiftbase_list_rosters rejects a date in another format before calling", async () => {
    const r = await run({}, "shiftbase_list_rosters", { min_date: "27/05/2022" });
    expect(r.isError).toBe(true);
    expect(r.fx.requests).toHaveLength(0);
  });

  it("shiftbase_list_open_shifts maps awaiting_my_approval to awaiting_approval=me", async () => {
    const r = await run({ "GET /api/open_shifts": "open-shifts" }, "shiftbase_list_open_shifts", {
      min_date: "2022-04-12",
      max_date: "2022-04-30",
      awaiting_my_approval: true,
    });
    expect(Object.fromEntries(r.req.query)).toEqual({ min_date: "2022-04-12", max_date: "2022-04-30", awaiting_approval: "me" });
    expect(r.data.open_shifts[0]).toMatchObject({ id: "17103967", instances_remaining: "1" });
  });

  it("shiftbase_list_timesheets sends the status filter and drops location and IP fields", async () => {
    const r = await run({ "GET /api/timesheets": "timesheets" }, "shiftbase_list_timesheets", {
      min_date: "2022-05-17",
      max_date: "2022-05-17",
      status: "Approved",
    });
    expect(Object.fromEntries(r.req.query)).toEqual({ min_date: "2022-05-17", max_date: "2022-05-17", status: "Approved" });
    expect(r.data.timesheets[0]).toMatchObject({ id: "123013183", total: "6.500000", status: "Approved", breaks: [] });
    expect(r.data.timesheets[0]).not.toHaveProperty("clocked_in_ip");
    expect(r.data.timesheets[0]).not.toHaveProperty("clocked_out_latitude");
  });

  it("shiftbase_list_clocked_in returns who is in, without wage or IP", async () => {
    const r = await run({ "GET /api/timesheets/clock": "clocked-in" }, "shiftbase_list_clocked_in");
    expect(r.isError).toBe(false);
    expect(r.data.clocked_in[0].timesheet).toMatchObject({ id: "123013185", clocked_in: "2022-05-17 11:39:22" });
    expect(r.text).not.toContain("172.18.0.1");
    expect(r.text).not.toContain("wage");
  });

  it("shiftbase_list_absences joins the type ids with commas", async () => {
    const r = await run({ "GET /api/absentees": "absentees" }, "shiftbase_list_absences", {
      min_date: "2022-01-01",
      max_date: "2022-12-31",
      status: "Pending",
      absence_type_ids: ["176770", "147188"],
    });
    expect(Object.fromEntries(r.req.query)).toEqual({ min_date: "2022-01-01", max_date: "2022-12-31", status: "Pending", absentee_option_ids: "176770,147188" });
    expect(r.data.absences[0]).toMatchObject({ id: "1968997", status: "Pending", hours: "12.00", reviewed_by_name: "Quinty Ramautar" });
  });

  it("shiftbase_list_absence_types unwraps AbsenteeOption", async () => {
    const r = await run({ "GET /api/absentee_options": "absence-types" }, "shiftbase_list_absence_types");
    expect(r.data.absence_types.map((t: any) => t.option)).toEqual(["Holiday", "National holiday"]);
  });

  it("shiftbase_check_absence_request calls the review endpoint and counts warnings", async () => {
    const r = await run({ "GET /api/absentees/1968997/review": "absence-review" }, "shiftbase_check_absence_request", {
      absence_id: "1968997",
      end_date: "2022-06-01",
    });
    expect(r.req.method).toBe("GET");
    expect(Object.fromEntries(r.req.query)).toEqual({ endDate: "2022-06-01" });
    expect(r.data.checks).toHaveLength(3);
    expect(r.data.warnings).toBe(1);
  });

  it("shiftbase_list_contracts sends the filters", async () => {
    const r = await run({ "GET /api/contracts": "contracts" }, "shiftbase_list_contracts", { user_id: "625996", min_date: "2023-01-01" });
    expect(Object.fromEntries(r.req.query)).toEqual({ user_id: "625996", min_date: "2023-01-01" });
    expect(r.data.contracts[0]).toMatchObject({ id: "1092648", startdate: "2023-05-01", enddate: null });
  });
});

describe("errors", () => {
  it("passes Shiftbase's own message through with a hint, instead of an empty answer", async () => {
    const r = await run({ "GET /api/users": () => ({ status: 403, fixture: "error-forbidden" }) }, "shiftbase_list_employees");
    expect(r.isError).toBe(true);
    expect(r.data.error).toMatch(/HTTP 403 for GET \/users: You do not have permission for this request\..*permissions/);
  });

  it("reports a missing record", async () => {
    const r = await run({ "GET /api/users/851681": () => ({ status: 404, fixture: "error-not-found" }) }, "shiftbase_get_employee", { identifier: "851681" });
    expect(r.isError).toBe(true);
    expect(r.data.error).toMatch(/HTTP 404.*No record found for the id: 851681/);
  });

  it("reports the rate limit with the wait time", async () => {
    const r = await run({ "GET /api/rosters": () => ({ status: 429, body: "", headers: { "Retry-After": "12" } }) }, "shiftbase_list_rosters");
    expect(r.isError).toBe(true);
    expect(r.data.error).toMatch(/HTTP 429.*180 requests per minute; retry after 12 seconds/);
  });

  it("treats meta.status 'error' on a 200 answer as an error", async () => {
    const body = JSON.stringify({ data: [], meta: { status: "error", status_message: "Not implemented", feedback: [{ message: "Not implemented", level: "error" }] } });
    const r = await run({ "GET /api/departments": () => ({ status: 200, body }) }, "shiftbase_list_departments");
    expect(r.isError).toBe(true);
    expect(r.data.error).toMatch(/Not implemented/);
  });

  it("refuses a list answer without a data list", async () => {
    const r = await run({ "GET /api/rosters": () => ({ status: 200, body: JSON.stringify({ meta: { status: "ok" } }) }) }, "shiftbase_list_rosters");
    expect(r.isError).toBe(true);
    expect(r.data.error).toMatch(/without a data list/);
  });

  it("says clearly when no key is set, without calling the API", async () => {
    const fx = mockFetch({});
    const r = await callJson(await connect(makeClient(fx.impl, { apiKey: "" })), "shiftbase_get_account");
    expect(r.isError).toBe(true);
    expect(r.data.error).toMatch(/SHIFTBASE_API_KEY is not set/);
    expect(fx.requests).toHaveLength(0);
  });
});

describe("write lock", () => {
  it("the client refuses anything but GET without SHIFTBASE_ALLOW_WRITE", async () => {
    const fx = mockFetch({});
    await expect(makeClient(fx.impl).request("PUT", "/absentees/1", { json: {} })).rejects.toThrow(/SHIFTBASE_ALLOW_WRITE/);
    expect(fx.requests).toHaveLength(0);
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
    expect(body.result.tools.map((t: { name: string }) => t.name)).toContain("shiftbase_get_account");
    const health = await (await fetch(`${base}/health`)).json();
    expect(JSON.stringify(health)).not.toContain(KEY);
  });
});
