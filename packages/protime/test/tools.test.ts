// Offline tests of the client and every tool, against the documented sample responses in test/fixtures.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Server } from "node:http";
import { buildFilter, buildQuery, configFromEnv, normalizeScope, normalizeTenant } from "../src/client.js";
import { createApp, isAuthorized } from "../src/http.js";
import { ACCESS_TOKEN, API_ORIGIN, CLIENT_SECRET, P, TOKEN_URL, callJson, connect, makeClient, mockFetch, withToken, type Routes } from "./helpers.js";

async function run(routes: Routes, tool: string, args: Record<string, unknown> = {}) {
  const fx = mockFetch(withToken(routes));
  const r = await callJson(await connect(makeClient(fx.impl)), tool, args);
  const api = fx.requests.filter((q) => q.url.startsWith(API_ORIGIN));
  return { ...r, fx, req: api[0] };
}

describe("config", () => {
  it("reads env vars; defaults to production and the general read scope; writes are off unless asked", () => {
    expect(configFromEnv({ PROTIME_TENANT: " Acme ", PROTIME_CLIENT_ID: "id", PROTIME_CLIENT_SECRET: "s" })).toMatchObject({
      tenant: "acme",
      clientId: "id",
      clientSecret: "s",
      scope: "connector-protimeapi-all.read",
      environment: "production",
      allowWrite: false,
    });
    expect(configFromEnv({ PROTIME_ENVIRONMENT: "sandbox" }).environment).toBe("sandbox");
    expect(configFromEnv({ PROTIME_ALLOW_WRITE: "1" }).allowWrite).toBe(true);
    expect(() => configFromEnv({ PROTIME_ENVIRONMENT: "staging" })).toThrow(/production" or "sandbox/);
  });

  it("accepts only a tenant name, never a host or URL", () => {
    expect(normalizeTenant("acme")).toBe("acme");
    for (const bad of ["acme.evil.test", "https://acme.myprotime.eu", "acme/x", "acme:443", "-acme", "a b"]) {
      expect(() => normalizeTenant(bad), bad).toThrow(/tenant name only/);
    }
  });

  it("checks scopes against the documented naming pattern", () => {
    expect(normalizeScope("")).toBe("connector-protimeapi-all.read");
    expect(normalizeScope(" connector-protimeapi-clockings.read  connector-protimeapi-people.read ")).toBe(
      "connector-protimeapi-clockings.read connector-protimeapi-people.read",
    );
    expect(() => normalizeScope("openid")).toThrow(/unexpected scope/);
  });

  it("builds filters in the documented grammar and encodes them as %20 and %27", () => {
    expect(buildFilter({ personIds: [1, 2], dateFrom: "2026-01-01", dateTo: "2026-01-31", multiple: { kind: ["InOut", "Reason"] } })).toBe(
      "person in (1, 2) and date ge '2026-01-01' and date le '2026-01-31' and kind in ('InOut', 'Reason')",
    );
    expect(buildFilter({})).toBeUndefined();
    expect(buildQuery({ filter: "date ge '2026-01-01'", x: undefined })).toBe("?filter=date%20ge%20%272026-01-01%27");
  });
});

