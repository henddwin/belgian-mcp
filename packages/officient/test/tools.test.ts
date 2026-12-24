import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { describe, expect, it } from "vitest";
import type { OfficientClient } from "../src/client.js";
import { createServer, monthsBetween } from "../src/tools.js";
import { makeClient, paged, reply, type Handler } from "./fake.js";

const TODAY = "2026-12-15";

async function connect(client: OfficientClient, allowWrite = false) {
  const server = createServer(client, { allowWrite, today: () => TODAY });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(a);
  const mcp = new Client({ name: "test", version: "0" });
  await mcp.connect(b);
  return mcp;
}

async function callJson(mcp: Client, name: string, args: Record<string, unknown> = {}) {
  const res: any = await mcp.callTool({ name, arguments: args });
  if (res.isError) throw new Error(res.content[0].text);
  return JSON.parse(res.content[0].text);
}

// synthetic people, shaped after the documented list-people sample
const PEOPLE = [
  { id: 264, name: "Walter White", email: "walter@example.com", role_name: "Chemist", archived: 0, payroll_provider: "DemoPayroll", linked_payroll_provider_external_id: "123", linked_integration_alias: "DM" },
  { id: 265, name: "Jesse Pinkman", email: "jesse@example.com", role_name: "Assistant", archived: 0, payroll_provider: "", linked_payroll_provider_external_id: "", linked_integration_alias: "" },
];
const people: Record<string, Handler> = { "GET /people/list": paged(PEOPLE, true) };

const event = (o: Record<string, unknown>) => ({
  id: 1,
  name: "Verlof",
  event_type: "custom",
  custom_day_off_type_id: "80",
  duration_minutes: 456,
  start_time_minutes: 540,
  type: "time_off",
  working: 0,
  status: "approved",
  color: "a24689",
  ...o,
});

describe("tool registry", () => {
  it("is read-only by default", async () => {
    const mcp = await connect(makeClient({}).client);
    const { tools } = await mcp.listTools();
    const names = tools.map((t) => t.name);
    expect(names).toContain("officient_list_people");
    expect(names).not.toContain("officient_add_person");
    expect(names).toHaveLength(21);
    for (const t of tools) {
      expect(t.name).toMatch(/^officient_[a-z]+(_[a-z0-9]+)+$/);
      expect(t.description?.startsWith("Writes:")).toBe(false);
      expect(t.description!.length).toBeGreaterThan(60);
      expect(t.annotations?.readOnlyHint).toBe(true);
    }
  });

  it("exposes write tools only with allowWrite, each starting with 'Writes:'", async () => {
    const mcp = await connect(makeClient({}).client, true);
    const { tools } = await mcp.listTools();
    const writes = tools.filter((t) => t.description?.startsWith("Writes:"));
    expect(writes.map((t) => t.name).sort()).toEqual([
      "officient_add_calendar_event",
      "officient_add_person",
      "officient_delete_calendar_event",
      "officient_request_contract_signature",
      "officient_set_person_role",
    ]);
    for (const t of writes) expect(t.annotations?.readOnlyHint).toBe(false);
    expect(tools.find((t) => t.name === "officient_delete_calendar_event")?.annotations?.destructiveHint).toBe(true);
    expect(tools.find((t) => t.name === "officient_request_contract_signature")?.description).toMatch(/sends an email/);
    expect(tools.filter((t) => !t.description?.startsWith("Writes:")).every((t) => t.annotations?.readOnlyHint === true)).toBe(true);
  });

  it("returns upstream errors as tool errors with status and message", async () => {
    const { client } = makeClient({ "GET /people/9/detail": () => reply(400, { status_code: 400, reason_phrase: "Employee not found or you have no access" }) });
    const mcp = await connect(client);
    const res: any = await mcp.callTool({ name: "officient_get_person", arguments: { person_id: 9 } });
    expect(res.isError).toBe(true);
    expect(res.content[0].text).toBe("Officient GET /people/9/detail failed (400): Employee not found or you have no access");
  });
});

