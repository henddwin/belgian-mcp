// Tool definitions. Every query and mutation used here is in the ClearFacts GraphQL schema reference at
// https://assets-prod.cdn.clearfacts.be/doc/index.html and the recipes at https://developer.clearfacts.be/
import fs from "node:fs";
import path from "node:path";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { ClearfactsError, type ClearfactsClient, type UploadFile } from "./client.js";

type Json = Record<string, any>;

export interface ToolOptions {
  allowWrite: boolean;
  /**
   * Whether upload tools may read a file from the machine the server runs on (`file_path`).
   * True for stdio (the server runs on the user's own machine), false for HTTP mode.
   */
  allowLocalFiles?: boolean;
}

export interface ToolSpec {
  name: string;
  write: boolean;
  summary: string;
}

const LOOKUP_TTL = 5 * 60_000;
/** Page size we ask for. The customers query is documented to return at most 100 per request. */
export const PAGE_SIZE = 100;
/** Upper bound on an uploaded file. ClearFacts documents no limit; this only protects the server's memory. */
export const MAX_UPLOAD_BYTES = 25 * 1024 * 1024;

// ---------- GraphQL documents (exported so tests can check them) ----------

const ADDRESS = "address { streetAddress extendedAddress postalCode locality country { iso2 name } }";
const ADMINISTRATION = `name companyType companyNumber vatNumber: companyNumber(formatted: true) companyNumberType vatLiable slug accountManager language emails { type emailAddress } ${ADDRESS}`;
const ASSOCIATE = "id firstName lastName email language type active associateGroups { id name email }";
const FILE = "uuid name amountOfPages comment tags";

export const Q = {
  accountant: `query accountant { accountant { name companyNumber systemName platformName email logo favicon ${ADDRESS} } }`,
  administrations: `query administrations($offset: Int, $first: Int) { administrations(offset: $offset, first: $first) { ${ADMINISTRATION} } }`,
  administration: `query administration($companyNumber: String!) { administration(companyNumber: $companyNumber) { ${ADMINISTRATION} } }`,
  journals: `query journals($companyNumber: String!) { journals(companyNumber: $companyNumber) { id name type creditNote default lastDocumentNumber } }`,
  customers: `query customers($companyNumber: String!, $offset: Int) { customers(companyNumber: $companyNumber, offset: $offset) { id companyNumber name email phone fax ${ADDRESS} } }`,
  document: `query document($id: ID!) { document(id: $id) { date comment file { ${FILE} } ... on InvoiceDocument { type paymentState } } }`,
  archiveCategories: `query archiveCategories($companyNumber: String) { archiveCategories(companyNumber: $companyNumber) { various { id name } permanent { id name } } }`,
  companyStatistics: `query companyStatistics($type: String!, $startPeriod: Date!, $endPeriod: Date!, $companyNumber: String, $invoicetype: InvoiceType, $worklist: Boolean, $offset: Int) { companyStatistics(type: $type, startPeriod: $startPeriod, endPeriod: $endPeriod, companyNumber: $companyNumber, invoicetype: $invoicetype, worklist: $worklist, offset: $offset) { companyNumber items { period value } } }`,
  associates: `query associates { associates { ${ASSOCIATE} } }`,
  associateGroups: `query associateGroups { associateGroups { id name email } }`,
  uploadFile: `mutation uploadFile($companyNumber: String, $filename: String!, $comment: String, $tags: [String], $invoicetype: InvoiceTypeArgument, $journal: String) { uploadFile(companyNumber: $companyNumber, filename: $filename, comment: $comment, tags: $tags, invoicetype: $invoicetype, journal: $journal) { ${FILE} } }`,
  uploadArchiveFile: `mutation uploadArchiveFile($companyNumber: String, $filename: String!, $type: VariousTypeArgument!, $category: String!, $date: Date, $read: Boolean, $downloadable: Boolean) { uploadArchiveFile(companyNumber: $companyNumber, filename: $filename, type: $type, category: $category, date: $date, read: $read, downloadable: $downloadable) { ${FILE} } }`,
  // plainPassword is deliberately not requested: a generated password must not pass through an AI conversation.
  addAssociate: `mutation addAssociate($associate: AddAssociateArgument!) { addAssociate(associate: $associate) { ${ASSOCIATE} } }`,
  editAssociate: `mutation editAssociate($id: ID!, $associate: EditAssociateArgument!) { editAssociate(id: $id, associate: $associate) { ${ASSOCIATE} } }`,
} as const;

