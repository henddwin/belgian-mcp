import { describe, expect, it } from "vitest";
import { endOfBelgianDay, startOfBelgianDay, toStrobboTimestamp, toolNames } from "../src/tools.js";
import { OPENAPI, Recorded, callJson, connect, makeClient, mockFetch } from "./helpers.js";

/** Every request must hit a documented operation, send only documented query parameters and all required ones. */
function assertDocumented(requests: Recorded[]) {
  for (const r of requests) {
    const spec = OPENAPI.operations[r.operation];
    expect(spec, `${r.operation} is not in the OpenAPI document`).toBeDefined();
    const sent = [...new Set(r.query.keys())];
    for (const k of sent) expect(spec.query, `${r.operation} has no query parameter ${k}`).toContain(k);
    for (const k of spec.required.filter((x) => spec.query.includes(x))) expect(sent, `${r.operation} needs ${k}`).toContain(k);
    if (r.body && spec.body) for (const k of Object.keys(r.body)) expect(spec.body, `${r.operation} body has no field ${k}`).toContain(k);
  }
}

async function setup(extra = {}, overrides = {}) {
  const fx = mockFetch(overrides);
  const strobbo = makeClient(fx.impl, extra);
  const client = await connect(strobbo);
  return { fx, client };
}

describe("dates", () => {
  it("turns Belgian business days into UTC timestamps, across DST", () => {
    expect(startOfBelgianDay("2026-12-01")).toBe("2026-11-30T23:00:00.000Z");
    expect(endOfBelgianDay("2026-12-01")).toBe("2026-12-01T22:59:59.999Z");
    expect(startOfBelgianDay("2026-07-01")).toBe("2026-06-30T22:00:00.000Z");
    // 29 March 2026: clocks go forward at 02:00, so the day starts at +01:00 and ends at +02:00.
    expect(startOfBelgianDay("2026-03-29")).toBe("2026-03-28T23:00:00.000Z");
    expect(endOfBelgianDay("2026-03-29")).toBe("2026-03-29T21:59:59.999Z");
    expect(toStrobboTimestamp("2026-12-05T10:00:00+01:00", "start")).toBe("2026-12-05T09:00:00.000Z");
  });
});

describe("tool registry", () => {
  it("registers 16 read tools by default, all annotated read-only", async () => {
    const { client } = await setup();
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual(toolNames(false).sort());
    expect(tools).toHaveLength(16);
    for (const t of tools) {
      expect(t.annotations?.readOnlyHint, t.name).toBe(true);
      expect(t.annotations?.destructiveHint, t.name).toBe(false);
      expect(t.description, t.name).not.toMatch(/^Writes:/);
    }
  });

  it("adds 3 write tools with STROBBO_ALLOW_WRITE=1, described as writes", async () => {
    const { client } = await setup({ allowWrite: true });
    const { tools } = await client.listTools();
    const writes = tools.filter((t) => t.annotations?.readOnlyHint === false);
    expect(writes.map((t) => t.name).sort()).toEqual(["strobbo_create_open_shift", "strobbo_delete_open_shift", "strobbo_import_daily_revenue"]);
    for (const t of writes) expect(t.description).toMatch(/^Writes:/);
    expect(writes.find((t) => t.name === "strobbo_delete_open_shift")?.annotations?.destructiveHint).toBe(true);
  });
});