describe("analytics header", () => {
  it("sends the documented X-Officient-Tool-Name header with the tool name", async () => {
    const { client, calls } = makeClient({ "GET /teams/list": () => ({ data: [] }) });
    await callJson(await connect(client), "officient_list_teams");
    expect(calls[0].headers["X-Officient-Client-Type"]).toBe("mcp");
    expect(calls[0].headers["X-Officient-Tool-Name"]).toBe("officient_list_teams");
  });
});

describe("people", () => {
  it("lists people with archived as a boolean and the total", async () => {
    const { client, calls } = makeClient(people);
    const out = await callJson(await connect(client), "officient_list_people", { include_archived: true });
    expect(out.total_record_count).toBe(2);
    expect(out.people[0]).toEqual({ id: 264, name: "Walter White", email: "walter@example.com", role_name: "Chemist", archived: false, payroll_provider: "DemoPayroll", linked_payroll_provider_external_id: "123", linked_integration_alias: "DM" });
    expect(calls[0].query).toEqual({ include_archived: "1", page: "0" });
  });

  it("searches and never echoes the national number", async () => {
    const { client, calls } = makeClient({
      "GET /people/search": () => [{ id: 216742, deleted: 0, name: "John Doe", national_number: "82146126684", email: "john@doe.net", matched_on: "name" }],
    });
    const mcp = await connect(client);
    const out = await callJson(mcp, "officient_search_people", { name: "John" });
    expect(out).toEqual({ count: 1, people: [{ id: 216742, name: "John Doe", email: "john@doe.net", deleted: false, matched_on: "name" }] });
    expect(calls[0].query).toEqual({ name: "John" });
    await expect(callJson(mcp, "officient_search_people", {})).rejects.toThrow(/at least one/);
  });

  it("hides sensitive person fields unless asked", async () => {
    const detail = {
      id: 264,
      deleted: 0,
      name: "Walter White",
      email: "walter@example.com",
      national_number: "90.12.12-001.61",
      bank_account_iban: "BE68 5390 0754 7034",
      bank_account_bic: "KREDBEBB",
      civil_state: "married",
      dependent_children: 1,
      avatar: "https://www.gravatar.com/avatar/x",
      birthdate: "1966-12-31",
      team: { id: 4, name: "R&D team" },
      employment: { first_employment_date: "2019-08-12", last_employment_date: null },
      current_role: { name: "Chemist", start_date: "2008-01-15" },
      current_reports_to: { person_id: 263, person_name: "Gustavo Fring", start_date: "2009-02-14" },
    };
    const { client } = makeClient({ "GET /people/264/detail": () => ({ data: detail }) });
    const mcp = await connect(client);
    const hidden = await callJson(mcp, "officient_get_person", { person_id: 264 });
    expect(hidden.national_number).toBeUndefined();
    expect(hidden.bank_account_iban).toBeUndefined();
    expect(hidden.civil_state).toBeUndefined();
    expect(hidden.avatar).toBeUndefined();
    expect(hidden.sensitive_fields_hidden).toBe(true);
    expect(hidden.team.name).toBe("R&D team");
    expect(hidden.employment.first_employment_date).toBe("2019-08-12");
    const full = await callJson(mcp, "officient_get_person", { person_id: 264, include_sensitive: true });
    expect(full.national_number).toBe("90.12.12-001.61");
    expect(full.sensitive_fields_hidden).toBeUndefined();
  });

  it("returns only field names from the change log by default", async () => {
    const { client, calls } = makeClient({
      "GET /people/change_history": () => ({ logs: [{ timestamp: 1630069622, employee_id: 21312, changed_values: { bank_account_iban: { old: "x", new: "y" } } }] }),
    });
    const mcp = await connect(client);
    const out = await callJson(mcp, "officient_list_people_changes", { since_days: 3 });
    expect(out.changes).toEqual([{ at: "2021-08-27T13:07:02.000Z", person_id: 21312, changed_fields: ["bank_account_iban"] }]);
    expect(Number(calls[0].query.since_timestamp)).toBeGreaterThan(Date.now() / 1000 - 3 * 86_400 - 5);
    const withValues = await callJson(mcp, "officient_list_people_changes", { include_values: true });
    expect(withValues.changes[0].changed_values.bank_account_iban.new).toBe("y");
  });
});

