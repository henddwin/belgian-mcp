import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { describe, expect, it } from "vitest";
import type { BanqupClient } from "../src/client.js";
import { belgianEnterpriseNumber, createServer, statusQl } from "../src/tools.js";
import { SPACE, fixture, makeClient, paged, reply, type Handler } from "./fake.js";

const TODAY = "2026-12-15";
const DOCS = `/documents/core/transaction/v2/spaces/${SPACE}/documents`;

async function connect(client: BanqupClient, allowWrite = false) {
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

/** synthetic invoice in the documented DocumentV2 shape */
function doc(o: {
  id: string;
  number: string;
  folder?: string;
  category?: string;
  issue: string;
  due?: string;
  net: number;
  vatPct?: number;
  document?: string;
  pay?: string;
  delivery?: string;
  partner?: string;
  currency?: string;
}) {
  const pct = o.vatPct ?? 21;
  const vat = Math.round(o.net * pct) / 100;
  const party = { legalName: o.partner ?? "Bakkerij Voorbeeld BV", globalIdentifiers: { "be:en": "0400282475", "be:vat": "BE0400282475" }, address: { country: "BE" } };
  const own = { legalName: "Demo Studio BV", globalIdentifiers: { "be:vat": "BE0479909676" }, address: { country: "BE" } };
  const sales = (o.folder ?? "SALES") === "SALES";
  return {
    id: o.id,
    spaceId: SPACE,
    folder: o.folder ?? "SALES",
    category: o.category ?? "INVOICE",
    source: "documentcreator",
    status: { document: o.document ?? "FULLY_APPROVED", pay: o.pay ?? "UNPAID", ...(o.delivery ? { delivery: o.delivery } : {}) },
    metadata: {
      documentNumber: o.number,
      issueDate: o.issue,
      dueDate: o.due,
      currencyCode: o.currency ?? "EUR",
      supplier: sales ? own : party,
      customer: sales ? party : own,
      documentTotals: { netAmount: o.net.toFixed(2), vatAmount: vat.toFixed(2), grossAmount: (o.net + vat).toFixed(2), payableAmount: (o.net + vat).toFixed(2) },
      vatDetails: [{ vatCategory: "S", vatPercentage: String(pct), netAmount: o.net.toFixed(2), vatAmount: vat.toFixed(2) }],
      paymentMeans: [{ code: "30", paymentReference: { value: "+++001/4037/32870+++", type: "STRUCTURED" }, paymentAccount: { identifier: "BE19519469892112", scheme: "IBAN" } }],
    },
    tags: [],
    connections: [{ id: "conn-1", displayName: o.partner ?? "Bakkerij Voorbeeld BV", relationType: sales ? "CUSTOMER" : "SUPPLIER" }],
  };
}

describe("tool registry", () => {
  it("is read-only by default", async () => {
    const mcp = await connect(makeClient({}).client);
    const { tools } = await mcp.listTools();
    const names = tools.map((t) => t.name);
    expect(names).toContain("banqup_list_open_receivables");
    expect(names).not.toContain("banqup_send_document");
    expect(tools.length).toBeGreaterThanOrEqual(8);
    for (const t of tools) {
      expect(t.name).toMatch(/^banqup_[a-z]+(_[a-z0-9]+)+$/);
      expect(t.description?.startsWith("Writes:")).toBe(false);
      expect(t.description!.length).toBeGreaterThan(60);
      expect(t.annotations?.readOnlyHint).toBe(true);
    }
  });

  it("exposes write tools only with allowWrite, each starting with 'Writes:'", async () => {
    const mcp = await connect(makeClient({}).client, true);
    const { tools } = await mcp.listTools();
    const writes = tools.filter((t) => t.description?.startsWith("Writes:"));
    expect(writes.map((t) => t.name).sort()).toEqual(
      [
        "banqup_approve_document",
        "banqup_create_business_partner",
        "banqup_dispute_document",
        "banqup_mark_document_paid",
        "banqup_refuse_document",
        "banqup_resolve_document",
        "banqup_send_document",
      ].sort(),
    );
    for (const t of writes) expect(t.annotations?.readOnlyHint).toBe(false);
    const byName = Object.fromEntries(tools.map((t) => [t.name, t]));
    expect(byName.banqup_send_document.annotations?.destructiveHint).toBe(true);
    expect(byName.banqup_send_document.description).toMatch(/third party/);
    expect(byName.banqup_mark_document_paid.description).toMatch(/no money moves/);
    expect(tools.length).toBeLessThanOrEqual(25);
  });
});

describe("helpers", () => {
  it("builds the status query language", () => {
    expect(statusQl({ document: ["FULLY_APPROVED", "VALIDATED"], pay: ["UNPAID"] })).toBe("(document=FULLY_APPROVED OR document=VALIDATED) AND (pay=UNPAID)");
    expect(statusQl({ document: undefined, pay: [] })).toBeUndefined();
  });

  it("normalises and checks Belgian enterprise numbers", () => {
    expect(belgianEnterpriseNumber("BE 0400.282.475")).toBe("0400282475");
    expect(belgianEnterpriseNumber("400282475")).toBe("0400282475");
    expect(belgianEnterpriseNumber("0400282476")).toBeUndefined();
    expect(belgianEnterpriseNumber("12345")).toBeUndefined();
  });
});

describe("spaces", () => {
  it("lists spaces from the documented sample", async () => {
    const { client } = makeClient({ "GET /workspace/space/v2/spaces": () => fixture("spaces") });
    const out = await callJson(await connect(client), "banqup_list_spaces");
    expect(out.spaces[0]).toEqual({
      id: "00000001-0000-0000-0000-000000000000",
      name: "Invoices space",
      type: "BUSINESS",
      status: "ACTIVE",
      region: "eu",
      entity_id: "00000002-0000-0000-0000-000000000000",
      access: "DIRECT",
    });
  });

  it("uses the only visible space when none is configured, and asks when there are several", async () => {
    const one = makeClient({ "GET /workspace/space/v2/spaces": paged("spaces", [{ id: "sp-1", name: "Demo", type: "BUSINESS" }]), "GET /product/catalog/v1/spaces/sp-1/products": () => fixture("products") }, { spaceId: null });
    const products = await callJson(await connect(one.client), "banqup_list_products");
    expect(products.products.map((p: any) => p.name)).toEqual(["Product 1", "Product 2"]);
    expect(products.products[0]).toMatchObject({ price: 120.5, price_indicator: "GROSS", vat_percentage: 21, unit: "H87", active: true });

    const two = makeClient({ "GET /workspace/space/v2/spaces": paged("spaces", [{ id: "sp-1", name: "Demo", type: "BUSINESS" }, { id: "sp-2", name: "Kantoor", type: "PARTNER" }]) }, { spaceId: null });
    await expect(callJson(await connect(two.client), "banqup_list_products")).rejects.toThrow(/can see 2 spaces.*Demo \[BUSINESS\] = sp-1.*Kantoor \[PARTNER\] = sp-2/);

    const none = makeClient({ "GET /workspace/space/v2/spaces": paged("spaces", []) }, { spaceId: null });
    await expect(callJson(await connect(none.client), "banqup_list_products")).rejects.toThrow(/External applications/);
  });

  it("returns a space with its entity and tax registration", async () => {
    const { client } = makeClient({
      [`GET /workspace/space/v2/spaces/${SPACE}`]: () => fixture("space"),
      [`GET /workspace/space/v2/spaces/${SPACE}/taxInfo`]: () => fixture("space_taxinfo"),
    });
    const out = await callJson(await connect(client), "banqup_get_space");
    expect(out.entity).toMatchObject({ name: "The Four cubes Antwerp", country: "BE", locale: "nl-BE", verified: true });
    expect(out.address.townName).toBe("Brussels");
    expect(out.tax.small_enterprise).toBe(true);
  });

  it("accepts a space without tax information (204)", async () => {
    const { client } = makeClient({
      [`GET /workspace/space/v2/spaces/${SPACE}`]: () => fixture("space"),
      [`GET /workspace/space/v2/spaces/${SPACE}/taxInfo`]: () => undefined,
    });
    const out = await callJson(await connect(client), "banqup_get_space");
    expect(out.tax).toBeUndefined();
  });
});

describe("invoices", () => {
  it("lists sales invoices with the documented filters", async () => {
    const rows = [doc({ id: "d1", number: "2026-0101", issue: "2026-11-03", due: "2026-12-03", net: 1000, delivery: "SENT" })];
    const { client, apiCalls } = makeClient({ [`GET ${DOCS}`]: paged("documents", rows) });
    const out = await callJson(await connect(client), "banqup_list_sales_invoices", {
      date_from: "2026-11-01",
      date_to: "2026-11-30",
      partner_name: "bakkerij",
      payment_status: ["UNPAID", "PARTIALLY_PAID"],
      min_amount: 100,
    });
    const q = apiCalls()[0].query;
    expect(q.get("folder")).toBe("SALES");
    expect(q.get("category")).toBe("INVOICE,CREDIT_NOTE,SELF_BILLED_INVOICE,SELF_BILLED_CREDIT_NOTE");
    expect(q.get("issueDate[gte]")).toBe("2026-11-01");
    expect(q.get("issueDate[lte]")).toBe("2026-11-30");
    expect(q.get("connectionName[icont]")).toBe("bakkerij");
    expect(q.get("status[ql]")).toBe("(pay=UNPAID OR pay=PARTIALLY_PAID)");
    expect(q.get("grossAmount[gte]")).toBe("100");
    expect(q.get("include")).toBe("connections,timestamps");
    expect(q.get("sortBy")).toBe("issueDate.desc");
    expect(out.documents[0]).toMatchObject({
      id: "d1",
      number: "2026-0101",
      days_overdue: 12,
      status: { document: "FULLY_APPROVED", pay: "UNPAID", delivery: "SENT" },
      customer: { name: "Bakkerij Voorbeeld BV", vat: "BE0400282475", enterprise_number: "0400282475", country: "BE" },
      net_amount: 1000,
      vat_amount: 210,
      gross_amount: 1210,
      payment_reference: "+++001/4037/32870+++",
    });
  });

  it("filters purchase invoices by supplier id", async () => {
    const { client, apiCalls } = makeClient({ [`GET ${DOCS}`]: paged("documents", []) });
    await callJson(await connect(client), "banqup_list_purchase_invoices", { partner_id: "conn-9", include_credit_notes: false, document_status: ["VALIDATED"] });
    const q = apiCalls()[0].query;
    expect(q.get("folder")).toBe("PURCHASES");
    expect(q.get("category")).toBe("INVOICE,SELF_BILLED_INVOICE");
    expect(q.get("connections[supplier].id[in]")).toBe("conn-9");
    expect(q.get("status[ql]")).toBe("(document=VALIDATED)");
  });

  it("maps the documented sample document", async () => {
    const { client } = makeClient({ [`GET ${DOCS}`]: () => fixture("documents") });
    const out = await callJson(await connect(client), "banqup_search_documents", { folder: ["PURCHASES", "STATEMENTS"], ql: 'category="INVOICE"' });
    expect(out.documents[0]).toMatchObject({
      number: "ABC002",
      issue_date: "2024-01-31",
      due_date: "2024-03-30",
      status: { pay: "FULLY_PAID" },
      supplier: { name: "Monte Carlo Ltd", vat: "FR63349718288", country: "FR" },
      customer: { name: "Central Argo Trading", vat: "BE0412887923", country: "BE" },
      currency: "EUR",
      net_amount: 1000,
      vat_amount: 100,
      gross_amount: 1100,
      payable_amount: 600,
      payment_reference: "001/4037/32870",
    });
    // paid in full, so not overdue
    expect(out.documents[0].days_overdue).toBeUndefined();
  });

  it("builds open receivables with ageing, credit notes negative and drafts left out", async () => {
    const rows = [
      doc({ id: "a", number: "S-1", issue: "2026-08-01", due: "2026-08-31", net: 1000 }), // 106 days overdue
      doc({ id: "b", number: "S-2", issue: "2026-11-01", due: "2026-12-01", net: 200, pay: "PARTIALLY_PAID" }), // 14 days
      doc({ id: "c", number: "S-3", issue: "2026-12-10", due: "2027-01-09", net: 500 }), // not due
      doc({ id: "d", number: "CN-1", issue: "2026-11-20", due: "2026-11-30", net: 100, category: "CREDIT_NOTE" }), // 15 days, negative
      doc({ id: "e", number: "AUTOGENERATE", issue: "2026-12-12", due: "2026-12-31", net: 999, document: "DRAFT" }),
    ];
    const { client, apiCalls } = makeClient({ [`GET ${DOCS}`]: paged("documents", rows) });
    const out = await callJson(await connect(client), "banqup_list_open_receivables");
    const q = apiCalls()[0].query;
    expect(q.get("folder")).toBe("SALES");
    expect(q.get("status[ql]")).toBe("(pay=UNPAID OR pay=PARTIALLY_PAID OR pay=PLANNED_PAID OR pay=IN_TRANSIT)");
    expect(q.get("sortBy")).toBe("dueDate.asc");
    expect(out.count).toBe(4);
    expect(out.total_payable).toEqual({ EUR: 1210 + 242 + 605 - 121 });
    expect(out.total_overdue).toEqual({ EUR: 1210 + 242 - 121 });
    expect(out.ageing).toEqual({ EUR: { "90_plus": 1210, "1_30": 121, not_due: 605 } });
    expect(out.documents.map((d: any) => d.number)).toEqual(["S-1", "S-2", "S-3", "CN-1"]);
  });

  it("builds open payables from the purchases folder", async () => {
    const rows = [doc({ id: "p1", number: "F-77", folder: "PURCHASES", issue: "2026-11-25", due: "2026-12-25", net: 300, document: "VALIDATED", partner: "Leverancier NV" })];
    const { client, apiCalls } = makeClient({ [`GET ${DOCS}`]: paged("documents", rows) });
    const out = await callJson(await connect(client), "banqup_list_open_payables", { partner_name: "Lever" });
    expect(apiCalls()[0].query.get("folder")).toBe("PURCHASES");
    expect(out.total_payable).toEqual({ EUR: 363 });
    expect(out.total_overdue).toEqual({});
    expect(out.documents[0]).toMatchObject({ supplier: { name: "Leverancier NV" }, status: { document: "VALIDATED" } });
  });

  it("summarises a period per month, VAT rate and customer", async () => {
    const rows = [
      doc({ id: "1", number: "S-1", issue: "2026-10-05", net: 1000, partner: "Alfa BV" }),
      doc({ id: "2", number: "S-2", issue: "2026-10-20", net: 100, vatPct: 6, partner: "Beta BV" }),
      doc({ id: "3", number: "S-3", issue: "2026-11-02", net: 500, partner: "Alfa BV" }),
      doc({ id: "4", number: "CN-1", issue: "2026-11-15", net: 200, category: "CREDIT_NOTE", partner: "Alfa BV" }),
      doc({ id: "5", number: "S-5", issue: "2026-11-20", net: 900, document: "CANCELED" }),
    ];
    const { client, apiCalls } = makeClient({ [`GET ${DOCS}`]: paged("documents", rows) });
    const out = await callJson(await connect(client), "banqup_summarise_invoices", { direction: "sales", date_from: "2026-10-01", date_to: "2026-12-31" });
    expect(apiCalls()[0].query.get("issueDate[gte]")).toBe("2026-10-01");
    expect(out.documents_counted).toBe(4);
    expect(out.documents_skipped_draft_cancelled_invalid).toBe(1);
    expect(out.totals).toEqual({ EUR: { net: 1400, vat: 279, gross: 1679, documents: 4 } });
    expect(out.per_month["2026-10 EUR"]).toEqual({ net: 1100, vat: 216, gross: 1316, documents: 2 });
    expect(out.per_month["2026-11 EUR"]).toEqual({ net: 300, vat: 63, gross: 363, documents: 2 });
    expect(out.per_vat_rate).toEqual({ "21% S EUR": { net: 1300, vat: 273 }, "6% S EUR": { net: 100, vat: 6 } });
    expect(Object.keys(out.top_customers)).toEqual(["Alfa BV (EUR)", "Beta BV (EUR)"]);
    expect(out.truncated).toBe(false);
  });

  it("returns one document with lines and matched payments", async () => {
    const full = { ...fixture("document"), lines: fixture("lines").lines, balanceOffsets: fixture("balance_offsets").balanceOffsets };
    const { client, apiCalls } = makeClient({ [`GET ${DOCS}/doc-1`]: () => full });
    const out = await callJson(await connect(client), "banqup_get_document", { document_id: "doc-1", include_validation: true });
    expect(apiCalls()[0].query.get("include")).toBe("lines,connections,timestamps,balanceOffsets,validationData");
    expect(out.folder).toBe("PURCHASES");
    expect(out.totals.grossAmount).toBe("1100");
    expect(out.lines[0]).toMatchObject({ sequence: 1, name: "Sony WH-1000XM6", quantity: 2, unit: "H87", net_amount: 80.56, vat_amount: 16.11 });
    expect(out.matched_payments[0]).toMatchObject({ amount: 20.25, currency: "EUR", type: "FULL", match_status: "AUTO_CONFIRMED", payment_reference: "Invoice BTX-00129" });
  });

  it("lists files and downloads XML as text and PDF as base64", async () => {
    const base = `/documents/core/transaction/v1/spaces/${SPACE}/documents/doc-1`;
    const ubl = '<?xml version="1.0"?><Invoice><ID>2026-0101</ID></Invoice>';
    const { client } = makeClient({
      [`GET ${base}/representations`]: () => fixture("representations"),
      [`GET ${base}/attachments`]: () => fixture("attachments"),
      [`GET ${base}/representations/rep-xml/content`]: () => reply(200, ubl, { "Content-Type": "application/octet-stream" }),
      [`GET ${base}/attachments/att-pdf/content`]: () => reply(200, Buffer.from("%PDF-1.7 synthetic"), { "Content-Type": "application/pdf" }),
    });
    const mcp = await connect(client);
    const files = await callJson(mcp, "banqup_list_document_files", { document_id: "doc-1" });
    expect(files.representations[0]).toMatchObject({ type: "legal_xml", filename: "legal_xml.xml", content_type: "application/xml", main: false });
    expect(files.attachments[0]).toMatchObject({ filename: "doc-1.pdf", content_type: "application/pdf", size: 1024 });

    const xml = await callJson(mcp, "banqup_download_document_file", { document_id: "doc-1", file_id: "rep-xml" });
    expect(xml).toMatchObject({ encoding: "utf8", text: ubl });
    const pdf = await callJson(mcp, "banqup_download_document_file", { document_id: "doc-1", file_id: "att-pdf", kind: "attachment" });
    expect(pdf.encoding).toBe("base64");
    expect(Buffer.from(pdf.base64, "base64").toString()).toBe("%PDF-1.7 synthetic");
    await expect(callJson(mcp, "banqup_download_document_file", { document_id: "doc-1", file_id: "att-pdf", kind: "attachment", max_bytes: 4 })).rejects.toThrow(/18 bytes, larger than max_bytes \(4\)/);
  });

  it("lists matched payments from the documented sample", async () => {
    const { client } = makeClient({
      [`GET /documents/payment/pay/v1/spaces/${SPACE}/documents/doc-1/balanceOffsets`]: () => fixture("balance_offsets"),
    });
    const mcp = await connect(client);
    const pay = await callJson(mcp, "banqup_list_document_payments", { document_id: "doc-1" });
    expect(pay.confirmed_total).toEqual({ EUR: 20.25 });
  });

  it("returns the upstream error with its status", async () => {
    const { client } = makeClient({ [`GET ${DOCS}/missing`]: () => reply(404, { status: 404, error: "NOT_FOUND", title: "Not Found", detail: "Document not found" }) });
    await expect(callJson(await connect(client), "banqup_get_document", { document_id: "missing" })).rejects.toThrow(/failed \(404\): NOT_FOUND: Not Found: Document not found/);
  });
});

describe("business partners", () => {
  const CONN = `/network/core/transaction/v3/spaces/${SPACE}/connections`;

  it("searches partners", async () => {
    const { client, apiCalls } = makeClient({ [`GET ${CONN}`]: () => fixture("connections") });
    const out = await callJson(await connect(client), "banqup_search_business_partners", { search: "sample", relation_type: "SUPPLIER", country: "be" });
    const q = apiCalls()[0].query;
    expect(q.get("search[cont]")).toBe("sample");
    expect(q.get("relationTypes")).toBe("SUPPLIER");
    expect(q.get("countryCode")).toBe("BE");
    expect(out.partners[0]).toMatchObject({ name: "Sample Business", trade_name: "Trade Business", account_id: "Local123", relation_types: ["SUPPLIER"], city: "Fernandahaven", country: "BE", emails: ["john@example.com"] });
  });

  it("returns one partner with bank accounts and delivery channels", async () => {
    const { client, apiCalls } = makeClient({ [`GET ${CONN}/conn-1`]: () => fixture("connection") });
    const out = await callJson(await connect(client), "banqup_get_business_partner", { partner_id: "conn-1" });
    expect(apiCalls()[0].query.get("include")).toBe("paymentAccounts");
    expect(out.payment_accounts[0]).toMatchObject({ identifier: "BE19519469892112", scheme: "IBAN", bic: "ABNABE2AIDJ" });
    expect(out.delivery_channels[0]).toMatchObject({ name: "cross-peppol", active: true, peppol_participant_id: "12345" });
  });

  it("looks up a Peppol participant by Belgian enterprise number", async () => {
    const lookup: Handler = (call) => [{ globalidentifierKey: "be:en", participantId: `0208:${call.body["be:en"]}`, schemaId: "0208", registered: true, registrable: false, platform: "banqup" }];
    const { client, apiCalls } = makeClient({ "POST /network/documents/v1/spaces/connectors/peppol/lookup": lookup });
    const mcp = await connect(client);
    const out = await callJson(mcp, "banqup_lookup_peppol_participant", { enterprise_number: "BE 0400.282.475" });
    expect(apiCalls()[0].body).toEqual({ "be:en": "0400282475" });
    expect(out.participants[0]).toEqual({ identifier_key: "be:en", participant_id: "0208:0400282475", scheme: "0208", registered: true, registrable: false, platform: "banqup" });
    await expect(callJson(mcp, "banqup_lookup_peppol_participant", { enterprise_number: "0400282476" })).rejects.toThrow(/not a valid Belgian enterprise number/);
    await expect(callJson(mcp, "banqup_lookup_peppol_participant", {})).rejects.toThrow(/enterprise_number or identifiers/);
  });
});

describe("accountants", () => {
  it("lists clients and a client's documents", async () => {
    const base = `/workspace/partner/v2/spaces/${SPACE}/clients`;
    const { client, apiCalls } = makeClient({
      [`GET ${base}`]: () => fixture("clients"),
      [`GET ${base}/client-1/documents`]: paged("documents", [doc({ id: "x", number: "INV-0001", folder: "PURCHASES", issue: "2026-03-01", due: "2026-07-31", net: 17, vatPct: 6, document: "AWAITING_VALIDATION" })]),
    });
    const mcp = await connect(client);
    const clients = await callJson(mcp, "banqup_list_clients", { status: ["ACTIVE", "DRAFT"] });
    expect(apiCalls()[0].query.get("status")).toBe("ACTIVE,DRAFT");
    expect(clients.clients[0]).toMatchObject({ name: "Client A", status: "DRAFT", contact: { name: "First Last", email: "clienta@example.com" }, connectors: ["peppol:ACTIVE"] });
    const docs = await callJson(mcp, "banqup_list_client_documents", { client_id: "client-1", folder: "PURCHASES", date_from: "2026-01-01", date_to: "2026-08-31" });
    const q = apiCalls()[1].query;
    expect(q.get("issueDate[gte]")).toBe("2026-01-01");
    expect(q.get("issueDate[lte]")).toBe("2026-08-31");
    expect(q.get("folder")).toBe("PURCHASES");
    expect(docs.documents[0]).toMatchObject({ number: "INV-0001", gross_amount: 18.02, status: { document: "AWAITING_VALIDATION" } });
  });
});

describe("write tools", () => {
  const ACT = `/documents/core/v1/spaces/${SPACE}/documents/doc-1`;

  it("are not callable in read-only mode", async () => {
    const { client, apiCalls } = makeClient({});
    const mcp = await connect(client);
    const res: any = await mcp.callTool({ name: "banqup_send_document", arguments: { document_id: "doc-1" } });
    expect(res.isError).toBe(true);
    expect(apiCalls()).toHaveLength(0);
  });

  it("approve, refuse, dispute and resolve post the documented actions", async () => {
    const accept = () => reply(202);
    const { client, apiCalls } = makeClient({
      [`POST ${ACT}:approve`]: accept,
      [`POST ${ACT}:refuse`]: accept,
      [`POST ${ACT}:dispute`]: accept,
      [`POST ${ACT}:resolve`]: accept,
    });
    const mcp = await connect(client, true);
    expect(await callJson(mcp, "banqup_approve_document", { document_id: "doc-1" })).toMatchObject({ accepted: "approve", document_id: "doc-1" });
    await callJson(mcp, "banqup_refuse_document", { document_id: "doc-1", reason: "INVALID_ROUTING_ADDRESS" });
    await callJson(mcp, "banqup_dispute_document", { document_id: "doc-1", reason: "OTHER", other_reason: "Wrong delivery address" });
    await callJson(mcp, "banqup_resolve_document", { document_id: "doc-1" });
    const calls = apiCalls();
    expect(calls.map((c) => c.path.split(":")[1])).toEqual(["approve", "refuse", "dispute", "resolve"]);
    expect(calls[0].body).toBeUndefined();
    expect(calls[1].body).toEqual({ reason: "INVALID_ROUTING_ADDRESS" });
    expect(calls[2].body).toEqual({ reason: "OTHER", otherReason: "Wrong delivery address" });
  });

  it("send uses the v2 send action and does not retry on a server error", async () => {
    const SEND = `/documents/core/v2/spaces/${SPACE}/documents/doc-1:send`;
    const okClient = makeClient({ [`POST ${SEND}`]: () => reply(202) });
    const mcp = await connect(okClient.client, true);
    expect(await callJson(mcp, "banqup_send_document", { document_id: "doc-1" })).toMatchObject({ accepted: "send" });
    expect(okClient.apiCalls()[0].body).toBeUndefined();
    await callJson(mcp, "banqup_send_document", { document_id: "doc-1", channel: "email" });
    expect(okClient.apiCalls()[1].body).toEqual({ connectorOverride: { name: "email", namespace: "com.unifiedpost.btx.connectors" } });

    const failing = makeClient({ [`POST ${SEND}`]: () => reply(500, { status: 500, error: "INTERNAL", title: "Internal Server Error" }) });
    await expect(callJson(await connect(failing.client, true), "banqup_send_document", { document_id: "doc-1" })).rejects.toThrow(/failed \(500\)/);
    expect(failing.apiCalls()).toHaveLength(1);
  });

  it("send surfaces a 409 with the problem code when the document is not validated", async () => {
    const SEND = `/documents/core/v2/spaces/${SPACE}/documents/doc-2:send`;
    const { client, apiCalls } = makeClient({
      [`POST ${SEND}`]: () =>
        reply(409, { type: "about:blank", title: "Conflict", status: 409, detail: "The document is not validated.", properties: { code: "DOCUMENT_NOT_VALIDATED" } }),
    });
    const mcp = await connect(client, true);
    await expect(callJson(mcp, "banqup_send_document", { document_id: "doc-2" })).rejects.toThrow(/\(409\): DOCUMENT_NOT_VALIDATED: Conflict: The document is not validated\./);
    expect(apiCalls()).toHaveLength(1);
  });

  it("mark as paid posts the documented body and keeps sharing off by default", async () => {
    const PAID = `/payments/reconciliation/documents/v1/spaces/${SPACE}/documents/doc-1:markAsPaid`;
    const { client, apiCalls } = makeClient({ [`POST ${PAID}`]: () => reply(200) });
    await callJson(await connect(client, true), "banqup_mark_document_paid", { document_id: "doc-1", amount: 62.72, payment_date: "2026-12-14", reference: "123abc" });
    expect(apiCalls()[0].body).toEqual({ paymentAmount: "62.72", paymentDate: "2026-12-14", paymentReferenceNumber: "123abc", paymentMethod: "BANK_TRANSFER", sharePaymentStatus: false });
  });

  it("creates a Belgian business partner with derived identifiers", async () => {
    const NEW = `/network/core/business/v4/spaces/${SPACE}/network/connections`;
    const { client, apiCalls } = makeClient({
      [`POST ${NEW}`]: (call) => ({ ...call.body, id: "dc416b68-eeac-430f-a4fa-0441ae1b1768", connectors: [{ name: "peppol", active: true }, { name: "email", active: true }] }),
    });
    const mcp = await connect(client, true);
    const out = await callJson(mcp, "banqup_create_business_partner", {
      legal_name: "ABC Group",
      relation_type: "CUSTOMER",
      enterprise_number: "0400.282.475",
      country: "be",
      street: "Fleurs",
      building_number: "123",
      postcode: "3110",
      city: "Antwerp",
      email: "john@example.com",
    });
    expect(apiCalls()[0].body).toEqual({
      type: "BUSINESS",
      businessType: "ENTERPRISE",
      legalName: "ABC Group",
      tradeName: "ABC Group",
      relationTypes: ["CUSTOMER"],
      globalIdentifiers: { "be:en": "0400282475", "be:vat": "BE0400282475", "global:email": ["john@example.com"] },
      addresses: { main: { streetName: "Fleurs", buildingNumber: "123", postCode: "3110", townName: "Antwerp", country: "BE" } },
      tags: [],
      metadata: {},
      active: true,
    });
    expect(out).toMatchObject({ created: "business_partner", id: "dc416b68-eeac-430f-a4fa-0441ae1b1768", vat: "BE0400282475", delivery_channels: [{ name: "peppol", active: true }, { name: "email", active: true }] });
    await expect(callJson(mcp, "banqup_create_business_partner", { legal_name: "X", relation_type: "SUPPLIER", enterprise_number: "0400282476", country: "BE" })).rejects.toThrow(/not a valid Belgian enterprise number/);
  });
});