describe("authentication", () => {
  it("protime_get_status requests a client-credentials token with the scope and reports the granted scopes", async () => {
    const fx = mockFetch(withToken({}));
    const r = await callJson(await connect(makeClient(fx.impl)), "protime_get_status");
    expect(r.isError).toBe(false);
    const t = fx.requests[0];
    expect(t.method).toBe("POST");
    expect(t.url).toBe(TOKEN_URL);
    expect(t.headers["Content-Type"]).toBe("application/x-www-form-urlencoded");
    expect(Object.fromEntries(new URLSearchParams(t.body))).toEqual({
      grant_type: "client_credentials",
      client_id: "test-client-id",
      client_secret: CLIENT_SECRET,
      scope: "connector-protimeapi-all.read",
    });
    expect(r.data).toMatchObject({
      connected: true,
      tenant: "acme",
      environment: "production",
      grantedScopes: ["connector-protimeapi-clockings.read"],
      tokenExpiresInSeconds: 1800,
      writesEnabled: false,
    });
    expect(r.text).not.toContain(CLIENT_SECRET);
    expect(r.text).not.toContain(ACCESS_TOKEN);
  });

  it("uses the sandbox domains when PROTIME_ENVIRONMENT is sandbox", async () => {
    const fx = mockFetch({ "POST /tenants/acme/connect/token": "token", [`GET ${P}/departments`]: "departments" });
    await callJson(await connect(makeClient(fx.impl, { environment: "sandbox" })), "protime_list_departments");
    expect(fx.requests.map((q) => q.url)).toEqual([
      "https://authentication.myprotimesandbox.eu/tenants/acme/connect/token",
      "https://acme.myprotimesandbox.eu/connector/protimeapi/api/v1/departments",
    ]);
  });

  it("sends the token as a Bearer header with the required User-Agent, and reuses it", async () => {
    const fx = mockFetch(withToken({ [`GET ${P}/departments`]: "departments", [`GET ${P}/shift-definitions`]: "shift-definitions" }));
    const mcp = await connect(makeClient(fx.impl));
    await callJson(mcp, "protime_list_departments");
    await callJson(mcp, "protime_list_shift_definitions");
    expect(fx.calls()).toEqual(["POST /tenants/acme/connect/token", `GET ${P}/departments`, `GET ${P}/shift-definitions`]);
    const api = fx.requests[1];
    expect(api.headers.Authorization).toBe(`Bearer ${ACCESS_TOKEN}`);
    expect(api.headers["User-Agent"]).toMatch(/^belgian-mcp-protime\/0\.1\.0 \(.+\)$/);
    expect(api.url).not.toContain(CLIENT_SECRET);
    expect(api.url).not.toContain(ACCESS_TOKEN);
  });

  it("fetches a new token once when the API answers 401", async () => {
    const fx = mockFetch(
      withToken({
        [`GET ${P}/departments`]: (_q, n) => (n === 1 ? { status: 401, body: JSON.stringify({ error: { code: "Unauthorized", message: "expired" } }) } : { fixture: "departments" }),
      }),
    );
    const r = await callJson(await connect(makeClient(fx.impl)), "protime_list_departments");
    expect(r.isError).toBe(false);
    expect(fx.calls()).toEqual(["POST /tenants/acme/connect/token", `GET ${P}/departments`, "POST /tenants/acme/connect/token", `GET ${P}/departments`]);
  });

  it("explains invalid_scope from the token endpoint", async () => {
    const fx = mockFetch({ "POST /tenants/acme/connect/token": () => ({ status: 400, fixture: "error-invalid-scope" }) });
    const r = await callJson(await connect(makeClient(fx.impl)), "protime_get_status");
    expect(r.isError).toBe(true);
    expect(r.data.error).toMatch(/HTTP 400\): invalid_scope\..*not entitled.*PROTIME_SCOPE/);
    expect(r.text).not.toContain(CLIENT_SECRET);
  });

  it("says clearly which variables are missing, without calling Protime", async () => {
    const fx = mockFetch({});
    const r = await callJson(await connect(makeClient(fx.impl, { tenant: "", clientSecret: "" })), "protime_get_status");
    expect(r.isError).toBe(true);
    expect(r.data.error).toMatch(/PROTIME_TENANT, PROTIME_CLIENT_SECRET are not set/);
    expect(fx.requests).toHaveLength(0);
  });
});