describe("read tools", () => {
  it("strobbo_check_connection calls /system", async () => {
    const { client, fx } = await setup();
    const { isError, data } = await callJson(client, "strobbo_check_connection");
    expect(isError).toBe(false);
    expect(data).toMatchObject({ connected: true, apiHost: "https://services.strobbo.com/api", authentication: "ApiKey", writesEnabled: false });
    expect(fx.requests.map((r) => r.operation)).toEqual(["GET /system"]);
  });

  it("strobbo_list_workspaces and strobbo_list_statutes unwrap items", async () => {
    const { client, fx } = await setup();
    const ws = await callJson(client, "strobbo_list_workspaces");
    expect(ws.data.total).toBe(2);
    expect(ws.data.items[1].externalNumber).toBe("WS2");
    const st = await callJson(client, "strobbo_list_statutes", { page: 1, size: 50 });
    expect(st.data.items[0].name.fr).toBe("Etudiant");
    expect(st.data.page.totalItems).toBe(1);
    expect(fx.requests[1].query.get("size")).toBe("50");
    assertDocumented(fx.requests);
  });

  it("strobbo_list_employees filters locally and never returns INSZ or bank data", async () => {
    const { client, fx } = await setup();
    const all = await callJson(client, "strobbo_list_employees");
    expect(all.data.total).toBe(2); // inactive left out by default
    expect(JSON.stringify(all.data)).not.toContain("00000000097");
    expect(JSON.stringify(all.data)).not.toContain("BE00");
    const ws = await callJson(client, "strobbo_list_employees", { workspaceExternalNumber: "WS2" });
    expect(ws.data.items.map((e: any) => e.name)).toEqual(["Jane Roe"]);
    const s = await callJson(client, "strobbo_list_employees", { search: "kok", activeOnly: false, modifiedSince: "2026-12-01", includeWorkareas: true });
    expect(s.data.items[0]).toMatchObject({ employeeCompanyId: 11, statute: "Arbeider", mainWorkspaceExternalNumber: "WS1" });
    expect(s.data.items[0].workareas[0].workArea).toBe("Keuken");
    const last = fx.requests.at(-1)!;
    expect(last.query.get("modificationDate")).toBe("2026-11-30T23:00:00.000Z");
    expect(last.query.get("includeWorkareas")).toBe("true");
    assertDocumented(fx.requests);
  });

  it("strobbo_list_employees asks for work areas when filtering on a workspace, so non-main workspaces match", async () => {
    const employees = [
      { employeeCompanyId: 21, displayName: "Main Elsewhere", isActive: true, mainWorkspace: { id: 2, name: "Bar Proef", externalNumber: "WS2" } },
      { employeeCompanyId: 22, displayName: "Only WS2", isActive: true, mainWorkspace: { id: 2, name: "Bar Proef", externalNumber: "WS2" } },
    ];
    const { client, fx } = await setup({}, {
      "GET /employees": (r: Recorded) => ({
        status: 200,
        body:
          r.query.get("includeWorkareas") === "true"
            ? [{ ...employees[0], workareas: [{ workspaceExternalNumber: "WS1", workArea: "Keuken" }] }, { ...employees[1], workareas: [] }]
            : employees,
      }),
    });
    const res = await callJson(client, "strobbo_list_employees", { workspaceExternalNumber: "WS1" });
    expect(fx.requests[0].query.get("includeWorkareas")).toBe("true");
    expect(res.data.items.map((e: any) => e.employeeCompanyId)).toEqual([21]);
    expect(res.data.items[0].workareas).toBeUndefined(); // only returned when includeWorkareas was asked
    assertDocumented(fx.requests);
  });

  it("strobbo_get_employee hides sensitive fields unless allowed", async () => {
    const hidden = await setup();
    const h = await callJson(hidden.client, "strobbo_get_employee", { employeeCompanyId: 11 });
    expect(h.data).toMatchObject({ nationalInsuranceNumber: "[hidden]", bankAccountNumber: "[hidden]", birthDate: "[hidden]", email: "john.doe@example.test" });
    expect(hidden.fx.requests[0].path).toBe("/employees/11");
    const shown = await setup({ includeSensitive: true });
    const s = await callJson(shown.client, "strobbo_get_employee", { employeeCompanyId: 11 });
    expect(s.data.nationalInsuranceNumber).toBe("00000000097");
    assertDocumented([...hidden.fx.requests, ...shown.fx.requests]);
  });

  it("strobbo_list_employments passes the period as startDate/endDate", async () => {
    const { client, fx } = await setup();
    const { isError } = await callJson(client, "strobbo_list_employments", { employeeCompanyId: 11, dateFrom: "2026-01-01", dateTo: "2026-12-31" });
    expect(isError).toBe(false);
    expect(fx.requests[0].path).toBe("/employees/11/employments");
    expect(fx.requests[0].query.get("startDate")).toBe("2025-12-31T23:00:00.000Z");
    expect(fx.requests[0].query.get("endDate")).toBe("2026-12-31T22:59:59.999Z");
    assertDocumented(fx.requests);
  });

  it("strobbo_list_planning totals planned hours net of breaks", async () => {
    const { client, fx } = await setup();
    const { data } = await callJson(client, "strobbo_list_planning", { dateFrom: "2026-12-05", dateTo: "2026-12-06", confirmed: true });
    expect(data.summary.shifts).toBe(3);
    expect(data.summary.plannedHours).toBe(17.5);
    expect(data.summary.perDay).toEqual([
      { businessDate: "2026-12-05", shifts: 2, plannedHours: 13.5 },
      { businessDate: "2026-12-06", shifts: 1, plannedHours: 4 },
    ]);
    expect(data.summary.perEmployee[0]).toMatchObject({ employeeId: 11, shifts: 2, plannedHours: 11.5 });
    expect(data.items[0].employee.nationalInsuranceNumber).toBe("[hidden]");
    expect(fx.requests[0].query.get("dateFrom")).toBe("2026-12-04T23:00:00.000Z");
    expect(fx.requests[0].query.get("dateTo")).toBe("2026-12-06T22:59:59.999Z");
    expect(fx.requests[0].query.get("confirmed")).toBe("true");
    const one = await callJson(client, "strobbo_list_planning", { dateFrom: "2026-12-05", dateTo: "2026-12-06", employeeId: 12 });
    expect(one.data.summary.plannedHours).toBe(6);
    assertDocumented(fx.requests);
  });

  it("strobbo_list_open_shifts sends the required page and size", async () => {
    const { client, fx } = await setup();
    const { data } = await callJson(client, "strobbo_list_open_shifts", { dateFrom: "2026-12-24", dateTo: "2026-12-31", workspaceExternalNumber: "WS1" });
    expect(data.items[0]).toMatchObject({ id: 77, remainingAmount: 1, status: "AVAILABLE" });
    expect(fx.requests[0].query.get("page")).toBe("1");
    expect(fx.requests[0].query.get("size")).toBe("100");
    expect(fx.requests[0].query.get("dateFrom")).toBe("2026-12-24");
    assertDocumented(fx.requests);
  });

  it("strobbo_get_staffing_report counts understaffed slots", async () => {
    const { client, fx } = await setup();
    const { data } = await callJson(client, "strobbo_get_staffing_report", { dateFrom: "2026-12-05", dateTo: "2026-12-05", workareas: [5, 6] });
    expect(data.understaffedSlots).toBe(1);
    expect(fx.requests[0].operation).toBe("GET /planning/report");
    expect(fx.requests[0].query.getAll("workareas")).toEqual(["5", "6"]);
    expect(fx.requests[0].query.get("durationInMinutes")).toBe("60");
    assertDocumented(fx.requests);
  });

  it("strobbo_list_time_registrations sums worked hours and flags open and manual clockings", async () => {
    const { client, fx } = await setup();
    const { data } = await callJson(client, "strobbo_list_time_registrations", { dateFrom: "2026-12-05", dateTo: "2026-12-05", employeeId: 11 });
    expect(data.summary).toEqual({ registrations: 2, workedHours: 7.5, open: 1, notValidated: 1, manual: 1 });
    expect(data.items[0].gpsLocationClockIn).toBe("[hidden]");
    expect(fx.requests[0].query.get("employeeId")).toBe("11");
    assertDocumented(fx.requests);
  });

  it("strobbo_get_worked_hours_totals sends plain dates", async () => {
    const { client, fx } = await setup();
    const { data } = await callJson(client, "strobbo_get_worked_hours_totals", { dateFrom: "2026-12-01", dateTo: "2026-12-31" });
    expect(data.totalWorkedHours).toBe(11.5);
    expect(fx.requests[0].query.get("dateTo")).toBe("2026-12-31");
    assertDocumented(fx.requests);
  });

  it("strobbo_list_absences repeats status and counts per status", async () => {
    const { client, fx } = await setup();
    const { data } = await callJson(client, "strobbo_list_absences", { dateFrom: "2026-12-20", dateTo: "2026-12-31", status: ["REQUESTED", "APPROVED"] });
    expect(data.byStatus).toEqual({ APPROVED: 1, REQUESTED: 1 });
    expect(fx.requests[0].query.getAll("status")).toEqual(["REQUESTED", "APPROVED"]);
    expect(data.items[0].employee.nationalInsuranceNumber).toBe("[hidden]");
    assertDocumented(fx.requests);
  });

  it("strobbo_list_absences reports an unknown answer shape instead of guessing", async () => {
    const { client } = await setup({}, { "GET /absences": { status: 200, body: { weird: true } } });
    const { isError, data } = await callJson(client, "strobbo_list_absences", { dateFrom: "2026-12-20", dateTo: "2026-12-31" });
    expect(isError).toBe(true);
    expect(data.error).toMatch(/shape this server does not know/);
  });

  it("strobbo_get_payroll_data totals per wage code and hides INSZ", async () => {
    const { client, fx } = await setup();
    const { data } = await callJson(client, "strobbo_get_payroll_data", { dateFrom: "2026-12-01", dateTo: "2026-12-31", employeeNumber: "100001" });
    expect(data.summary.byWageCode).toEqual([
      { wageCode: "1010", lines: 2, amount: 11.5 },
      { wageCode: "2020", lines: 1, amount: 6 },
    ]);
    expect(data.items[0].inss).toBe("[hidden]");
    expect(fx.requests[0].query.get("employeeNumber")).toBe("100001");
    assertDocumented(fx.requests);
  });

  it("strobbo_list_payroll_closures", async () => {
    const { client, fx } = await setup();
    const { data } = await callJson(client, "strobbo_list_payroll_closures", { dateFrom: "2026-11-01", dateTo: "2026-12-31" });
    expect(data.items[0].endOn).toBe("2026-11-30");
    assertDocumented(fx.requests);
  });

  it("strobbo_get_cost_overview totals per workspace", async () => {
    const { client, fx } = await setup();
    const { data } = await callJson(client, "strobbo_get_cost_overview", { dateFrom: "2026-12-05", dateTo: "2026-12-05" });
    expect(data.summary).toEqual({
      hoursWorked: 9.5,
      cost: 210.25,
      perWorkspace: [
        { workspace: "Brasserie Voorbeeld", hoursWorked: 7.5, cost: 170.25 },
        { workspace: "Bar Proef", hoursWorked: 2, cost: 40 },
      ],
    });
    assertDocumented(fx.requests);
  });

  it("strobbo_get_report maps the report name to its endpoint and hides social security numbers", async () => {
    const { client, fx } = await setup();
    const rev = await callJson(client, "strobbo_get_report", { report: "revenue", dateFrom: "2026-12-05", dateTo: "2026-12-05", language: "nl" });
    expect(rev.data.items[0].actualEmployeeCostPercentage).toBe(37.5);
    const lb = await callJson(client, "strobbo_get_report", { report: "leave-balance", dateFrom: "2026-01-01", dateTo: "2026-12-31" });
    expect(lb.data.items[0].socialSecurity).toBe("[hidden]");
    expect(fx.requests.map((r) => r.operation)).toEqual(["GET /reporting/revenue", "GET /reporting/leave-balance"]);
    expect(fx.requests[0].query.get("language")).toBe("nl");
    assertDocumented(fx.requests);
  });
});

