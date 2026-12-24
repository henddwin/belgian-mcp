import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { describe, expect, it } from "vitest";
import type { SilverfinClient } from "../src/client.js";
import { createServer, toCents } from "../src/tools.js";
import { makeClient, paged, reply } from "./fake.js";

async function connect(client: SilverfinClient, allowWrite = false) {
  const server = createServer(client, { allowWrite });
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

const WRITE_TOOLS = ["silverfin_add_remark_comment", "silverfin_create_adjustment", "silverfin_create_remark", "silverfin_set_remark_done"];
const P = "/companies/5/periods/77";
const ids = { company_id: 5, period_id: 77 };

describe("tool registry", () => {
  it("is read-only by default and follows the conventions", async () => {
    const mcp = await connect(makeClient({}).client);
    const { tools } = await mcp.listTools();
    const names = tools.map((t) => t.name);
    expect(names.length).toBeGreaterThanOrEqual(8);
    expect(names.length).toBeLessThanOrEqual(25);
    expect(names).toContain("silverfin_search_companies");
    for (const w of WRITE_TOOLS) expect(names).not.toContain(w);
    for (const t of tools) {
      expect(t.name).toMatch(/^silverfin_[a-z]+(_[a-z0-9]+)+$/);
      expect(t.description?.startsWith("Writes:")).toBe(false);
      expect(t.description?.length).toBeGreaterThan(60);
      expect(t.annotations?.readOnlyHint).toBe(true);
      expect(t.annotations?.openWorldHint).toBe(true);
    }
  });

  it("exposes write tools only with allowWrite, each starting with 'Writes:'", async () => {
    const mcp = await connect(makeClient({}).client, true);
    const { tools } = await mcp.listTools();
    const writes = tools.filter((t) => t.description?.startsWith("Writes:"));
    expect(writes.map((t) => t.name).sort()).toEqual(WRITE_TOOLS);
    for (const t of writes) {
      expect(t.annotations?.readOnlyHint).toBe(false);
      expect(t.annotations?.destructiveHint).toBe(false);
    }
    // tools that notify other people say so
    for (const n of ["silverfin_create_remark", "silverfin_add_remark_comment"]) {
      expect(writes.find((t) => t.name === n)?.description).toMatch(/notify/);
    }
  });
});

describe("read tools", () => {
  it("get_current_user returns the firm and the user", async () => {
    const { client } = makeClient({
      "GET /user/firm": () => ({ id: 1001, name: "Voorbeeld Accountants", country: "BE" }),
      "GET /user": () => ({ id: 7, name: "Ann Peeters", username: "ann", email: "ann@example.com", locale: "nl", external: false }),
    });
    const out = await callJson(await connect(client), "silverfin_get_current_user");
    expect(out.firm).toEqual({ id: 1001, name: "Voorbeeld Accountants", country: "BE" });
    expect(out.user.email).toBe("ann@example.com");
  });

  it("search_companies passes the documented filters and slims records", async () => {
    const { client, calls } = makeClient({
      "GET /companies": paged([
        {
          id: 5,
          name: "Bakkerij Voorbeeld BV",
          file_code: "BAK001",
          vat: "BE0123456749",
          organisation_form: "BV",
          company_type: "regular",
          city: "Gent",
          country: "Belgium",
          year_end: "31/12",
          periods_per_year: 4,
          currency: "EUR",
          group_ids: [],
          sync_reference: "x",
          folder_name: "ignored",
        },
      ]),
    });
    const out = await callJson(await connect(client), "silverfin_search_companies", { query: "bakkerij", vat_number: "BE0123456749", company_type: "regular" });
    expect(calls[0].query).toEqual({ query: "bakkerij", vat_number: "BE0123456749", company_type: "regular", page: "1", per_page: "200" });
    expect(out.count).toBe(1);
    expect(out.truncated).toBe(false);
    expect(out.companies[0]).toEqual({
      id: 5,
      name: "Bakkerij Voorbeeld BV",
      file_code: "BAK001",
      vat: "BE0123456749",
      organisation_form: "BV",
      company_type: "regular",
      city: "Gent",
      country: "Belgium",
      year_end: "31/12",
      periods_per_year: 4,
      currency: "EUR",
    });
  });

  it("list_periods sorts newest first and filters on fiscal year", async () => {
    const fy = (y: number) => ({ start_date: `${y}-01-01`, end_date: `${y}-12-31` });
    const { client, calls } = makeClient({
      "GET /companies/5/periods": paged([
        { id: 70, end_date: "2025-12-31", public: true, fiscal_year: fy(2025), locked: true, locked_permanently: false },
        { id: 76, end_date: "2026-09-30", public: false, fiscal_year: fy(2026), locked: false },
        { id: 77, end_date: "2026-12-31", public: false, fiscal_year: fy(2026), locked: false },
      ]),
    });
    const mcp = await connect(client);
    const all = await callJson(mcp, "silverfin_list_periods", { company_id: 5 });
    expect(all.periods.map((p: any) => p.id)).toEqual([77, 76, 70]);
    expect(all.periods[2]).toMatchObject({ fiscal_year_start: "2025-01-01", fiscal_year_end: "2025-12-31", locked: true });
    expect(calls[0].query.public).toBeUndefined();
    const fy26 = await callJson(mcp, "silverfin_list_periods", { company_id: 5, fiscal_year_end: "2026-12-31", public_only: true });
    expect(fy26.periods.map((p: any) => p.id)).toEqual([77, 76]);
    expect(calls[1].query.public).toBe("true");
  });

  it("get_trial_balance totals per account type and per class without float drift", async () => {
    const bal = (id: number, number: string, name: string, account_type: string, value: string, extra: object = {}) => ({
      id,
      number,
      name,
      number_without_suffix: number,
      original_name: name,
      original_number: number,
      account_type,
      account_type_label: account_type,
      value,
      adjustments_internal_value: "0.0",
      adjustments_external_value: "0.0",
      ...extra,
    });
    const { client, calls } = makeClient({
      [`GET ${P}/financials/balances`]: paged([
        bal(1, "400000", "Handelsdebiteuren", "asset", "1200.10"),
        bal(2, "550000", "Bank", "asset", "800.20"),
        bal(3, "440000", "Leveranciers", "liability", "-500.30"),
        bal(4, "700000", "Omzet", "income", "-2500.0", { adjustments_internal_value: "-100.0" }),
        bal(5, "610000", "Diensten", "expense", "1000.0"),
        bal(6, "613000", "Erelonen", "expense", "0.0"),
      ]),
    });
    const mcp = await connect(client);
    const out = await callJson(mcp, "silverfin_get_trial_balance", ids);
    expect(calls[0].path).toBe(`${P}/financials/balances`);
    expect(out.accounts_read).toBe(6);
    expect(out.accounts_listed).toBe(5);
    expect(out.total_per_account_type).toEqual({ asset: 2000.3, expense: 1000, income: -2500, liability: -500.3 });
    expect(out.total_per_class).toEqual({ "4": 699.8, "5": 800.2, "6": 1000, "7": -2500 });
    expect(out.accounts[3]).toEqual({ id: 4, number: "700000", name: "Omzet", account_type: "income", value: "-2500.0", adjustments_internal_value: "-100.0" });
    const sixes = await callJson(mcp, "silverfin_get_trial_balance", { ...ids, number_prefix: "61", include_zero: true });
    expect(sixes.accounts.map((a: any) => a.number)).toEqual(["610000", "613000"]);
    expect(sixes.total_per_class).toEqual({ "6": 1000 });
  });

  it("toCents handles decimal strings", () => {
    expect(toCents("-2500.0")).toBe(-250000);
    expect(toCents("0.1")).toBe(10);
    expect(toCents("")).toBeUndefined();
    expect(toCents("n/a")).toBeUndefined();
  });

  it("list_account_reviews asks for preparation and review and counts statuses", async () => {
    const { client, calls } = makeClient({
      [`GET ${P}/accounts`]: paged([
        {
          account: { id: 1, name: "Bank", number: "550000", account_type: "asset" },
          value: "800.2",
          starred: false,
          preparation_status: "prepared",
          preparation: { prepared_by: { id: 7, name: "Ann Peeters" }, prepared_at: "2026-12-10T09:00:00Z" },
          review_status: "reviewed",
          reviews: [{ reviewed_by: { id: 8, name: "Bram Janssens" }, reviewed_at: "2026-12-11T09:00:00Z", outdated_at: null }],
        },
        {
          account: { id: 2, name: "Leveranciers", number: "440000", account_type: "liability" },
          value: "-500.3",
          starred: true,
          preparation_status: "not_prepared",
          preparation: null,
          review_status: "not_reviewed",
          reviews: [],
        },
      ]),
    });
    const out = await callJson(await connect(client), "silverfin_list_account_reviews", { ...ids, only_open: true, workflow_id: 3 });
    expect(calls[0].query).toMatchObject({ include_preparation_and_review: "true", workflow_id: "3" });
    expect(out.per_review_status).toEqual({ reviewed: 1, not_reviewed: 1 });
    expect(out.per_preparation_status).toEqual({ prepared: 1, not_prepared: 1 });
    expect(out.accounts).toEqual([
      { id: 2, number: "440000", name: "Leveranciers", account_type: "liability", value: "-500.3", starred: true, preparation_status: "not_prepared", review_status: "not_reviewed" },
    ]);
  });

  it("list_workflows adds the status of each workflow", async () => {
    const { client, calls } = makeClient({
      [`GET ${P}/workflows`]: paged([
        { id: 3, firm_workflow_id: 30, name: "Jaarrekening", default: true, archived: false },
        { id: 4, firm_workflow_id: 31, name: "Vennootschapsbelasting", default: false, archived: false },
      ]),
      [`GET ${P}/workflows/3/status`]: () => ({ id: 1, firm_workflow_status_id: 11, name: "In review", name_nl: "In nazicht", name_fr: "En révision", name_en: "In review" }),
      [`GET ${P}/workflows/4/status`]: () => ({ id: 2, firm_workflow_status_id: 12, name: "Not started", name_nl: "Niet gestart", name_fr: "Pas commencé", name_en: "Not started" }),
    });
    const mcp = await connect(client);
    const out = await callJson(mcp, "silverfin_list_workflows", ids);
    expect(out.workflows[0]).toMatchObject({ id: 3, name: "Jaarrekening", status: { name_nl: "In nazicht", name_en: "In review" } });
    expect(out.workflows[1].status.name).toBe("Not started");
    expect(calls).toHaveLength(3);
    await callJson(mcp, "silverfin_list_workflows", { ...ids, include_status: false });
    expect(calls).toHaveLength(4);
  });

  it("list_reconciliations filters open ones and can skip review fields", async () => {
    const rows = [
      { id: 11, name: "Bank", handle: "bank", starred: false, preparation_status: "prepared", preparation: { prepared_by: { id: 7, name: "Ann Peeters" }, prepared_at: "2026-12-10T09:00:00Z" }, review_status: "reviewed", reviews: [{ reviewed_by: { id: 8, name: "Bram Janssens" }, reviewed_at: "2026-12-11T09:00:00Z", outdated_at: null }] },
      { id: 12, name: "Vaste activa", handle: "vaste_activa", starred: true, preparation_status: "prepared", preparation: { prepared_by: { id: 7, name: "Ann Peeters" }, prepared_at: "2026-12-10T10:00:00Z" }, review_status: "previously_reviewed", reviews: [{ reviewed_by: { id: 8, name: "Bram Janssens" }, reviewed_at: "2026-12-11T09:00:00Z", outdated_at: "2026-12-12T09:00:00Z" }] },
      { id: 13, name: "BTW", handle: "btw", starred: false, preparation_status: "not_prepared", preparation: null, review_status: "not_reviewed", reviews: [] },
    ];
    const { client, calls } = makeClient({ [`GET ${P}/reconciliations`]: paged(rows) });
    const mcp = await connect(client);
    const out = await callJson(mcp, "silverfin_list_reconciliations", { ...ids, only_open: true, workflow_id: 3 });
    expect(calls[0].query).toMatchObject({ include_preparation_and_review: "true", workflow_id: "3" });
    expect(out.reconciliations_read).toBe(3);
    expect(out.per_review_status).toEqual({ reviewed: 1, previously_reviewed: 1, not_reviewed: 1 });
    expect(out.reconciliations.map((r: any) => r.handle)).toEqual(["vaste_activa", "btw"]);
    expect(out.reconciliations[0]).toMatchObject({ prepared_by: "Ann Peeters", reviews: [{ reviewed_by: "Bram Janssens", outdated_at: "2026-12-12T09:00:00Z" }] });
    const plain = await callJson(mcp, "silverfin_list_reconciliations", { ...ids, include_review: false, handle: "btw" });
    expect(calls[1].query.include_preparation_and_review).toBeUndefined();
    expect(calls[1].query.handle).toBe("btw");
    expect(plain.per_review_status).toBeUndefined();
  });

  it("get_reconciliation_results passes the documented sample through", async () => {
    const sample = { adjustment_button_shown: false, counter_account_linked: false, at_least_one_counter_account_selected: false, unreconciled_amount: "-2500.0" };
    const { client } = makeClient({ [`GET ${P}/reconciliations/11/results`]: () => sample });
    const out = await callJson(await connect(client), "silverfin_get_reconciliation_results", { ...ids, reconciliation_id: 11 });
    expect(out).toEqual({ reconciliation_id: 11, results: sample });
  });

  it("list_adjustments slims the lines", async () => {
    const { client } = makeClient({
      [`GET ${P}/financials/adjustments`]: paged([
        {
          id: 900,
          posted_at: "2026-12-31",
          ulid: 1,
          category: "internal",
          tags: ["closing"],
          original_adjustment: null,
          transactions: [
            { description: "Over te dragen kosten", value: "350.0", account: { id: 20, name: "Over te dragen kosten", number: "490000", account_type: "asset" } },
            { description: "Over te dragen kosten", value: "-350.0", account: { id: 5, name: "Diensten", number: "610000", account_type: "expense" } },
          ],
        },
      ]),
    });
    const out = await callJson(await connect(client), "silverfin_list_adjustments", ids);
    expect(out.adjustments[0]).toEqual({
      id: 900,
      posted_at: "2026-12-31",
      category: "internal",
      tags: ["closing"],
      transactions: [
        { account_number: "490000", account_name: "Over te dragen kosten", account_type: "asset", value: "350.0", description: "Over te dragen kosten" },
        { account_number: "610000", account_name: "Diensten", account_type: "expense", value: "-350.0", description: "Over te dragen kosten" },
      ],
    });
  });

  it("list_remarks passes filters, counts open to-dos and validates combinations", async () => {
    const { client, calls } = makeClient({
      [`GET ${P}/remarks`]: paged([
        { id: 1, created_at: "2026-12-01T08:00:00Z", author: { id: 7, name: "Ann Peeters" }, owner: { id: 11, type: "ReconciliationText" }, followers: [{ id: 8, name: "Bram Janssens" }], sticky: false, documents: [], text: "Bankattest ontbreekt", html_url: "https://live.getsilverfin.com/f/1001/5/remarks/1", todo: true, done_at: null, tags: [] },
        { id: 2, created_at: "2026-12-02T08:00:00Z", author: { id: 8, name: "Bram Janssens" }, owner: { id: 5, type: "Company" }, followers: [], sticky: false, documents: [], text: "Klaar", todo: true, done_at: "2026-12-03T08:00:00Z", done_by: { id: 7, name: "Ann Peeters" }, tags: [] },
      ]),
    });
    const mcp = await connect(client);
    const out = await callJson(mcp, "silverfin_list_remarks", { ...ids, todo: true, since: "2026-12-01T00:00:00Z" });
    expect(calls[0].query).toMatchObject({ todo: "true", since: "2026-12-01T00:00:00Z" });
    expect(out.open_todos).toBe(1);
    expect(out.remarks[0]).toMatchObject({ id: 1, author: "Ann Peeters", followers: ["Bram Janssens"], todo: true });
    expect(out.remarks[1].done_by).toBe("Ann Peeters");
    await expect(callJson(mcp, "silverfin_list_remarks", { ...ids, owner_id: 3 })).rejects.toThrow(/owner_type/);
    await expect(callJson(mcp, "silverfin_list_remarks", { ...ids, todo: false, done: true })).rejects.toThrow(/todo=false/);
    expect(calls).toHaveLength(1);
  });

  it("list_documents reads the root folder by default", async () => {
    const { client, calls } = makeClient({
      "GET /companies/5/permanent_folders/0": () => ({
        id: 0,
        name: "Documents",
        items: [
          { id: 40, name: "Statuten", type: "folder", content_updated_at: "2026-01-05T10:00:00Z", visibility: "everyone" },
          { id: 41, name: "Huurcontract", type: "document", document: { id: 410, file_name: "huurcontract.pdf", download_url: "https://example.com/expiring" }, created_by: { id: 7, name: "Ann Peeters" } },
        ],
      }),
    });
    const out = await callJson(await connect(client), "silverfin_list_documents", { company_id: 5 });
    expect(calls[0].path).toBe("/companies/5/permanent_folders/0");
    expect(out.count).toBe(2);
    expect(out.items[1]).toEqual({ id: 41, name: "Huurcontract", type: "document", file_name: "huurcontract.pdf", download_url: "https://example.com/expiring", created_by: "Ann Peeters" });
  });

  it("list_users and list_company_people page by the documented default of 10", async () => {
    const users = Array.from({ length: 12 }, (_, i) => ({ id: i + 1, name: `User ${i + 1}`, email: `user${i + 1}@example.com`, external: false }));
    const { client, calls } = makeClient({
      "GET /users": paged(users),
      "GET /companies/5/users": paged(users.slice(0, 2)),
      "GET /companies/5/all_people": paged([{ name: "Jan Voorbeeld", shareholder: true, director: true }]),
    });
    const mcp = await connect(client);
    const firm = await callJson(mcp, "silverfin_list_users");
    expect(firm.count).toBe(12);
    expect(calls.map((c) => [c.query.page, c.query.per_page])).toEqual([
      ["1", "10"],
      ["2", "10"],
    ]);
    const onFile = await callJson(mcp, "silverfin_list_users", { company_id: 5 });
    expect(onFile.count).toBe(2);
    expect(calls[2].query.active).toBe("true");
    const people = await callJson(mcp, "silverfin_list_company_people", { company_id: 5 });
    expect(people.people).toEqual([{ name: "Jan Voorbeeld", shareholder: true, director: true }]);
  });

  it("returns upstream errors as tool errors with status and message, not as empty results", async () => {
    const { client } = makeClient({ [`GET ${P}/reconciliations`]: () => reply(403, { error: "Forbidden: full access to the company is required" }) });
    const res: any = await (await connect(client)).callTool({ name: "silverfin_list_reconciliations", arguments: ids });
    expect(res.isError).toBe(true);
    expect(res.content[0].text).toContain("(403): Forbidden: full access to the company is required");
  });
});

describe("write tools", () => {
  it("create_remark posts the documented multipart fields", async () => {
    const { client, calls } = makeClient({
      [`POST ${P}/remarks`]: () => reply(201, { id: 55, todo: true, html_url: "https://live.getsilverfin.com/f/1001/5/remarks/55", text: "Graag bankattest" }),
    });
    const out = await callJson(await connect(client, true), "silverfin_create_remark", { ...ids, text: "Graag bankattest", owner_type: "Reconciliation", owner_id: 11, todo: true });
    expect(calls[0].method).toBe("POST");
    expect(calls[0].form).toEqual([
      ["text", "Graag bankattest"],
      ["owner[id]", "11"],
      ["owner[type]", "Reconciliation"],
      ["todo", "true"],
    ]);
    expect(out).toEqual({ created: "remark", id: 55, todo: true, html_url: "https://live.getsilverfin.com/f/1001/5/remarks/55" });
  });

  it("add_remark_comment and set_remark_done hit the company-level remark paths", async () => {
    const { client, calls } = makeClient({
      "POST /companies/5/remarks/55/comments": () => reply(201, { id: 600, text: "Ontvangen" }),
      "POST /companies/5/remarks/55/done": () => reply(201, { id: 55, todo: true }),
    });
    const mcp = await connect(client, true);
    expect(await callJson(mcp, "silverfin_add_remark_comment", { company_id: 5, remark_id: 55, text: "Ontvangen" })).toEqual({ created: "comment", id: 600, remark_id: 55 });
    expect(calls[0].form).toEqual([["text", "Ontvangen"]]);
    expect(await callJson(mcp, "silverfin_set_remark_done", { company_id: 5, remark_id: 55, done: true })).toEqual({ updated: "remark", id: 55, done: true });
    expect(calls[1].form).toEqual([["done", "true"]]);
  });

  it("create_adjustment sends one field group per line and rejects malformed values", async () => {
    const { client, calls } = makeClient({
      [`POST ${P}/financials/adjustments`]: () =>
        reply(201, [{ id: 901, posted_at: "2026-12-31", transactions: [{ description: "Correctie", value: "100.00", account: { id: 5, number: "610000", name: "Diensten", account_type: "expense" } }] }]),
    });
    const mcp = await connect(client, true);
    const out = await callJson(mcp, "silverfin_create_adjustment", {
      ...ids,
      transactions: [
        { account_number: "610000", value: "100.00", description: "Correctie" },
        { account_number: "440000", account_name: "Leveranciers", value: "-100.00", description: "Correctie" },
      ],
    });
    expect(calls[0].form).toEqual([
      ["transactions[][account][number]", "610000"],
      ["transactions[][value]", "100.00"],
      ["transactions[][description]", "Correctie"],
      ["transactions[][account][number]", "440000"],
      ["transactions[][account][name]", "Leveranciers"],
      ["transactions[][value]", "-100.00"],
      ["transactions[][description]", "Correctie"],
    ]);
    expect(out.adjustments[0].id).toBe(901);
    const bad: any = await mcp.callTool({ name: "silverfin_create_adjustment", arguments: { ...ids, transactions: [{ account_number: "610000", value: "1,5", description: "x" }] } });
    expect(bad.isError).toBe(true);
    expect(calls).toHaveLength(1);
  });
});