describe("read tools", () => {
  it("protime_list_people sends a person filter and leaves out sensitive fields", async () => {
    const r = await run({ [`GET ${P}/people`]: "people" }, "protime_list_people", { person_ids: [1234, 1235] });
    expect(r.req.query.get("filter")).toBe("person in (1234, 1235)");
    expect(r.req.url).toContain("filter=person%20in%20(1234%2C%201235)");
    expect(r.data.people[0]).toMatchObject({ id: 1234, firstName: "John", lastName: "Doe", employeeNumber: "EMP1234", inServiceDate: "2021-01-15" });
    for (const f of ["socialSecurityNumber", "registerNumber", "bankAccount", "passportNumber", "pinCode", "badgeNumber", "birthDate", "address", "hourlyRate"]) {
      expect(r.data.people[0], f).not.toHaveProperty(f);
    }
    expect(r.text).not.toContain("85052012345");
    expect(r.data.next_link).toMatch(/^\/connector\/protimeapi\/api\/v1\/people\?/);
  });

  it("protime_list_people without filter sends no filter parameter", async () => {
    const r = await run({ [`GET ${P}/people`]: "people" }, "protime_list_people");
    expect(r.req.url).toBe(`${API_ORIGIN}${P}/people`);
  });

  it("follows a next_link of the same collection, encoding its raw spaces and quotes", async () => {
    const link = `${P}/clockings?person eq 31 and date ge '2024-02-01'&continuationToken=abc`;
    const r = await run({ [`GET ${P}/clockings`]: "clockings" }, "protime_list_clockings", { next_link: link });
    expect(r.isError).toBe(false);
    expect(r.req.url).toBe(`${API_ORIGIN}${P}/clockings?person%20eq%2031%20and%20date%20ge%20%272024-02-01%27&continuationToken=abc`);
  });

  it("refuses a next_link of another collection or host", async () => {
    for (const link of [`${P}/people?x=1`, "https://evil.test/connector/protimeapi/api/v1/clockings?x=1", `//evil.test${P}/clockings?x`]) {
      const r = await run({}, "protime_list_clockings", { next_link: link });
      expect(r.isError, link).toBe(true);
      expect(r.req, link).toBeUndefined();
    }
  });

  it("protime_get_person reads one person by id", async () => {
    const r = await run({ [`GET ${P}/people/1234`]: "person" }, "protime_get_person", { person_id: 1234 });
    expect(r.data.person).toMatchObject({ id: 1234, email: "john.doe@protime.com" });
    expect(r.data.person).not.toHaveProperty("socialSecurityNumber");
  });

  it("protime_list_departments sends no filter (the endpoint rejects one)", async () => {
    const r = await run({ [`GET ${P}/departments`]: "departments" }, "protime_list_departments");
    expect(r.req.url).toBe(`${API_ORIGIN}${P}/departments`);
    expect(r.data.departments.map((d: any) => d.id)).toEqual([721, 723, 725]);
  });

  it("protime_list_clockings builds the date, person and kind filter and drops GPS", async () => {
    const r = await run({ [`GET ${P}/clockings`]: "clockings" }, "protime_list_clockings", {
      date_from: "2024-02-01",
      date_to: "2024-03-31",
      person_ids: [31],
      kinds: ["InOut", "Reason"],
    });
    expect(r.req.query.get("filter")).toBe("person in (31) and date ge '2024-02-01' and date le '2024-03-31' and kind in ('InOut', 'Reason')");
    expect(r.data.returned).toBe(4);
    expect(r.data.clockings[0]).toMatchObject({ id: 7282, timeOfDayInMinutes: 855, kind: "InOut", status: "Active" });
    expect(r.data.clockings[0]).not.toHaveProperty("geolocation");
  });

  it("protime_list_clockings needs a date range of at most one year, checked before calling", async () => {
    for (const args of [{}, { date_from: "2024-01-01" }, { date_from: "2024-03-01", date_to: "2024-02-01" }, { date_from: "2024-01-01", date_to: "2025-06-01" }]) {
      const r = await run({}, "protime_list_clockings", args);
      expect(r.isError, JSON.stringify(args)).toBe(true);
      expect(r.fx.requests, JSON.stringify(args)).toHaveLength(0);
    }
  });

  it("protime_list_absences sends the date range", async () => {
    const r = await run({ [`GET ${P}/absences`]: "absences" }, "protime_list_absences", { date_from: "2025-07-01", date_to: "2025-07-31" });
    expect(r.req.query.get("filter")).toBe("date ge '2025-07-01' and date le '2025-07-31'");
    expect(r.data.absences[0]).toMatchObject({ id: 186, approvalLevel: "Approved", durationInMinutes: 480 });
  });

  it("protime_list_absence_definitions sends no filter", async () => {
    const r = await run({ [`GET ${P}/absence-definitions`]: "absence-definitions" }, "protime_list_absence_definitions");
    expect(r.req.url).toBe(`${API_ORIGIN}${P}/absence-definitions`);
    expect(r.data.absence_definitions[0]).toMatchObject({ id: 1010, code: "VAC" });
  });

  it("protime_list_calculated_totals sends person and dates", async () => {
    const r = await run({ [`GET ${P}/calculated-totals`]: "calculated-totals" }, "protime_list_calculated_totals", {
      date_from: "2025-09-01",
      date_to: "2025-09-30",
      person_ids: [7427],
    });
    expect(r.req.query.get("filter")).toBe("person in (7427) and date ge '2025-09-01' and date le '2025-09-30'");
    expect(r.data.totals[0]).toMatchObject({ person: { id: 7427 }, flextimeBalanceInMinutes: 600 });
  });

  it("protime_list_assignments allows a range longer than a year (no documented maximum)", async () => {
    const r = await run({ [`GET ${P}/assignments`]: "assignments" }, "protime_list_assignments", { date_from: "2025-01-01", date_to: "2026-06-30" });
    expect(r.isError).toBe(false);
    expect(r.req.query.get("filter")).toBe("date ge '2025-01-01' and date le '2026-06-30'");
    expect(r.data.assignments[0]).toMatchObject({ id: 1234, startTimeInMinutes: 480, endTimeInMinutes: 1020 });
  });

  it("protime_list_validation_requests calls hours-to-validate-requests", async () => {
    const r = await run({ [`GET ${P}/hours-to-validate-requests`]: "validation-requests" }, "protime_list_validation_requests", {
      date_from: "2025-01-01",
      date_to: "2025-01-31",
    });
    expect(r.req.path).toBe(`${P}/hours-to-validate-requests`);
    expect(r.data.requests.map((x: any) => x.status)).toEqual(["Requested", "Approved"]);
  });

  it("protime_list_contracts sends an optional person filter", async () => {
    const r = await run({ [`GET ${P}/contracts`]: "contracts" }, "protime_list_contracts", { person_ids: [5] });
    expect(r.req.query.get("filter")).toBe("person in (5)");
    expect(r.data.contracts[1]).toMatchObject({ kind: "Addendum", parentContract: { id: 186 } });
  });

  it("protime_list_shift_definitions returns the page and its next_link", async () => {
    const r = await run({ [`GET ${P}/shift-definitions`]: "shift-definitions" }, "protime_list_shift_definitions");
    expect(r.data.shift_definitions.map((s: any) => s.code)).toEqual(["MORN", "EVE", "NIGHT"]);
    expect(r.data.next_link).toMatch(/continuationToken=/);
  });
});