describe("calendar", () => {
  it("reads a month with days_with_events and totals per event name", async () => {
    const { client, calls } = makeClient({
      "GET /calendar/264/2026/12": () => ({
        data: {
          time_off: [
            { date: "2026-12-03", scheduled_minutes: 456, events: [event({ id: 123, name: "Sick day", event_type: "sick_day", custom_day_off_type_id: "" })] },
            { date: "2026-12-04", scheduled_minutes: 456, events: [event({ id: 124, name: "Overtime", duration_minutes: 60, start_time_minutes: 780, type: "overtime", working: 1 }), event({ id: 125 })] },
          ],
          company_days_off: [{ name: "CHRISTMAS", date: "2026-12-25" }],
        },
      }),
    });
    const out = await callJson(await connect(client), "officient_get_person_calendar", { person_id: 264, year: 2026, month: 12 });
    expect(calls[0].query).toEqual({ filter: "days_with_events" });
    expect(out.days).toHaveLength(2);
    expect(out.days[1].events[0]).toMatchObject({ id: 124, name: "Overtime", type: "overtime", working: true, start: "13:00", duration_hours: 1 });
    expect(out.totals_per_event_name).toEqual({
      "Sick day": { minutes: 456, hours: 7.6, events: 1 },
      Overtime: { minutes: 60, hours: 1, events: 1 },
      Verlof: { minutes: 456, hours: 7.6, events: 1 },
    });
    expect(out.company_days_off).toEqual([{ name: "CHRISTMAS", date: "2026-12-25" }]);
  });

  it("uses the daily endpoint when a day is given", async () => {
    const { client, calls } = makeClient({ "GET /calendar/264/2026/12/3": () => ({ data: { time_off: [], company_days_off: [] } }) });
    const mcp = await connect(client);
    await callJson(mcp, "officient_get_person_calendar", { person_id: 264, year: 2026, month: 12, day: 3, all_days: true });
    expect(calls[0].path).toBe("/calendar/264/2026/12/3");
    expect(calls[0].query).toEqual({ filter: "all" });
    await expect(callJson(mcp, "officient_get_person_calendar", { person_id: 264, year: 2026, day: 3 })).rejects.toThrow(/day needs month/);
  });

  it("lists who is off across a month boundary, without working events", async () => {
    const { client, calls } = makeClient({
      ...people,
      "GET /calendar/264/2026/12": () => ({
        data: {
          time_off: [
            { date: "2026-12-10", scheduled_minutes: 456, events: [event({ id: 1, date: "2026-12-10" })] }, // before the range
            { date: "2026-12-29", scheduled_minutes: 456, events: [event({ id: 2, date: "2026-12-29" }), event({ id: 3, date: "2026-12-29", name: "Overtime", type: "overtime", working: 1 })] },
          ],
          company_days_off: [{ name: "CHRISTMAS", date: "2026-12-25" }],
        },
      }),
      "GET /calendar/264/2027/1": () => ({
        data: { time_off: [{ date: "2027-01-04", scheduled_minutes: 456, events: [event({ id: 4, date: "2027-01-04", status: "pending" })] }], company_days_off: [{ name: "NEW_YEARS_DAY", date: "2027-01-01" }] },
      }),
      "GET /calendar/265/2026/12": () => ({ data: { time_off: [], company_days_off: [] } }),
      "GET /calendar/265/2027/1": () => ({ data: { time_off: [], company_days_off: [] } }),
    });
    const out = await callJson(await connect(client), "officient_list_absences", { from: "2026-12-28", to: "2027-01-05" });
    expect(out.people_checked).toBe(2);
    expect(out.people_not_checked).toBe(0);
    expect(out.people_with_events).toBe(1);
    expect(out.company_days_off).toEqual([{ date: "2027-01-01", name: "NEW_YEARS_DAY" }]);
    expect(out.absences).toHaveLength(1);
    expect(out.absences[0]).toMatchObject({ person_id: 264, name: "Walter White", days: 2, total_hours: 15.2 });
    expect(out.absences[0].events.map((e: any) => [e.id, e.date, e.status])).toEqual([
      [2, "2026-12-29", "approved"],
      [4, "2027-01-04", "pending"],
    ]);
    expect(calls.filter((c) => c.path.startsWith("/calendar/")).every((c) => c.query.filter === "days_with_events")).toBe(true);
  });

  it("defaults to the coming week, reports people it did not check, and limits the range", async () => {
    const { client, calls } = makeClient({ ...people, "GET /calendar/264/2026/12": () => ({ data: { time_off: [], company_days_off: [] } }) });
    const mcp = await connect(client);
    const out = await callJson(mcp, "officient_list_absences", { max_people: 1 });
    expect(out).toMatchObject({ from: "2026-12-15", to: "2026-12-21", people_checked: 1, people_not_checked: 1 });
    expect(out.note).toMatch(/1 people were not checked/);
    expect(calls.filter((c) => c.path.startsWith("/calendar/"))).toHaveLength(1);
    await expect(callJson(mcp, "officient_list_absences", { from: "2026-01-01", to: "2026-06-30" })).rejects.toThrow(/62 days/);
  });

  it("monthsBetween walks across a year end", () => {
    expect(monthsBetween("2026-11-20", "2027-01-03")).toEqual([
      { year: 2026, month: 11 },
      { year: 2026, month: 12 },
      { year: 2027, month: 1 },
    ]);
  });

  it("combines limits with what is booked in the yearly calendar", async () => {
    const { client } = makeClient({
      "GET /calendar/264/events/types/2026/limits": () => ({
        data: [
          { id: 80, name: "Verlof", limitation: "limit_in_days", max_yearly_amount_days: 20, max_yearly_amount_minutes: 0, starting_amount_minutes: 0, approval_needed: 1, allowed_selfservice: 1 },
          { id: 81, name: "ADV", limitation: "limit_in_minutes", max_yearly_amount_days: 0, max_yearly_amount_minutes: 2880, starting_amount_minutes: 900, approval_needed: 0, allowed_selfservice: 1 },
        ],
      }),
      "GET /calendar/264/2026": () => ({
        data: {
          time_off: [
            { date: "2026-07-01", events: [event({ id: 1, date: "2026-07-01" })] },
            { date: "2026-07-02", events: [event({ id: 2, date: "2026-07-02", status: "pending" })] },
            { date: "2026-03-02", events: [event({ id: 3, date: "2026-03-02", event_type: "sick_day", custom_day_off_type_id: "" })] },
          ],
          company_days_off: [],
        },
      }),
    });
    const out = await callJson(await connect(client), "officient_get_leave_balances", { person_id: 264 });
    expect(out.year).toBe(2026);
    expect(out.types[0]).toEqual({ id: 80, name: "Verlof", limitation: "limit_in_days", max_yearly_amount_days: 20, starting_amount_minutes: 0, approval_needed: true, allowed_selfservice: true, booked_approved_minutes: 456, booked_pending_minutes: 456, booked_dates: 2 });
    expect(out.types[1]).toMatchObject({ id: 81, max_yearly_amount_minutes: 2880, booked_approved_minutes: 0, booked_dates: 0 });
  });

  it("lists pending requests by default and reads one request", async () => {
    const { client, calls } = makeClient({
      "GET /calendar/requests/list": () => ({ data: [{ id: 56, requester: { id: 264, name: "Walter White" }, status: "pending" }] }),
      "GET /calendar/requests/51/detail": () => ({
        data: { id: 51, requester: { id: 21001, name: "Walter" }, status: "pending", type: "vacation", events: [{ id: 174, name: "Overtime", date: "2019-07-16", duration_minutes: 456, start_time_minutes: 540, color: "4ecdc4", outcome: "pending" }] },
      }),
    });
    const mcp = await connect(client);
    const list = await callJson(mcp, "officient_list_leave_requests");
    expect(calls[0].query).toEqual({ status: "pending", page: "0" });
    expect(list.requests).toEqual([{ id: 56, requester_id: 264, requester: "Walter White", status: "pending" }]);
    const one = await callJson(mcp, "officient_get_leave_request", { request_id: 51 });
    expect(one.events[0]).toEqual({ id: 174, date: "2019-07-16", name: "Overtime", start: "09:00", duration_minutes: 456, duration_hours: 7.6, outcome: "pending" });
  });
});