describe("write tools (STROBBO_ALLOW_WRITE=1)", () => {
  it("strobbo_create_open_shift posts the documented body", async () => {
    const { client, fx } = await setup({ allowWrite: true });
    const { isError, data } = await callJson(client, "strobbo_create_open_shift", {
      workareaExternalId: 100,
      workareaExternalNumber: "K",
      date: "2026-12-31",
      startTime: "17:00",
      endTime: "23:00",
      breakTime: "00:30",
      requiredAmount: 2,
    });
    expect(isError).toBe(false);
    expect(data.id).toBe(78);
    expect(fx.requests[0].method).toBe("POST");
    expect(fx.requests[0].body).toMatchObject({ workareaExternalNumber: "K", requiredAmount: 2, breakTime: "00:30" });
    assertDocumented(fx.requests);
  });

  it("strobbo_delete_open_shift deletes by id", async () => {
    const { client, fx } = await setup({ allowWrite: true }, { "DELETE /planning/open-worktimes/{openWorktimeId}": { status: 204 } });
    const { data } = await callJson(client, "strobbo_delete_open_shift", { openWorktimeId: 77 });
    expect(data).toEqual({ deleted: true, openWorktimeId: 77 });
    expect(fx.requests[0].path).toBe("/planning/open-worktimes/77");
    assertDocumented(fx.requests);
  });

  it("strobbo_import_daily_revenue sends the workspace by external number", async () => {
    const { client, fx } = await setup({ allowWrite: true });
    const { isError } = await callJson(client, "strobbo_import_daily_revenue", {
      date: "2026-12-05",
      workspaceExternalNumber: "WS1",
      revenue: { actual: { net: 100, tax: 21, gross: 121 } },
    });
    expect(isError).toBe(false);
    expect(fx.requests[0].body).toEqual({ date: "2026-12-05", workspace: { externalNumber: "WS1" }, revenue: { actual: { net: 100, tax: 21, gross: 121 } } });
    assertDocumented(fx.requests);
  });

  it("strobbo_import_daily_revenue surfaces Strobbo's 409 code and message", async () => {
    const { client } = await setup(
      { allowWrite: true },
      { "POST /revenue/daily": { status: 409, body: { code: "WORKSPACE_NOT_FOUND", message: "No workspace with external number WS9" } } },
    );
    const { isError, data } = await callJson(client, "strobbo_import_daily_revenue", { date: "2026-12-05", workspaceExternalNumber: "WS9" });
    expect(isError).toBe(true);
    expect(data.error).toMatch(/HTTP 409.*WORKSPACE_NOT_FOUND: No workspace with external number WS9/);
  });

  it("write tools do not exist without STROBBO_ALLOW_WRITE", async () => {
    const { client, fx } = await setup();
    const res: any = await client.callTool({ name: "strobbo_import_daily_revenue", arguments: { date: "2026-12-05", workspaceExternalNumber: "WS1" } });
    expect(res.isError).toBe(true);
    expect(fx.requests).toHaveLength(0);
  });
});