describe("errors", () => {
  it("passes Protime's error and reasons through instead of an empty answer", async () => {
    const r = await run({ [`GET ${P}/absences`]: () => ({ status: 400, fixture: "error-bad-request" }) }, "protime_list_absences", {
      date_from: "2025-01-01",
      date_to: "2025-01-02",
    });
    expect(r.isError).toBe(true);
    expect(r.data.error).toMatch(/HTTP 400 for GET \/connector\/protimeapi\/api\/v1\/absences: BadRequest: The request was invalid \(The provided date range is invalid\)/);
  });

  it("reports a missing person", async () => {
    const r = await run({ [`GET ${P}/people/9`]: () => ({ status: 404, fixture: "error-not-found" }) }, "protime_get_person", { person_id: 9 });
    expect(r.isError).toBe(true);
    expect(r.data.error).toMatch(/HTTP 404.*NotFound: No data was found for the request/);
  });

  it("explains a 403 with the granted scopes", async () => {
    const r = await run({ [`GET ${P}/people`]: () => ({ status: 403, body: JSON.stringify({ error: { code: "Forbidden", message: "no scope" } }) }) }, "protime_list_people");
    expect(r.data.error).toMatch(/HTTP 403.*Granted scopes: "connector-protimeapi-clockings.read"/);
  });

  it("reports throttling with the wait time", async () => {
    const r = await run(
      { [`GET ${P}/departments`]: () => ({ status: 429, body: JSON.stringify({ error: { code: "TooManyRequests", message: "slow down" } }), headers: { "Retry-After": "60" } }) },
      "protime_list_departments",
    );
    expect(r.data.error).toMatch(/HTTP 429.*TooManyRequests.*retry after 60 seconds/);
  });

  it("refuses a list answer without a value list", async () => {
    const r = await run({ [`GET ${P}/departments`]: () => ({ status: 200, body: "{}" }) }, "protime_list_departments");
    expect(r.isError).toBe(true);
    expect(r.data.error).toMatch(/without a value list/);
  });
});

describe("write lock", () => {
  it("the client refuses anything but GET without PROTIME_ALLOW_WRITE", async () => {
    const fx = mockFetch({});
    await expect(makeClient(fx.impl).request("POST", `${P}/clockings`, {})).rejects.toThrow(/PROTIME_ALLOW_WRITE/);
    expect(fx.requests).toHaveLength(0);
  });

  it("the client refuses paths outside the API", async () => {
    const fx = mockFetch({});
    await expect(makeClient(fx.impl).request("GET", "/connect/token")).rejects.toThrow(/unexpected Protime path/);
    await expect(makeClient(fx.impl).request("GET", `${P}/../../x`)).rejects.toThrow(/unexpected Protime path/);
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
    expect(body.result.tools.map((t: { name: string }) => t.name)).toContain("protime_get_status");
    const health = await (await fetch(`${base}/health`)).json();
    expect(JSON.stringify(health)).not.toContain(KEY);
  });
});
