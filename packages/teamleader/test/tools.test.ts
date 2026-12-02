import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { describe, expect, it } from "vitest";
import type { TeamleaderClient } from "../src/client.js";
import { createServer } from "../src/tools.js";
import { makeClient, paged, type Handler } from "./fake.js";

const TODAY = "2026-12-02";

async function connect(client: TeamleaderClient, allowWrite = false) {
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

const eur = (amount: number) => ({ amount, currency: "EUR" });

// synthetic account: one pipeline, three phases
const lookups: Record<string, Handler> = {
  "users.list": paged([
    { id: "user-1", first_name: "Ann", last_name: "Peeters" },
    { id: "user-2", first_name: "Bram", last_name: "Janssens" },
  ]),
  "dealPipelines.list": paged([{ id: "pipe-1", name: "Sales" }]),
  "dealPhases.list": paged([
    { id: "ph-new", name: "New", probability: 0.1 },
    { id: "ph-offer", name: "Offer sent", probability: 0.5 },
    { id: "ph-nego", name: "Negotiation", probability: 0.8 },
  ]),
};

describe("tool registry", () => {
  it("is read-only by default", async () => {
    const { client } = makeClient({});
    const mcp = await connect(client);
    const { tools } = await mcp.listTools();
    const names = tools.map((t) => t.name);
    expect(names).toContain("teamleader_search_companies");
    expect(names).not.toContain("teamleader_create_deal");
    for (const t of tools) {
      expect(t.name).toMatch(/^teamleader_[a-z]+(_[a-z0-9]+)+$/);
      expect(t.description?.startsWith("Writes:")).toBe(false);
      expect(t.annotations?.readOnlyHint).toBe(true);
    }
  });

  it("exposes write tools only with allowWrite, each starting with 'Writes:'", async () => {
    const { client } = makeClient({});
    const mcp = await connect(client, true);
    const { tools } = await mcp.listTools();
    const writes = tools.filter((t) => t.description?.startsWith("Writes:")).map((t) => t.name).sort();
    expect(writes).toEqual(
      [
        "teamleader_add_note",
        "teamleader_create_company",
        "teamleader_create_contact",
        "teamleader_create_deal",
        "teamleader_create_event",
        "teamleader_move_deal_phase",
        "teamleader_schedule_call",
      ].sort(),
    );
  });
});

describe("read tools", () => {
  it("search_companies normalises the VAT number and slims records", async () => {
    const { client, calls } = makeClient({
      "companies.list": paged([
        {
          id: "co-1",
          name: "Voorbeeld BV",
          vat_number: "BE0123456789",
          national_identification_number: "0123456789",
          emails: [{ type: "primary", email: "info@voorbeeld.example" }],
          primary_address: { line_1: "Kerkstraat 1", postal_code: "9000", city: "Gent", country: "BE" },
          invoicing_preferences: { electronic_invoicing_address: "0208:0123456789" },
          web_url: "https://focus.teamleader.eu/company_detail.php?id=1",
        },
      ]),
    });
    const mcp = await connect(client);
    const out = await callJson(mcp, "teamleader_search_companies", { vat_number: "be 0123.456.789" });
    expect(calls[0].body.filter).toEqual({ vat_number: "BE0123456789" });
    expect(out.companies[0]).toMatchObject({ name: "Voorbeeld BV", city: "Gent", peppol_address: "0208:0123456789", email: "info@voorbeeld.example" });
  });

  it("get_pipeline_summary groups open deals per phase in flow order", async () => {
    const deals = [
      { id: "d1", status: "open", current_phase: { id: "ph-new" }, estimated_value: eur(1000), weighted_value: eur(100), estimated_closing_date: "2026-11-01" },
      { id: "d2", status: "open", current_phase: { id: "ph-offer" }, estimated_value: eur(5000), weighted_value: eur(2500), estimated_closing_date: "2027-01-15" },
      { id: "d3", status: "open", current_phase: { id: "ph-offer" }, estimated_value: eur(3000), weighted_value: eur(1500) },
    ];
    const { client, calls } = makeClient({ ...lookups, "deals.list": paged(deals) });
    const mcp = await connect(client);
    const out = await callJson(mcp, "teamleader_get_pipeline_summary");
    const dealCall = calls.find((c) => c.url.endsWith("deals.list"))!;
    expect(dealCall.body.filter.status).toEqual(["open"]);
    const p = out.pipelines[0];
    expect(p.open_deals).toBe(3);
    expect(p.estimated_value).toEqual({ EUR: 9000 });
    expect(p.weighted_value).toEqual({ EUR: 4100 });
    expect(p.phases.map((x: any) => [x.phase, x.open_deals, x.past_closing_date])).toEqual([
      ["New", 1, 1],
      ["Offer sent", 2, 0],
      ["Negotiation", 0, 0],
    ]);
  });

  it("list_open_invoices computes days overdue, totals and ageing", async () => {
    const inv = (id: string, due_on: string, due: number) => ({
      id,
      invoice_number: `2026 / ${id}`,
      status: "outstanding",
      paid: false,
      due_on,
      invoicee: { name: "Klant NV", customer: { type: "company", id: "co-1" } },
      total: { tax_exclusive: eur(due / 1.21), tax_inclusive: eur(due), due: eur(due) },
    });
    const { client, calls } = makeClient({
      "invoices.list": paged([inv("1", "2026-12-20", 121), inv("2", "2026-11-22", 242), inv("3", "2026-08-01", 605)]),
    });
    const mcp = await connect(client);
    const out = await callJson(mcp, "teamleader_list_open_invoices", { overdue_only: true });
    expect(calls[0].body.filter.status).toEqual(["outstanding"]);
    expect(out.total_due).toEqual({ EUR: 968 });
    expect(out.total_overdue).toEqual({ EUR: 847 });
    expect(out.overdue_count).toBe(2);
    expect(out.ageing_overdue["1-30"]).toEqual({ EUR: 242 });
    expect(out.ageing_overdue["90+"]).toEqual({ EUR: 605 });
    expect(out.invoices.map((i: any) => [i.id, i.days_overdue])).toEqual([
      ["3", 123],
      ["2", 10],
    ]);
  });

  it("get_company combines company, deals (with phase names) and invoices", async () => {
    const { client, calls } = makeClient({
      ...lookups,
      "companies.info": () => ({ data: { id: "co-1", name: "Voorbeeld BV", related_contacts: [{ id: "ct-1", type: "contact" }] } }),
      "deals.list": paged([{ id: "d1", title: "Website", status: "open", current_phase: { id: "ph-nego" }, responsible_user: { id: "user-2", type: "user" } }]),
      "invoices.list": paged([{ id: "i1", status: "outstanding", due_on: "2026-11-01", total: { due: eur(100) } }]),
    });
    const mcp = await connect(client);
    const out = await callJson(mcp, "teamleader_get_company", { id: "co-1" });
    expect(calls.find((c) => c.url.endsWith("deals.list"))!.body.filter).toEqual({ customer: { type: "company", id: "co-1" } });
    expect(out.company.name).toBe("Voorbeeld BV");
    expect(out.deals.items[0]).toMatchObject({ phase: "Negotiation (Sales)", responsible_user: "Bram Janssens" });
    expect(out.invoices.overdue_in_these).toEqual({ EUR: 100 });
    expect(out.invoices.items[0].days_overdue).toBe(31);
  });

  it("list_quotations with deal_id reads the deal's quotation ids", async () => {
    const { client, calls } = makeClient({
      "deals.info": () => ({ data: { id: "d1", quotations: [{ id: "q1", type: "quotation" }] } }),
      "quotations.list": paged([{ id: "q1", status: "open", deal: { id: "d1" }, total: { tax_exclusive: eur(500) } }], (q, b) =>
        b.filter?.ids ? b.filter.ids.includes(q.id) : true,
      ),
    });
    const mcp = await connect(client);
    const out = await callJson(mcp, "teamleader_list_quotations", { deal_id: "d1" });
    expect(calls[1].body.filter).toEqual({ ids: ["q1"] });
    expect(out.quotations[0]).toMatchObject({ id: "q1", status: "open", deal_id: "d1" });
  });

  it("list_projects uses the projects-v2 endpoint", async () => {
    const { client, calls } = makeClient({
      "projects-v2/projects.list": paged([{ id: "p1", title: "Rebranding", status: "open", time_tracked: { value: 36000, unit: "seconds" } }]),
    });
    const mcp = await connect(client);
    const out = await callJson(mcp, "teamleader_list_projects", { status: "running" });
    expect(calls[0].url).toBe("https://api.focus.teamleader.eu/projects-v2/projects.list");
    expect(calls[0].body.filter).toEqual({ status: "running" });
    expect(out.projects[0].hours_tracked).toBe(10);
  });

  it("list_projects explains legacy accounts", async () => {
    const { client } = makeClient({
      "projects-v2/projects.list": () => ({ __reply: true, status: 403, body: { errors: [{ title: "Forbidden" }] }, headers: {} }),
      "accounts.projects-v2-status": () => ({ data: { status: "legacy" } }),
    });
    const mcp = await connect(client);
    await expect(callJson(mcp, "teamleader_list_projects")).rejects.toThrow(/legacy Projects module/);
  });

  it("list_time_tracked sums hours per user and converts dates", async () => {
    const { client, calls } = makeClient({
      ...lookups,
      "timeTracking.list": paged([
        { id: "t1", user: { id: "user-1" }, started_on: "2026-11-03", started_at: "2026-11-03T09:00:00+01:00", duration: 7200, invoiceable: true },
        { id: "t2", user: { id: "user-2" }, started_on: "2026-11-03", started_at: "2026-11-03T13:00:00+01:00", duration: 5400, invoiceable: false },
        { id: "t3", user: { id: "user-1" }, started_on: "2026-11-04", started_at: "2026-11-04T09:00:00+01:00", duration: 1800, invoiceable: true },
      ]),
    });
    const mcp = await connect(client);
    const out = await callJson(mcp, "teamleader_list_time_tracked", { from: "2026-11-01", until: "2026-11-30", project_id: "p1" });
    const body = calls.find((c) => c.url.endsWith("timeTracking.list"))!.body;
    expect(body.filter).toEqual({
      started_after: "2026-11-01T00:00:00+00:00",
      started_before: "2026-11-30T23:59:59+00:00",
      relates_to: { type: "nextgenProject", id: "p1" },
    });
    expect(out.total_hours).toBe(4);
    expect(out.invoiceable_hours).toBe(2.5);
    expect(out.hours_per_user).toEqual({ "Ann Peeters": 2.5, "Bram Janssens": 1.5 });
    expect(out.hours_per_day).toEqual({ "2026-11-03": 3.5, "2026-11-04": 0.5 });
  });

  it("tool errors come back as isError, not as a crash", async () => {
    const { client } = makeClient({}, null);
    const mcp = await connect(client);
    const res: any = await mcp.callTool({ name: "teamleader_get_current_user", arguments: {} });
    expect(res.isError).toBe(true);
    expect(res.content[0].text).toMatch(/npm run auth/);
  });
});

describe("write tools", () => {
  it("create_contact adds the contact and links it to the company", async () => {
    const { client, calls } = makeClient({
      "contacts.add": () => ({ data: { id: "ct-new", type: "contact" } }),
      "contacts.linkToCompany": () => undefined,
    });
    const mcp = await connect(client, true);
    const out = await callJson(mcp, "teamleader_create_contact", {
      first_name: "Lotte",
      last_name: "Maes",
      email: "lotte@voorbeeld.example",
      mobile: "+32 470 00 00 00",
      company_id: "co-1",
      position: "CFO",
    });
    expect(calls[0].body).toEqual({
      first_name: "Lotte",
      last_name: "Maes",
      emails: [{ type: "primary", email: "lotte@voorbeeld.example" }],
      telephones: [{ type: "mobile", number: "+32 470 00 00 00" }],
    });
    expect(calls[1].body).toEqual({ id: "ct-new", company_id: "co-1", position: "CFO" });
    expect(out).toEqual({ created: "contact", id: "ct-new", linked_to_company: "co-1" });
  });

  it("create_deal sends the documented body", async () => {
    const { client, calls } = makeClient({ "deals.create": () => ({ data: { id: "d-new", type: "deal" } }) });
    const mcp = await connect(client, true);
    await callJson(mcp, "teamleader_create_deal", {
      title: "Onderhoudscontract",
      customer_type: "company",
      customer_id: "co-1",
      estimated_value: 12000,
      estimated_probability: 0.5,
      phase_id: "ph-new",
    });
    expect(calls[0].body).toEqual({
      lead: { customer: { type: "company", id: "co-1" } },
      title: "Onderhoudscontract",
      phase_id: "ph-new",
      estimated_value: { amount: 12000, currency: "EUR" },
      estimated_probability: 0.5,
    });
  });

  it("move_deal_phase calls deals.move", async () => {
    const { client, calls } = makeClient({ "deals.move": () => undefined });
    const mcp = await connect(client, true);
    const out = await callJson(mcp, "teamleader_move_deal_phase", { deal_id: "d1", phase_id: "ph-offer" });
    expect(calls[0].body).toEqual({ id: "d1", phase_id: "ph-offer" });
    expect(out.moved).toBe("d1");
  });

  it("add_note posts to notes.create", async () => {
    const { client, calls } = makeClient({ "notes.create": () => ({ data: { id: "n1", type: "note" } }) });
    const mcp = await connect(client, true);
    await callJson(mcp, "teamleader_add_note", { subject_type: "deal", subject_id: "d1", content: "Called, follow up in January." });
    expect(calls[0].body).toEqual({ subject: { type: "deal", id: "d1" }, content: "Called, follow up in January." });
  });
});