// ---------- small helpers ----------

function ok(result: unknown) {
  return { content: [{ type: "text" as const, text: JSON.stringify(result, null, 1) }] };
}

function fail(e: unknown) {
  return { isError: true, content: [{ type: "text" as const, text: e instanceof Error ? e.message : String(e) }] };
}

function clean<T extends Json>(o: T): T {
  for (const k of Object.keys(o)) {
    const v = o[k];
    if (v === undefined || v === null || (Array.isArray(v) && v.length === 0)) delete o[k];
  }
  return o;
}

/** "BE 0123.456.789" -> "BE0123456789", "0123.456.789" -> "0123456789". The prefix is kept as given. */
export function normaliseCompanyNumber(input: string): string {
  return input.replace(/[\s.\-]/g, "").toUpperCase();
}

/** Digits only, for comparing "BE0123456789" with "0123456789". */
function digits(s: string | undefined | null): string {
  return (s ?? "").replace(/\D/g, "");
}

function slimAddress(a?: Json | null) {
  if (!a) return undefined;
  const out = clean({
    street: a.streetAddress,
    extra: a.extendedAddress,
    postal_code: a.postalCode,
    city: a.locality,
    country: a.country?.iso2,
  });
  return Object.keys(out).length ? out : undefined;
}

function slimAdministration(a: Json) {
  return clean({
    name: a.name,
    company_number: a.companyNumber,
    vat_number: a.vatNumber,
    company_number_type: a.companyNumberType,
    legal_form: a.companyType,
    vat_liable: a.vatLiable,
    language: a.language,
    account_manager: a.accountManager,
    slug: a.slug,
    address: slimAddress(a.address),
    delivery_emails: (a.emails ?? []).map((e: Json) => clean({ type: e.type, email: e.emailAddress })),
  });
}

function slimAssociate(a: Json) {
  return clean({
    id: a.id,
    name: [a.firstName, a.lastName].filter(Boolean).join(" "),
    first_name: a.firstName,
    last_name: a.lastName,
    email: a.email,
    type: a.type,
    active: a.active,
    language: a.language,
    groups: (a.associateGroups ?? []).map((g: Json) => clean({ id: g.id, name: g.name, email: g.email })),
  });
}

function slimFile(f: Json | null | undefined) {
  if (!f) return undefined;
  return clean({ document_id: f.uuid, file_name: f.name, pages: f.amountOfPages, comment: f.comment, tags: f.tags });
}

const CONTENT_TYPES: Record<string, string> = {
  ".pdf": "application/pdf",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".xml": "application/xml",
};

/** Build the file to upload from a local path (stdio only) or base64 content. */
export function resolveUpload(
  a: { file_path?: string; content_base64?: string; file_name?: string },
  allowLocalFiles: boolean,
): UploadFile {
  if (a.file_path && a.content_base64) throw new ClearfactsError("Give either file_path or content_base64, not both.");
  let data: Buffer;
  let name = a.file_name;
  if (a.file_path) {
    if (!allowLocalFiles) {
      throw new ClearfactsError("file_path is only available when the server runs locally (stdio). Send the file as content_base64 with a file_name.");
    }
    const p = path.resolve(a.file_path);
    let stat: fs.Stats;
    try {
      stat = fs.statSync(p);
    } catch {
      throw new ClearfactsError(`File not found: ${p}`);
    }
    if (!stat.isFile()) throw new ClearfactsError(`Not a file: ${p}`);
    if (stat.size > MAX_UPLOAD_BYTES) throw new ClearfactsError(`File is ${stat.size} bytes; this server uploads at most ${MAX_UPLOAD_BYTES} bytes.`);
    data = fs.readFileSync(p);
    name ??= path.basename(p);
  } else if (a.content_base64) {
    if (!name) throw new ClearfactsError("file_name is required with content_base64.");
    const b64 = a.content_base64.replace(/\s/g, "");
    if (!/^[A-Za-z0-9+/]*={0,2}$/.test(b64)) throw new ClearfactsError("content_base64 is not valid base64.");
    data = Buffer.from(b64, "base64");
  } else {
    throw new ClearfactsError("Give the file as file_path or as content_base64 with a file_name.");
  }
  if (data.length === 0) throw new ClearfactsError("The file is empty.");
  if (data.length > MAX_UPLOAD_BYTES) throw new ClearfactsError(`File is ${data.length} bytes; this server uploads at most ${MAX_UPLOAD_BYTES} bytes.`);
  const contentType = CONTENT_TYPES[path.extname(name).toLowerCase()];
  if (!contentType) {
    throw new ClearfactsError(`Unsupported file type for "${name}". ClearFacts accepts PDF (.pdf), JPEG images (.jpg, .jpeg) and XML e-invoices (.xml).`);
  }
  return { name, contentType, data: new Uint8Array(data) };
}