describe("wages, contracts, fleet, expenses, dimona", () => {
  const wage = {
    id: 4451960,
    start_date: "2017-01-15",
    end_date: "",
    estimated_monthly_total: 4394,
    currency: "EUR",
    type: "employee_paid_monthly",
    rate: 2750,
    registration_country_code: "BE",
    estimated_monthly_cost: { base_components: { base_rate: 2750, social_contributions: 885 }, custom_components: [{ description: "maaltijdcheques", monthly_value: 149.74 }] },
    weekly_time_engagement_minutes: { monday: 456, tuesday: 456, wednesday: 456, thursday: 456, friday: 456, saturday: 0, sunday: 0 },
  };

  it("returns the current wage with weekly hours, or the history newest first", async () => {
    const { client } = makeClient({
      "GET /wages/264/current": () => ({ data: wage }),
      "GET /wages/264/history": () => ({ data: [{ ...wage, id: 1, start_date: "2015-01-01", end_date: "2017-01-14", rate: 2400 }, wage] }),
    });
    const mcp = await connect(client);
    const cur = await callJson(mcp, "officient_get_wage", { person_id: 264 });
    expect(cur.wage).toMatchObject({ type: "employee_paid_monthly", rate: 2750, currency: "EUR", weekly_hours: 38 });
    expect(cur.wage.end_date).toBeUndefined();
    const hist = await callJson(mcp, "officient_get_wage", { person_id: 264, history: true });
    expect(hist.wages.map((w: any) => w.rate)).toEqual([2750, 2400]);
  });

  it("filters contracts by person and adds the PDF link only on request", async () => {
    const { client, calls } = makeClient({
      "GET /contracts/list": paged([
        { id: 1093, name: "Arbeidscontract", owner: { id: 264, name: "Walter White" } },
        { id: 1094, name: "Car policy", owner: { id: 265, name: "Jesse Pinkman" } },
      ]),
      "GET /contracts/1093/detail": () => ({
        data: { id: 1093, name: "Arbeidscontract", owner: { id: 264, name: "Walter White", avatar: "x" }, signatures: [{ type: "employee", status: "signed", signer: { type: "employee", id: 264, name: "Walter White" }, date_signed: "2014-06-02" }], date_created: "2014-06-01", date_sent: "2014-06-01", deleted: 0, custom_fields: [] },
      }),
      "GET /contracts/1093/pdf": () => ({ data: { download_url: "https://cloud.document.url/456" } }),
    });
    const mcp = await connect(client);
    const list = await callJson(mcp, "officient_list_contracts", { person_id: 264 });
    expect(list).toMatchObject({ read: 2, returned: 1, contracts: [{ id: 1093, name: "Arbeidscontract", person_id: 264, person: "Walter White" }] });
    const one = await callJson(mcp, "officient_get_contract", { contract_id: 1093 });
    expect(one.signatures).toEqual([{ type: "employee", status: "signed", signer_type: "employee", signer_id: 264, signer: "Walter White", date_signed: "2014-06-02" }]);
    expect(one.pdf_download_url).toBeUndefined();
    expect(calls.some((c) => c.path.endsWith("/pdf"))).toBe(false);
    const withPdf = await callJson(mcp, "officient_get_contract", { contract_id: 1093, include_pdf_link: true });
    expect(withPdf.pdf_download_url).toBe("https://cloud.document.url/456");
  });

  it("lists assets and vehicles per person and finds a vehicle by plate", async () => {
    const { client, calls } = makeClient({
      "GET /assets/list": paged([{ id: 38, name: "HTC HD2", owner: { id: 264, name: "Walter White" }, price: "", serial_number: "", vendor: "" }]),
      "GET /fleet/list": paged([{ id: 19, type: "bicycle", brand: "Brompton", model: "H-3-R", owner: { id: 264, name: "Walter White" }, plate: "" }]),
      "GET /fleet/plate/1-NZH-879/detail": () => ({
        data: { id: 18, type: "car", brand: "Citroen", model: "Xsara", fuel: "gas", plate: "1-NZH-879", co2_g_km: 120, contract_type: "op_lease", catalogue_value: "20000", deleted: 0, owner: { id: 38, name: "Michael", avatar: "x" }, custom_fields: [{ custom_field_name: "Lease date", custom_field_id: 2, value: "2027-03-01", value_name: null, type: "date" }] },
      }),
      "GET /documents/employee/264/list": paged([{ id: 45262, filename: "scan_license.jpg", filesize_bytes: 10650, document_type: "Drivers licenses", date_uploaded: "2019-01-06", visible_in_selfservice: 0 }]),
    });
    const mcp = await connect(client);
    expect((await callJson(mcp, "officient_list_assets", { person_id: 264 })).assets).toEqual([{ id: 38, name: "HTC HD2", owner_id: 264, owner: "Walter White" }]);
    expect(calls[0].query).toEqual({ person_id: "264", page: "0" });
    expect((await callJson(mcp, "officient_list_vehicles")).vehicles[0]).toEqual({ id: 19, type: "bicycle", brand: "Brompton", model: "H-3-R", owner_id: 264, owner: "Walter White" });
    const car = await callJson(mcp, "officient_get_vehicle", { plate: "1-NZH-879" });
    expect(car).toMatchObject({ id: 18, co2_g_km: 120, contract_type: "op_lease", deleted: false, owner: { id: 38, name: "Michael" } });
    await expect(callJson(mcp, "officient_get_vehicle", {})).rejects.toThrow(/vehicle_id or plate/);
    const docs = await callJson(mcp, "officient_list_documents", { object_type: "employee", object_id: 264 });
    expect(docs.documents[0]).toMatchObject({ id: 45262, document_type: "Drivers licenses", visible_in_selfservice: false });
  });

  it("sums expenses per person for a month and leaves out deleted ones by default", async () => {
    const { client, calls } = makeClient({
      ...people,
      "GET /expenses/list/2026/11": paged([
        { id: 22, employee_id: 264, date: "2026-11-05", status: "approved", price: "35.00", title: "Train", description: "", payout_method: "UNDECIDED", expense_category_id: 0, payout_status: "" },
        { id: 23, employee_id: 264, date: "2026-11-09", status: "approved", price: "12.50", title: "Parking", description: "", payout_method: "PAYOUT_ACCOUNTING", expense_category_id: 5, payout_status: "PAID_OUT" },
        { id: 24, employee_id: 999, date: "2026-11-10", status: "approved", price: "4.00", title: "Coffee", description: "", payout_method: "UNDECIDED", expense_category_id: 0, payout_status: "" },
      ]),
    });
    const out = await callJson(await connect(client), "officient_list_expenses", { year: 2026, month: 11 });
    expect(calls[0].path).toBe("/expenses/list/2026/11");
    expect(calls[0].query).toEqual({ include_deleted: "0", page: "0" });
    expect(out.total_amount).toBe(51.5);
    expect(out.total_per_person).toEqual({ "Walter White": 47.5, "999": 4 });
    expect(out.expenses[1]).toMatchObject({ id: 23, person: "Walter White", amount: "12.50", expense_category_id: 5, payout_status: "PAID_OUT" });
  });

  it("says so when person names cannot be read, instead of hiding it", async () => {
    const { client } = makeClient({
      "GET /people/list": () => reply(403, { error: "insufficient_scope", error_description: "basics:read missing" }),
      "GET /expenses/list/2026": paged([{ id: 1, employee_id: 264, date: "2026-03-01", status: "approved", price: "10.00", title: "Taxi" }]),
    });
    const out = await callJson(await connect(client), "officient_list_expenses", { year: 2026 });
    expect(out.total_per_person).toEqual({ "264": 10 });
    expect(out.names_unavailable).toMatch(/403.*insufficient_scope/);
  });

  it("lists Dimona declarations", async () => {
    const { client } = makeClient({
      "GET /legal/dimonas/264/list": () => ({ dimonas: [{ dimona_number: 123, type: "IN", contract_start_date: "2020-08-05", contract_end_date: null, status: "success", initiated_via_officient: 0 }] }),
    });
    const out = await callJson(await connect(client), "officient_list_dimonas", { person_id: 264 });
    expect(out.dimonas).toEqual([{ dimona_number: 123, type: "IN", contract_start_date: "2020-08-05", status: "success", initiated_via_officient: false }]);
  });
});

