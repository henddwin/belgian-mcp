import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { describe, expect, it } from "vitest";
import type { ClearfactsClient } from "../src/client.js";
import { createServer, normaliseCompanyNumber, Q } from "../src/tools.js";
import { gqlError, makeClient, type Handler } from "./fake.js";

async function connect(client: ClearfactsClient, allowWrite = false, allowLocalFiles = true) {
  const server = createServer(client, { allowWrite, allowLocalFiles });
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

// Synthetic administrations, shaped after the documented "Query - Administrations" sample.
function administration(i: number, over: Record<string, unknown> = {}) {
  const number = `0${String(123123123 + i).padStart(9, "0")}`;
  return {
    name: `Acme Company ${i}`,
    companyType: "BV",
    companyNumber: number,
    vatNumber: `BE${number}`,
    companyNumberType: "registered",
    vatLiable: true,
    slug: `acme-company-${i}`,
    accountManager: "account.manager@acme.be",
    language: "nl_BE",
    emails: [
      { type: "purchase", emailAddress: `aankoop-${number}@acme.clearfacts.be` },
      { type: "sale", emailAddress: `verkoop-${number}@acme.clearfacts.be` },
    ],
    address: { streetAddress: "Street 16", extendedAddress: null, postalCode: "9000", locality: "Gent", country: { iso2: "BE", name: "Belgium" } },
    ...over,
  };
}

function pagedAdministrations(rows: unknown[]): Handler {
  return (v) => ({ administrations: rows.slice(v.offset ?? 0, (v.offset ?? 0) + (v.first ?? 25)) });
}

const PDF_B64 = Buffer.from("%PDF-synthetic").toString("base64");
const UUID = "B74D7E7D-2408-4517-AA31-BB76018E844D";

describe("tool registry", () => {
  it("is read-only by default", async () => {
    const { client } = makeClient({});
    const mcp = await connect(client);
    const { tools } = await mcp.listTools();
    const names = tools.map((t) => t.name);
    expect(names).toHaveLength(11);
    expect(names).toContain("clearfacts_list_administrations");
    expect(names).not.toContain("clearfacts_upload_document");
    for (const t of tools) {
      expect(t.name).toMatch(/^clearfacts_[a-z]+(_[a-z0-9]+)+$/);
      expect(t.description?.startsWith("Writes:")).toBe(false);
      expect(t.description!.length).toBeGreaterThan(60);
      expect(t.annotations?.readOnlyHint).toBe(true);
      expect(t.annotations?.openWorldHint).toBe(true);
    }
  });

  it("exposes write tools only with allowWrite, each starting with 'Writes:'", async () => {
    const { client } = makeClient({});
    const mcp = await connect(client, true);
    const { tools } = await mcp.listTools();
    const writes = tools.filter((t) => t.description?.startsWith("Writes:")).map((t) => t.name).sort();
    expect(writes).toEqual(["clearfacts_add_associate", "clearfacts_edit_associate", "clearfacts_upload_archive_file", "clearfacts_upload_document"]);
    for (const t of tools.filter((x) => writes.includes(x.name))) {
      expect(t.annotations?.readOnlyHint).toBe(false);
      expect(t.annotations?.destructiveHint).toBe(t.name === "clearfacts_edit_associate");
    }
    expect(tools.filter((t) => !writes.includes(t.name)).every((t) => t.annotations?.readOnlyHint === true)).toBe(true);
  });

  it("only uses queries and mutations from the published schema", () => {
    const fields = Object.values(Q).map((q) => /\{\s*(\w+)/.exec(q)?.[1]);
    expect(fields.sort()).toEqual(
      [
        "accountant",
        "addAssociate",
        "administration",
        "administrations",
        "archiveCategories",
        "associateGroups",
        "associates",
        "companyStatistics",
        "customers",
        "document",
        "editAssociate",
        "journals",
        "uploadArchiveFile",
        "uploadFile",
      ].sort(),
    );
    // the generated password of a new associate must never be requested
    expect(Object.values(Q).join(" ")).not.toContain("plainPassword");
    // deprecated arguments are not used
    expect(Object.values(Q).join(" ")).not.toMatch(/vatnumber|lastUsedNumber/);
  });
});

describe("company numbers", () => {
  it("removes spaces, dots and dashes and keeps the prefix as given", () => {
    expect(normaliseCompanyNumber("BE 0123.123.123")).toBe("BE0123123123");
    expect(normaliseCompanyNumber("0123.123.123")).toBe("0123123123");
    expect(normaliseCompanyNumber("be0123-123-123")).toBe("BE0123123123");
  });
});

describe("read tools", () => {
  it("get_current_user returns the userinfo claims", async () => {
    const { client } = makeClient({ userinfo: () => ({ sub: "user@domain.com", username: "user@domain.com", email: "user@domain.com" }) });
    const out = await callJson(await connect(client), "clearfacts_get_current_user");
    expect(out).toEqual({ username: "user@domain.com", email: "user@domain.com", sub: "user@domain.com", auth: "personal access token" });
  });

  it("get_accountant maps the documented sample", async () => {
    const { client } = makeClient({
      accountant: () => ({
        accountant: {
          name: "Acme Company",
          companyNumber: "0123123123",
          email: "accountant@acme.be",
          address: { streetAddress: "Street 16", country: { iso2: "BE", name: "Belgium" } },
        },
      }),
    });
    const out = await callJson(await connect(client), "clearfacts_get_accountant");
    expect(out).toEqual({ name: "Acme Company", company_number: "0123123123", email: "accountant@acme.be", address: { street: "Street 16", country: "BE" } });
  });

  it("list_administrations pages until an empty page, caches, and filters by name or number", async () => {
    const rows = Array.from({ length: 230 }, (_, i) => administration(i));
    rows[7] = administration(7, { name: "Bakkerij De Smet", accountManager: "other@acme.be", vatLiable: false });
    const { client, calls } = makeClient({ administrations: pagedAdministrations(rows) });
    const mcp = await connect(client);

    const all = await callJson(mcp, "clearfacts_list_administrations", {});
    expect(all.total_accessible).toBe(230);
    expect(all.administrations).toHaveLength(100);
    expect(all.truncated).toBe(true);
    expect(calls.map((c) => c.variables)).toEqual([
      { offset: 0, first: 100 },
      { offset: 100, first: 100 },
      { offset: 200, first: 100 },
      { offset: 230, first: 100 },
    ]);

    const byName = await callJson(mcp, "clearfacts_list_administrations", { search: "de smet" });
    expect(byName.matching).toBe(1);
    expect(byName.administrations[0]).toEqual({
      name: "Bakkerij De Smet",
      company_number: "0123123130",
      vat_number: "BE0123123130",
      company_number_type: "registered",
      legal_form: "BV",
      vat_liable: false,
      language: "nl_BE",
      account_manager: "other@acme.be",
      city: "Gent",
    });
    const byNumber = await callJson(mcp, "clearfacts_list_administrations", { search: "BE 0123.123.130" });
    expect(byNumber.administrations.map((a: any) => a.name)).toEqual(["Bakkerij De Smet"]);
    const byManager = await callJson(mcp, "clearfacts_list_administrations", { account_manager: "Other@acme.be", vat_liable: false });
    expect(byManager.matching).toBe(1);
    // the list is cached: no new API calls after the first four
    expect(calls).toHaveLength(4);
  });

  it("list_administrations also works when the server caps pages below what was asked", async () => {
    const rows = Array.from({ length: 60 }, (_, i) => administration(i));
    const { client } = makeClient({ administrations: (v) => ({ administrations: rows.slice(v.offset, v.offset + 25) }) });
    const out = await callJson(await connect(client), "clearfacts_list_administrations", { limit: 1000 });
    expect(out.administrations).toHaveLength(60);
    expect(out.truncated).toBe(false);
  });

  it("get_administration normalises the number and returns the delivery addresses", async () => {
    const { client, calls } = makeClient({ administration: () => ({ administration: administration(0) }) });
    const out = await callJson(await connect(client), "clearfacts_get_administration", { company_number: "0123.123.123" });
    expect(calls[0].variables).toEqual({ companyNumber: "0123123123" });
    expect(out.delivery_emails).toEqual([
      { type: "purchase", email: "aankoop-0123123123@acme.clearfacts.be" },
      { type: "sale", email: "verkoop-0123123123@acme.clearfacts.be" },
    ]);
    expect(out.address).toEqual({ street: "Street 16", postal_code: "9000", city: "Gent", country: "BE" });
  });

  it("get_administration gives a clear error when nothing is visible", async () => {
    const { client } = makeClient({ administration: () => ({ administration: null }) });
    await expect(callJson(await connect(client), "clearfacts_get_administration", { company_number: "0999999999" })).rejects.toThrow(
      /No administration with company number 0999999999/,
    );
  });

  it("list_journals filters by type", async () => {
    const { client } = makeClient({
      journals: () => ({
        journals: [
          { id: "CFAK", name: "ClearFacts Aankopen", type: "PURCHASE", creditNote: false, default: true, lastDocumentNumber: "2026/0042" },
          { id: "CFVK", name: "ClearFacts Verkopen", type: "SALE", creditNote: false, default: true, lastDocumentNumber: null },
        ],
      }),
    });
    const out = await callJson(await connect(client), "clearfacts_list_journals", { company_number: "0123123123", type: "PURCHASE" });
    expect(out).toEqual({
      count: 1,
      journals: [{ id: "CFAK", name: "ClearFacts Aankopen", type: "PURCHASE", credit_note: false, default: true, last_document_number: "2026/0042" }],
    });
  });

  it("list_customers pages by offset, 100 per request, until a short page", async () => {
    const rows = Array.from({ length: 250 }, (_, i) => ({ id: `CUST${i}`, name: i === 201 ? "Acme Corporation" : `Customer ${i}`, companyNumber: `BE0${400000000 + i}` }));
    const { client, calls } = makeClient({ customers: (v) => ({ customers: rows.slice(v.offset, v.offset + 100) }) });
    const mcp = await connect(client);
    const hit = await callJson(mcp, "clearfacts_list_customers", { company_number: "BE0123123123", search: "acme" });
    expect(hit.customers).toEqual([{ id: "CUST201", name: "Acme Corporation", company_number: "BE0400000201" }]);
    expect(hit.customers_read).toBe(250);
    expect(hit.truncated).toBe(false);
    expect(calls.map((c) => c.variables.offset)).toEqual([0, 100, 200]);

    const some = await callJson(mcp, "clearfacts_list_customers", { company_number: "BE0123123123", limit: 50 });
    expect(some.customers).toHaveLength(50);
    expect(some.truncated).toBe(true);
  });

  it("get_document reads the invoice fields through the inline fragment", async () => {
    const { client, calls } = makeClient({
      document: () => ({
        document: { date: "2025-01-01", comment: null, type: "PURCHASE", paymentState: "UNPAID", file: { uuid: UUID, name: "test_upload.pdf", amountOfPages: 1, comment: null, tags: [] } },
      }),
    });
    const out = await callJson(await connect(client), "clearfacts_get_document", { document_id: UUID });
    expect(calls[0].query).toContain("... on InvoiceDocument { type paymentState }");
    expect(out).toEqual({
      document_id: UUID,
      date: "2025-01-01",
      invoice_type: "PURCHASE",
      payment_state: "UNPAID",
      file: { document_id: UUID, file_name: "test_upload.pdf", pages: 1 },
    });
  });

  it("list_archive_categories returns both archives", async () => {
    const { client } = makeClient({
      archiveCategories: () => ({
        archiveCategories: {
          various: [{ id: "f5c3d05a-2d05-4329-ae31-3f144bfbeb41", name: "Beleggingen" }],
          permanent: [{ id: "2fcff67d-3753-11e8-8c32-02907d97d1d8", name: "Huurovereenkomst" }],
        },
      }),
    });
    const out = await callJson(await connect(client), "clearfacts_list_archive_categories", { company_number: "0123123123" });
    expect(out.various).toEqual([{ id: "f5c3d05a-2d05-4329-ae31-3f144bfbeb41", name: "Beleggingen" }]);
    expect(out.permanent[0].name).toBe("Huurovereenkomst");
  });

  it("get_company_statistics totals per administration and per month", async () => {
    const { client, calls } = makeClient({
      companyStatistics: () => ({
        companyStatistics: [
          { companyNumber: "BE0123123123", items: [{ period: "01/2025", value: 5 }, { period: "02/2025", value: 7 }] },
          { companyNumber: "BE0123123124", items: [{ period: "01/2025", value: 3 }] },
        ],
      }),
    });
    const out = await callJson(await connect(client), "clearfacts_get_company_statistics", {
      type: "processing",
      start_date: "2025-01-01",
      end_date: "2025-12-31",
      invoice_type: "PURCHASE",
    });
    expect(calls[0].variables).toEqual({ type: "processing", startPeriod: "2025-01-01", endPeriod: "2025-12-31", invoicetype: "PURCHASE" });
    expect(out.total).toBe(15);
    expect(out.total_per_month).toEqual({ "01/2025": 8, "02/2025": 7 });
    expect(out.companies[0]).toEqual({ company_number: "BE0123123123", total: 12, months: [{ period: "01/2025", value: 5 }, { period: "02/2025", value: 7 }] });
  });

  it("get_company_statistics rejects processing-only filters for AIR and reversed periods", async () => {
    const { client, calls } = makeClient({});
    const mcp = await connect(client);
    await expect(callJson(mcp, "clearfacts_get_company_statistics", { type: "AIR", start_date: "2025-01-01", end_date: "2025-12-31", worklist: true })).rejects.toThrow(
      /only apply to type `processing`/,
    );
    await expect(callJson(mcp, "clearfacts_get_company_statistics", { type: "AIR", start_date: "2025-12-31", end_date: "2025-01-01" })).rejects.toThrow(/before start_date/);
    expect(calls).toHaveLength(0);
  });

  it("list_associates and list_associate_groups map the documented samples", async () => {
    const { client } = makeClient({
      associates: () => ({
        associates: [
          { id: "123e4567-e89b-12d3-a456-426614174000", firstName: "Test", lastName: "Associate", email: "account.manager@acme.be", type: "ADMIN", active: true, language: "nl_BE", associateGroups: [{ id: "2ff2f0a8-3753-11e8-8c32-02907d97d1d8", name: "Test Group" }] },
          { id: "123e4567-e89b-12d3-a456-426614174001", firstName: "Old", lastName: "Colleague", email: "old@acme.be", type: "ASSOCIATE", active: false, language: "fr_BE", associateGroups: [] },
        ],
      }),
      associateGroups: () => ({ associateGroups: [{ id: "2ff2f0a8-3753-11e8-8c32-02907d97d1d8", name: "Test Group", email: null }] }),
    });
    const mcp = await connect(client);
    const active = await callJson(mcp, "clearfacts_list_associates", { active: true });
    expect(active.count).toBe(1);
    expect(active.associates[0]).toMatchObject({ name: "Test Associate", type: "ADMIN", groups: [{ id: "2ff2f0a8-3753-11e8-8c32-02907d97d1d8", name: "Test Group" }] });
    expect(await callJson(mcp, "clearfacts_list_associate_groups")).toEqual({ count: 1, groups: [{ id: "2ff2f0a8-3753-11e8-8c32-02907d97d1d8", name: "Test Group" }] });
  });

  it("returns upstream errors as tool errors with the vendor message, never an empty result", async () => {
    const { client } = makeClient({ journals: () => gqlError("Access denied to this field.", "graphql", "journals") });
    const mcp = await connect(client);
    const res: any = await mcp.callTool({ name: "clearfacts_list_journals", arguments: { company_number: "0123123123" } });
    expect(res.isError).toBe(true);
    expect(res.content[0].text).toContain("ClearFacts journals failed (200): Access denied to this field.");
    expect(res.content[0].text).toContain("scope");
  });
});

describe("write tools", () => {
  it("upload_document sends the file as multipart with the schema's argument names", async () => {
    const { client, calls } = makeClient({ uploadFile: () => ({ uploadFile: { uuid: UUID, name: "test_upload.pdf", amountOfPages: 1, comment: "Q4", tags: ["energy"] } }) });
    const mcp = await connect(client, true, false);
    const out = await callJson(mcp, "clearfacts_upload_document", {
      company_number: "BE 0123.123.123",
      invoice_type: "PURCHASE",
      content_base64: PDF_B64,
      file_name: "test_upload.pdf",
      journal_id: "CFAK",
      comment: "Q4",
      tags: ["energy"],
    });
    expect(calls).toHaveLength(1);
    expect(calls[0].contentType).toBe("multipart/form-data");
    expect(calls[0].variables).toEqual({ companyNumber: "BE0123123123", filename: "test_upload.pdf", invoicetype: "PURCHASE", journal: "CFAK", comment: "Q4", tags: ["energy"] });
    expect(calls[0].file).toEqual({ name: "test_upload.pdf", type: "application/pdf", size: 14, text: "%PDF-synthetic" });
    expect(out).toEqual({ uploaded: true, company_number: "BE0123123123", invoice_type: "PURCHASE", bytes: 14, document_id: UUID, file_name: "test_upload.pdf", pages: 1, comment: "Q4", tags: ["energy"] });
  });

  it("upload_document reads a local file in stdio mode and detects XML e-invoices", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cf-upload-"));
    const file = path.join(dir, "invoice.xml");
    fs.writeFileSync(file, "<Invoice/>");
    const { client, calls } = makeClient({ uploadFile: () => ({ uploadFile: { uuid: UUID, name: "invoice.xml", amountOfPages: 1 } }) });
    const out = await callJson(await connect(client, true, true), "clearfacts_upload_document", { company_number: "0123123123", invoice_type: "SALE", file_path: file });
    expect(calls[0].file).toEqual({ name: "invoice.xml", type: "application/xml", size: 10, text: "<Invoice/>" });
    expect(out.document_id).toBe(UUID);
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("upload_document refuses local paths in HTTP mode, unsupported types and empty input, without calling the API", async () => {
    const { client, calls } = makeClient({});
    const remote = await connect(client, true, false);
    const base = { company_number: "0123123123", invoice_type: "PURCHASE" };
    await expect(callJson(remote, "clearfacts_upload_document", { ...base, file_path: "/etc/hosts" })).rejects.toThrow(/only available when the server runs locally/);
    await expect(callJson(remote, "clearfacts_upload_document", { ...base, content_base64: PDF_B64, file_name: "sheet.xlsx" })).rejects.toThrow(/Unsupported file type/);
    await expect(callJson(remote, "clearfacts_upload_document", { ...base, content_base64: PDF_B64 })).rejects.toThrow(/file_name is required/);
    await expect(callJson(remote, "clearfacts_upload_document", { ...base, content_base64: "not base64!", file_name: "a.pdf" })).rejects.toThrow(/not valid base64/);
    await expect(callJson(remote, "clearfacts_upload_document", base)).rejects.toThrow(/file_path or as content_base64/);
    const local = await connect(client, true, true);
    await expect(callJson(local, "clearfacts_upload_document", { ...base, file_path: "/nonexistent/clearfacts/a.pdf" })).rejects.toThrow(/File not found/);
    expect(calls).toHaveLength(0);
  });

  it("upload_archive_file passes archive type, category and optional flags", async () => {
    const { client, calls } = makeClient({ uploadArchiveFile: () => ({ uploadArchiveFile: { uuid: UUID, name: "contract.pdf", amountOfPages: 3 } }) });
    const out = await callJson(await connect(client, true), "clearfacts_upload_archive_file", {
      company_number: "0123123123",
      archive: "PERMANENT",
      category_id: "2fcff67d-3753-11e8-8c32-02907d97d1d8",
      content_base64: PDF_B64,
      file_name: "contract.pdf",
      date: "2026-12-01",
      downloadable: true,
    });
    expect(calls[0].variables).toEqual({
      companyNumber: "0123123123",
      filename: "contract.pdf",
      type: "PERMANENT",
      category: "2fcff67d-3753-11e8-8c32-02907d97d1d8",
      date: "2026-12-01",
      downloadable: true,
    });
    expect(out).toMatchObject({ uploaded: true, archive: "PERMANENT", document_id: UUID, pages: 3 });
  });

  it("an upload that fails upstream is reported as failed and is not retried", async () => {
    const { client, calls } = makeClient({ uploadFile: () => gqlError("The file could not be processed.", "graphql", "uploadFile") });
    const mcp = await connect(client, true);
    const res: any = await mcp.callTool({
      name: "clearfacts_upload_document",
      arguments: { company_number: "0123123123", invoice_type: "PURCHASE", content_base64: PDF_B64, file_name: "a.pdf" },
    });
    expect(res.isError).toBe(true);
    expect(res.content[0].text).toContain("The file could not be processed.");
    expect(calls).toHaveLength(1);
  });

  it("add_associate sends the documented argument and never asks for the password", async () => {
    const { client, calls } = makeClient({
      addAssociate: (v) => ({ addAssociate: { id: "198772ef-d095-4859-9328-dc47950853b9", ...v.associate, associateGroups: [{ id: "2ff2f0a8-3753-11e8-8c32-02907d97d1d8", name: "Test Group" }] } }),
    });
    const out = await callJson(await connect(client, true), "clearfacts_add_associate", {
      first_name: "Test",
      last_name: "Associate",
      email: "associate@acme.be",
      type: "ADMIN",
      group_ids: ["2ff2f0a8-3753-11e8-8c32-02907d97d1d8"],
    });
    expect(calls[0].contentType).toBe("application/json");
    expect(calls[0].query).not.toContain("plainPassword");
    expect(calls[0].variables).toEqual({
      associate: {
        firstName: "Test",
        lastName: "Associate",
        email: "associate@acme.be",
        type: "ADMIN",
        language: "nl_BE",
        active: true,
        sendActivationMail: true,
        associateGroups: [{ id: "2ff2f0a8-3753-11e8-8c32-02907d97d1d8" }],
      },
    });
    expect(out.created).toBe(true);
    expect(out.activation_mail_sent).toBe(true);
    expect(out.associate.id).toBe("198772ef-d095-4859-9328-dc47950853b9");
  });

  it("edit_associate sends only the changed fields and refuses an empty change", async () => {
    const { client, calls } = makeClient({ editAssociate: (v) => ({ editAssociate: { id: v.id, firstName: "Updated", lastName: "Associate", active: false } }) });
    const mcp = await connect(client, true);
    const out = await callJson(mcp, "clearfacts_edit_associate", { associate_id: "198772ef-d095-4859-9328-dc47950853b9", first_name: "Updated", active: false });
    expect(calls[0].variables).toEqual({ id: "198772ef-d095-4859-9328-dc47950853b9", associate: { firstName: "Updated", active: false } });
    expect(out.changed).toEqual(["firstName", "active"]);
    await expect(callJson(mcp, "clearfacts_edit_associate", { associate_id: "198772ef-d095-4859-9328-dc47950853b9" })).rejects.toThrow(/Nothing to change/);
    expect(calls).toHaveLength(1);
  });
});