const companyNumber = z
  .string()
  .min(8)
  .describe('Company number of the administration (the VAT number for VAT-liable companies), e.g. "0123456789" or "BE0123456789". Spaces and dots are removed.');
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD");
const language = z.enum(["nl_BE", "fr_BE", "en_BE", "de_BE"]);
const associateType = z.enum(["ADMIN", "ASSOCIATE", "SUPPORT"]);

// ---------- registration ----------

export const TOOL_SPECS: ToolSpec[] = [];

export function registerTools(server: McpServer, client: ClearfactsClient, opts: ToolOptions): string[] {
  const registered: string[] = [];
  const allowLocalFiles = opts.allowLocalFiles ?? false;

  function tool<S extends z.ZodRawShape>(
    name: string,
    write: boolean,
    summary: string,
    description: string,
    shape: S,
    handler: (args: z.infer<z.ZodObject<S>>) => Promise<unknown>,
  ) {
    if (!TOOL_SPECS.some((t) => t.name === name)) TOOL_SPECS.push({ name, write, summary });
    if (write && !opts.allowWrite) return;
    const desc = write ? `Writes: ${description}` : description;
    server.registerTool(
      name,
      {
        description: desc,
        inputSchema: shape as any,
        annotations: write
          ? // editing an associate can block a login or replace all its groups and roles
            { readOnlyHint: false, destructiveHint: name === "clearfacts_edit_associate", openWorldHint: true }
          : { readOnlyHint: true, openWorldHint: true },
      },
      (async (args: any) => {
        try {
          return ok(await handler(args));
        } catch (e) {
          return fail(e);
        }
      }) as any,
    );
    registered.push(name);
  }

  /** All administrations the token can see. Pages until an empty page, so it does not depend on the server's page cap. */
  const allAdministrations = () =>
    client.cached("administrations", LOOKUP_TTL, async () => {
      const rows: Json[] = [];
      for (let offset = 0; offset < 20_000; ) {
        const data = await client.query<{ administrations: Json[] | null }>(Q.administrations, { offset, first: PAGE_SIZE });
        const page = data.administrations ?? [];
        if (page.length === 0) break;
        rows.push(...page);
        offset += page.length;
      }
      return rows;
    });

  // ----- read -----

  tool(
    "clearfacts_get_current_user",
    false,
    "Who the token belongs to. Use to check the connection.",
    "Returns the ClearFacts user the token belongs to (username, email, and name and locale when the token has the profile scope). Use it first to check that the connection works.",
    {},
    async () => {
      const u = await client.userinfo();
      return clean({
        username: u.username,
        email: u.email,
        name: u.name,
        given_name: u.given_name,
        family_name: u.family_name,
        locale: u.locale,
        sub: u.sub,
        auth: client.usesPersonalToken ? "personal access token" : "OpenID Connect",
      });
    },
  );

  tool(
    "clearfacts_get_accountant",
    false,
    "The accounting firm behind this ClearFacts platform: name, company number, email, address.",
    "Returns the accounting firm the user is linked to: name, company number, platform name, default email, address and logo URL. Use it to answer 'who is my accountant' or to name the firm in a message. Needs the accountant scope.",
    {},
    async () => {
      const { accountant: a } = await client.query<{ accountant: Json | null }>(Q.accountant);
      if (!a) throw new ClearfactsError("ClearFacts returned no accountant for this user.");
      return clean({
        name: a.name,
        company_number: a.companyNumber,
        platform_name: a.platformName,
        system_name: a.systemName,
        email: a.email,
        address: slimAddress(a.address),
        logo_url: a.logo,
        favicon_url: a.favicon,
      });
    },
  );

  tool(
    "clearfacts_list_administrations",
    false,
    "Administrations (client companies) the user can access, optionally filtered by name, number or account manager.",
    "Returns the administrations (client companies) the user has access to: name, company number, VAT number with country prefix, legal form, VAT liability, language, account manager and city. " +
      "Filter with `search` (part of the name or of the company number) or `account_manager` (email). Use it to find the company number that every other tool needs. Needs the read_administrations scope.",
    {
      search: z.string().optional().describe("Part of the company name, or (part of) the company number"),
      account_manager: z.string().optional().describe("Email address of the account manager at the accounting firm"),
      vat_liable: z.boolean().optional().describe("Only administrations that are (true) or are not (false) liable for VAT"),
      limit: z.number().int().min(1).max(1000).default(100).describe("Maximum number of administrations to return"),
    },
    async (a) => {
      const all = await allAdministrations();
      const needle = a.search?.trim().toLowerCase();
      const needleDigits = digits(a.search);
      const manager = a.account_manager?.trim().toLowerCase();
      const matching = all.filter((x) => {
        if (needle) {
          const byName = String(x.name ?? "").toLowerCase().includes(needle);
          const byNumber = needleDigits.length >= 4 && digits(x.companyNumber).includes(needleDigits);
          if (!byName && !byNumber) return false;
        }
        if (manager && String(x.accountManager ?? "").toLowerCase() !== manager) return false;
        if (a.vat_liable !== undefined && x.vatLiable !== a.vat_liable) return false;
        return true;
      });
      return {
        total_accessible: all.length,
        matching: matching.length,
        truncated: matching.length > a.limit,
        administrations: matching.slice(0, a.limit).map((x) => {
          const s = slimAdministration(x);
          const { delivery_emails: _emails, slug: _slug, address, ...rest } = s as Json;
          return clean({ ...rest, city: address?.city });
        }),
      };
    },
  );

  tool(
    "clearfacts_get_administration",
    false,
    "One administration with address, account manager and the email addresses that deliver documents to its inbox.",
    "Returns one administration by company number: name, legal form, VAT liability, address, language, account manager, and the delivery email addresses per document type (purchase, sale, various). " +
      "Use it to answer 'where do I mail my purchase invoices' or 'who handles this file at the accountant'. Needs the read_administrations scope.",
    { company_number: companyNumber },
    async (a) => {
      const number = normaliseCompanyNumber(a.company_number);
      const { administration } = await client.query<{ administration: Json | null }>(Q.administration, { companyNumber: number });
      if (!administration) {
        throw new ClearfactsError(`No administration with company number ${number} is visible to this user. Use clearfacts_list_administrations to see which ones are.`);
      }
      return slimAdministration(administration);
    },
  );

  tool(
    "clearfacts_list_journals",
    false,
    "Journals (dagboeken) of an administration with type, credit-note flag, default flag and last document number.",
    "Returns the journals of one administration: id, name, type (PURCHASE, SALE or VARIOUS), whether it is a credit-note journal, whether it is the default for its type, and the last document number used. " +
      "Use it to pick the journal id for an upload or to see the last booked number. Needs the journal_read scope.",
    {
      company_number: companyNumber,
      type: z.enum(["PURCHASE", "SALE", "VARIOUS"]).optional().describe("Only journals of this type"),
    },
    async (a) => {
      const { journals } = await client.query<{ journals: Json[] | null }>(Q.journals, { companyNumber: normaliseCompanyNumber(a.company_number) });
      const rows = (journals ?? []).filter((j) => !a.type || j.type === a.type);
      return {
        count: rows.length,
        journals: rows.map((j) =>
          clean({ id: j.id, name: j.name, type: j.type, credit_note: j.creditNote, default: j.default, last_document_number: j.lastDocumentNumber }),
        ),
      };
    },
  );

  tool(
    "clearfacts_list_customers",
    false,
    "Customers of an administration (id, name, company number, email, phone, address), optionally filtered by name or number.",
    "Returns the customers (business partners on the sales side) of one administration: id, name, company number, email, phone and address. ClearFacts returns 100 per request; this tool pages until `limit`. " +
      "Filter with `search` (part of the name, the id or the company number). Use it to look up a customer before preparing a sales invoice. Needs the contact_read scope. The API has no supplier list.",
    {
      company_number: companyNumber,
      search: z.string().optional().describe("Part of the customer name, the customer id, or (part of) its company number"),
      limit: z.number().int().min(1).max(5000).default(200).describe("Maximum number of customers to return"),
    },
    async (a) => {
      const number = normaliseCompanyNumber(a.company_number);
      const needle = a.search?.trim().toLowerCase();
      const needleDigits = digits(a.search);
      const out: Json[] = [];
      let read = 0;
      let more = false;
      for (let offset = 0; ; ) {
        const { customers } = await client.query<{ customers: Json[] | null }>(Q.customers, { companyNumber: number, offset });
        const page = customers ?? [];
        read += page.length;
        for (const c of page) {
          if (needle) {
            const hit =
              String(c.name ?? "").toLowerCase().includes(needle) ||
              String(c.id ?? "").toLowerCase() === needle ||
              (needleDigits.length >= 4 && digits(c.companyNumber).includes(needleDigits));
            if (!hit) continue;
          }
          out.push(c);
        }
        // documented: at most 100 customers per request, so a shorter page is the last one
        if (page.length < PAGE_SIZE) break;
        offset += page.length;
        if (out.length > a.limit) {
          more = true;
          break;
        }
      }
      return {
        customers_read: read,
        matching: out.length > a.limit ? undefined : out.length,
        truncated: more || out.length > a.limit,
        customers: out.slice(0, a.limit).map((c) =>
          clean({ id: c.id, name: c.name, company_number: c.companyNumber, email: c.email, phone: c.phone, fax: c.fax, address: slimAddress(c.address) }),
        ),
      };
    },
  );

  tool(
    "clearfacts_get_document",
    false,
    "One uploaded document by id: date, comment, file name, pages, and for invoices the type and payment state.",
    "Returns one document by its id (the uuid returned by an upload): document date, comment, file name, page count, tags, and for invoices the type (PURCHASE, SALE, VARIOUS) and payment state (PAID or UNPAID). " +
      "Use it to check what happened to a document you uploaded. ClearFacts has no way to list or search documents, so the id must be known.",
    { document_id: z.string().min(8).describe("The uuid returned by clearfacts_upload_document or clearfacts_upload_archive_file") },
    async (a) => {
      const { document: d } = await client.query<{ document: Json | null }>(Q.document, { id: a.document_id });
      if (!d) throw new ClearfactsError(`No document with id ${a.document_id} is visible to this user.`);
      return clean({
        document_id: d.file?.uuid ?? a.document_id,
        date: d.date,
        comment: d.comment,
        invoice_type: d.type,
        payment_state: d.paymentState,
        file: slimFile(d.file),
      });
    },
  );

  tool(
    "clearfacts_list_archive_categories",
    false,
    "Archive categories of an administration, for the various archive and the permanent archive.",
    "Returns the archive categories of one administration, split in `various` (the yearly various archive) and `permanent` (the permanent file, e.g. a rental contract). Category names are in Dutch. " +
      "Use it to pick the category id before an archive upload. Needs the archive_read scope.",
    { company_number: companyNumber },
    async (a) => {
      const { archiveCategories: c } = await client.query<{ archiveCategories: Json | null }>(Q.archiveCategories, {
        companyNumber: normaliseCompanyNumber(a.company_number),
      });
      if (!c) throw new ClearfactsError("ClearFacts returned no archive categories for this administration.");
      const slim = (rows?: Json[] | null) => (rows ?? []).map((r) => ({ id: r.id, name: r.name }));
      return { various: slim(c.various), permanent: slim(c.permanent) };
    },
  );

  tool(
    "clearfacts_get_company_statistics",
    false,
    "Monthly counts per administration: documents processed, or invoices recognised automatically (AIR).",
    "Returns monthly statistics per administration between two dates, with a total per administration and per month. " +
      "`type` is `processing` (documents processed through ClearFacts into the accounting software) or `AIR` (invoices recognised by automatic invoice recognition). " +
      "Use it for 'how many documents did client X deliver this year' or to compare months. `invoice_type`, `worklist` and `offset` only apply to `processing`. Needs the statistics scope.",
    {
      type: z.enum(["processing", "AIR"]),
      start_date: date.describe("First day of the period, YYYY-MM-DD"),
      end_date: date.describe("Last day of the period, YYYY-MM-DD"),
      company_number: companyNumber.optional().describe("Only this administration. Leave out for all administrations the user can see."),
      invoice_type: z.enum(["PURCHASE", "SALE", "VARIOUS"]).optional().describe("processing only: count only this document type"),
      worklist: z.boolean().optional().describe("processing only: true = only documents processed through the worklist, false = only the others"),
      offset: z.number().int().min(0).optional().describe("processing only: result to start from, for paging through many administrations"),
    },
    async (a) => {
      if (a.end_date < a.start_date) throw new ClearfactsError("end_date is before start_date.");
      if (a.type === "AIR" && (a.invoice_type !== undefined || a.worklist !== undefined || a.offset !== undefined)) {
        throw new ClearfactsError("invoice_type, worklist and offset only apply to type `processing`.");
      }
      const vars = clean({
        type: a.type,
        startPeriod: a.start_date,
        endPeriod: a.end_date,
        companyNumber: a.company_number ? normaliseCompanyNumber(a.company_number) : undefined,
        invoicetype: a.invoice_type,
        worklist: a.worklist,
        offset: a.offset,
      });
      const { companyStatistics } = await client.query<{ companyStatistics: Json[] | null }>(Q.companyStatistics, vars);
      const rows = companyStatistics ?? [];
      const perMonth: Record<string, number> = {};
      let total = 0;
      const companies = rows.map((r) => {
        let sum = 0;
        const months = (r.items ?? []).map((i: Json) => {
          const v = typeof i.value === "number" ? i.value : 0;
          sum += v;
          perMonth[i.period] = (perMonth[i.period] ?? 0) + v;
          return { period: i.period, value: v };
        });
        total += sum;
        return { company_number: r.companyNumber, total: sum, months };
      });
      return {
        type: a.type,
        period: { from: a.start_date, to: a.end_date },
        administrations: companies.length,
        total,
        total_per_month: perMonth,
        companies,
      };
    },
  );

  tool(
    "clearfacts_list_associates",
    false,
    "Staff of the accounting firm on ClearFacts: name, email, role, active, groups.",
    "Returns the associates (staff of the accounting firm) on the platform: id, name, email, type (ADMIN, ASSOCIATE or SUPPORT), whether they can log in, language and groups. " +
      "Use it to see who works on the platform or to find an associate id. For accounting-firm users; needs the associate_read scope.",
    { active: z.boolean().optional().describe("Only associates that can (true) or cannot (false) log in") },
    async (a) => {
      const { associates } = await client.query<{ associates: Json[] | null }>(Q.associates);
      const rows = (associates ?? []).filter((x) => a.active === undefined || x.active === a.active);
      return { count: rows.length, associates: rows.map(slimAssociate) };
    },
  );

  tool(
    "clearfacts_list_associate_groups",
    false,
    "Associate groups (teams) of the accounting firm with id, name and group email.",
    "Returns the associate groups (teams of staff at the accounting firm): id, name and group email. Use it to find the group ids needed when adding or editing an associate. Needs the associate_read scope.",
    {},
    async () => {
      const { associateGroups } = await client.query<{ associateGroups: Json[] | null }>(Q.associateGroups);
      const rows = associateGroups ?? [];
      return { count: rows.length, groups: rows.map((g) => clean({ id: g.id, name: g.name, email: g.email })) };
    },
  );

  // ----- write -----

  const fileShape = {
    file_path: z.string().optional().describe("Path of the file on the machine this server runs on. Only when the server runs locally (stdio)."),
    content_base64: z.string().optional().describe("The file content as base64, when the file is not on the server's machine. Needs file_name."),
    file_name: z.string().optional().describe("File name with extension (.pdf, .jpg, .jpeg or .xml). Defaults to the name in file_path."),
  };

  tool(
    "clearfacts_upload_document",
    true,
    "Upload a purchase invoice, sales invoice or various document to the inbox of an administration.",
    "Uploads a file to the ClearFacts inbox of one administration, where the accountant processes it. This delivers the document to the accounting firm and cannot be undone through the API. " +
      "Accepts PDF, JPEG, or an XML e-invoice (Peppol BIS Billing 3, UBL.BE or E-FFF). Returns the new document id, file name and page count. " +
      "Confirm the administration, the file and the type with the user first. Needs the upload_document scope.",
    {
      company_number: companyNumber,
      invoice_type: z.enum(["PURCHASE", "SALE", "VARIOUS"]).describe("PURCHASE = purchase invoice, SALE = sales invoice, VARIOUS = other document"),
      ...fileShape,
      journal_id: z.string().optional().describe("Journal to send the file to (id from clearfacts_list_journals). Leave out for the default."),
      comment: z.string().max(1000).optional().describe("Comment for the accountant"),
      tags: z.array(z.string()).max(20).optional().describe("Tags for the file"),
    },
    async (a) => {
      const file = resolveUpload(a, allowLocalFiles);
      const vars = clean({
        companyNumber: normaliseCompanyNumber(a.company_number),
        filename: file.name,
        invoicetype: a.invoice_type,
        journal: a.journal_id,
        comment: a.comment,
        tags: a.tags,
      });
      const { uploadFile } = await client.mutate<{ uploadFile: Json | null }>(Q.uploadFile, vars, file);
      if (!uploadFile?.uuid) throw new ClearfactsError("ClearFacts accepted the request but returned no document id. Check the inbox before uploading again.");
      return { uploaded: true, company_number: vars.companyNumber, invoice_type: a.invoice_type, bytes: file.data.length, ...slimFile(uploadFile) };
    },
  );

  tool(
    "clearfacts_upload_archive_file",
    true,
    "Upload a file straight into the various or permanent archive of an administration, under a category.",
    "Uploads a file directly into the archive of one administration, where the client can see it. This cannot be undone through the API. " +
      "`archive` is VARIOUS or PERMANENT and `category_id` comes from clearfacts_list_archive_categories (same archive). Returns the new document id, file name and page count. " +
      "Confirm the administration, the file and the category with the user first. Needs the archive_actions scope.",
    {
      company_number: companyNumber,
      archive: z.enum(["VARIOUS", "PERMANENT"]),
      category_id: z.string().min(1).describe("Category id from clearfacts_list_archive_categories"),
      ...fileShape,
      date: date.optional().describe("Document date, YYYY-MM-DD"),
      read: z.boolean().optional().describe("Mark as read. ClearFacts defaults to true."),
      downloadable: z.boolean().optional().describe("Whether the client may download it. ClearFacts defaults to false."),
    },
    async (a) => {
      const file = resolveUpload(a, allowLocalFiles);
      const vars = clean({
        companyNumber: normaliseCompanyNumber(a.company_number),
        filename: file.name,
        type: a.archive,
        category: a.category_id,
        date: a.date,
        read: a.read,
        downloadable: a.downloadable,
      });
      const { uploadArchiveFile } = await client.mutate<{ uploadArchiveFile: Json | null }>(Q.uploadArchiveFile, vars, file);
      if (!uploadArchiveFile?.uuid) throw new ClearfactsError("ClearFacts accepted the request but returned no document id. Check the archive before uploading again.");
      return { uploaded: true, company_number: vars.companyNumber, archive: a.archive, category_id: a.category_id, bytes: file.data.length, ...slimFile(uploadArchiveFile) };
    },
  );

  tool(
    "clearfacts_add_associate",
    true,
    "Create a staff login at the accounting firm (sends an activation email by default).",
    "Creates an associate (a staff login at the accounting firm) and returns it with its new id. By default ClearFacts sends an activation email to the new person, which is a message to a third party. " +
      "The generated password is never returned by this tool, so keep send_activation_mail on unless the person gets access another way. " +
      "For accounting-firm admins; confirm name, email and role with the user first. Needs the associate_actions scope.",
    {
      first_name: z.string().min(1),
      last_name: z.string().min(1),
      email: z.string().email(),
      type: associateType.describe("ADMIN = full access including management, ASSOCIATE = what the admins configured, SUPPORT = very limited access"),
      language: language.default("nl_BE"),
      active: z.boolean().default(true).describe("Whether the associate can log in"),
      group_ids: z.array(z.string()).optional().describe("Associate group ids from clearfacts_list_associate_groups"),
      send_activation_mail: z.boolean().default(true).describe("Send the activation email to the new associate"),
    },
    async (a) => {
      const associate = clean({
        firstName: a.first_name,
        lastName: a.last_name,
        email: a.email,
        type: a.type,
        language: a.language,
        active: a.active,
        sendActivationMail: a.send_activation_mail,
        associateGroups: a.group_ids?.map((id) => ({ id })),
      });
      const { addAssociate } = await client.mutate<{ addAssociate: Json | null }>(Q.addAssociate, { associate });
      if (!addAssociate?.id) throw new ClearfactsError("ClearFacts returned no associate. Check clearfacts_list_associates before trying again.");
      return { created: true, activation_mail_sent: a.send_activation_mail, associate: slimAssociate(addAssociate) };
    },
  );

  tool(
    "clearfacts_edit_associate",
    true,
    "Change a staff login at the accounting firm: name, email, role, language, groups, active.",
    "Changes an existing associate and returns the updated record. Only the fields you pass change. Passing `type` overwrites the current roles and passing `group_ids` replaces all current groups. " +
      "Setting `active` to false blocks the person from logging in. For accounting-firm admins; confirm with the user first. Needs the associate_actions scope.",
    {
      associate_id: z.string().min(1).describe("Id from clearfacts_list_associates"),
      first_name: z.string().min(1).optional(),
      last_name: z.string().min(1).optional(),
      email: z.string().email().optional(),
      type: associateType.optional(),
      language: language.optional(),
      active: z.boolean().optional(),
      group_ids: z.array(z.string()).optional().describe("Replaces all current groups. An empty list is ignored."),
      send_activation_mail: z.boolean().optional().describe("Send an activation email to the associate"),
    },
    async (a) => {
      const associate = clean({
        firstName: a.first_name,
        lastName: a.last_name,
        email: a.email,
        type: a.type,
        language: a.language,
        active: a.active,
        sendActivationMail: a.send_activation_mail,
        associateGroups: a.group_ids?.map((id) => ({ id })),
      });
      if (Object.keys(associate).length === 0) throw new ClearfactsError("Nothing to change: pass at least one field.");
      const { editAssociate } = await client.mutate<{ editAssociate: Json | null }>(Q.editAssociate, { id: a.associate_id, associate });
      if (!editAssociate) throw new ClearfactsError(`ClearFacts returned no associate for id ${a.associate_id}.`);
      return { updated: true, changed: Object.keys(associate), associate: slimAssociate(editAssociate) };
    },
  );

  return registered;
}

/** Static list of every tool (read and write), for docs and mcp.json. */
export function allToolSpecs(client: ClearfactsClient): ToolSpec[] {
  const fake = { registerTool: () => undefined } as unknown as McpServer;
  registerTools(fake, client, { allowWrite: true });
  return [...TOOL_SPECS];
}

export const SERVER_NAME = "belgian-mcp-clearfacts";
export const SERVER_VERSION = "0.1.0";

/** One MCP server instance with all tools registered (write tools only when allowWrite). */
export function createServer(client: ClearfactsClient, opts: ToolOptions): McpServer {
  const server = new McpServer(
    { name: SERVER_NAME, version: SERVER_VERSION },
    {
      instructions:
        "ClearFacts (pre-accounting platform that Belgian accountants give their clients). An administration is one client company, " +
        "identified by its company number (the VAT number without or with the BE prefix). Start with clearfacts_list_administrations to find it. " +
        "The API cannot list or search documents: a document can only be read by the id returned when it was uploaded. " +
        (opts.allowWrite
          ? "Write tools are enabled: confirm with the user before uploading a file or changing an associate."
          : "Read-only mode."),
    },
  );
  registerTools(server, client, opts);
  return server;
}