describe("write tools", () => {
  it("adds a person with only the documented fields", async () => {
    const { client, calls } = makeClient({ "POST /people/add": () => ({ data: { id: "80" } }) });
    const out = await callJson(await connect(client, true), "officient_add_person", { name: "John Malkovich", email: "john@example.com" });
    expect(out).toEqual({ created_person_id: "80" });
    expect(calls[0].body).toEqual({ name: "John Malkovich", email: "john@example.com" });
    expect(calls[0].headers["Content-Type"]).toBe("application/json");
  });

  it("adds calendar events with defaults and checks the same-year rule", async () => {
    const { client, calls } = makeClient({ "POST /calendar/264/events/add": () => ({ success: 1 }) });
    const mcp = await connect(client, true);
    await callJson(mcp, "officient_add_calendar_event", { person_id: 264, type: "custom", custom_day_off_type_id: "1103", events: [{ date: "2026-12-29" }, { date: "2026-12-30", start_time_minutes: 780, duration_minutes: 240 }] });
    expect(calls[0].body).toEqual({
      type: "custom",
      custom_day_off_type_id: "1103",
      events: [
        { date: "2026-12-29", start_time_minutes: 540, duration_minutes: "all_day" },
        { date: "2026-12-30", start_time_minutes: 780, duration_minutes: 240 },
      ],
    });
    await expect(callJson(mcp, "officient_add_calendar_event", { person_id: 264, type: "custom", events: [{ date: "2026-12-29" }] })).rejects.toThrow(/custom_day_off_type_id/);
    await expect(callJson(mcp, "officient_add_calendar_event", { person_id: 264, type: "sick_day", events: [{ date: "2026-12-31" }, { date: "2027-01-01" }] })).rejects.toThrow(/same year/);
    expect(calls).toHaveLength(1);
  });

  it("passes Officient's refusal through", async () => {
    const { client } = makeClient({ "POST /calendar/264/events/add": () => reply(400, { status_code: 400, reason_phrase: "There is already too much time off on this day" }) });
    await expect(callJson(await connect(client, true), "officient_add_calendar_event", { person_id: 264, type: "sick_day", events: [{ date: "2026-12-29" }] })).rejects.toThrow("(400): There is already too much time off on this day");
  });

  it("sets a role, deletes an event and requests a signature on the documented paths", async () => {
    const { client, calls } = makeClient({
      "PUT /people/264/role": () => ({ success: 1 }),
      "DELETE /calendar/264/events/125": () => ({ success: 1 }),
      "POST /contracts/signature/request": () => ({ success: 1 }),
    });
    const mcp = await connect(client, true);
    expect(await callJson(mcp, "officient_set_person_role", { person_id: 264, new_role: "Team manager" })).toEqual({ person_id: 264, role: "Team manager", start_date: TODAY });
    expect(calls[0].body).toEqual({ new_role: "Team manager" });
    await callJson(mcp, "officient_delete_calendar_event", { person_id: 264, event_id: 125 });
    expect(calls[1].method).toBe("DELETE");
    expect(calls[1].body).toBeUndefined();
    await callJson(mcp, "officient_request_contract_signature", { contract_id: 11490, optional_message: "Please sign" });
    expect(calls[2].body).toEqual({ contract_id: 11490, optional_message: "Please sign" });
  });

  it("write tools cannot be called in read-only mode", async () => {
    const { client, calls } = makeClient({ "POST /people/add": () => ({ data: { id: "80" } }) });
    const mcp = await connect(client);
    const res: any = await mcp.callTool({ name: "officient_add_person", arguments: { name: "X" } }).catch((e) => ({ isError: true, content: [{ text: String(e) }] }));
    expect(res.isError).toBe(true);
    expect(calls).toHaveLength(0);
  });
});
