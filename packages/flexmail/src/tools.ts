import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { FlexmailClient, configFromEnv } from "./client.js";

export const SERVER_INFO = { name: "belgian-mcp-flexmail", version: "0.1.0" };

export const INSTRUCTIONS =
  "Access to one Flexmail email marketing account: contacts, interests, segments, sources, custom fields, opt-in forms and webhooks. " +
  "Read-only unless the operator set FLEXMAIL_ALLOW_WRITE=1; write tools then exist and their description starts with 'Writes:'. " +
  "The Flexmail REST API covers contact management only: it has no campaigns, emails or statistics. " +
  "Contact ids are numbers, interest ids are UUIDs. Flexmail allows 60 requests per minute and a monthly request limit set by the plan, " +
  "so prefer one filtered call over paging through every contact. Start with flexmail_get_account to test the connection.";

// One client per process (serverless platforms often reuse instances).
let shared: FlexmailClient | null = null;
export function sharedFlexmailClient(): FlexmailClient {
  if (!shared) shared = new FlexmailClient(configFromEnv());
  return shared;
}

export function createServer(flexmail: FlexmailClient = sharedFlexmailClient()): McpServer {
  const server = new McpServer(SERVER_INFO, { instructions: INSTRUCTIONS });
  registerTools(server, flexmail);
  return server;
}

// ---------- helpers ----------

function ok(data: unknown) {
  return { content: [{ type: "text" as const, text: JSON.stringify(data, null, 1) }] };
}
function fail(e: unknown) {
  const message = e instanceof Error ? e.message : String(e);
  return { content: [{ type: "text" as const, text: JSON.stringify({ error: message }) }], isError: true };
}

/** Removes HAL navigation (`_links`) at every level; the tools expose ids instead. */
export function stripLinks<T>(value: T): T {
  if (Array.isArray(value)) return value.map(stripLinks) as unknown as T;
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (k !== "_links") out[k] = stripLinks(v);
    }
    return out as T;
  }
  return value;
}

/** Items of a HAL collection (`_embedded.item`), without `_links`. */
export function halItems(data: any): any[] {
  const items = data?._embedded?.item;
  return Array.isArray(items) ? stripLinks(items) : [];
}

/** A collection answer in one flat shape. `total`, `limit` and `offset` are passed on only when Flexmail sent them. */
export function collection(data: any, items: any[] = halItems(data)) {
  const out: Record<string, unknown> = {};
  if (typeof data?.total === "number") out.total = data.total;
  if (typeof data?.limit === "number") out.limit = data.limit;
  if (typeof data?.offset === "number") out.offset = data.offset;
  out.returned = items.length;
  if (typeof data?.total === "number" && typeof data?.offset === "number") {
    out.hasMore = data.offset + items.length < data.total;
  }
  out.items = items;
  return out;
}

/** Flexmail returns each interest subscription as { interest_id, _embedded: { interest } }. */
export function normalizeInterestSubscriptions(data: any) {
  return halItems(data).map((s: any) => ({
    interest_id: s.interest_id,
    name: s._embedded?.interest?.name ?? null,
    visibility: s._embedded?.interest?.visibility ?? null,
  }));
}

const READ_ONLY = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true } as const;
const WRITE_ADDITIVE = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true } as const;
const WRITE_UPDATE = { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true } as const;
const WRITE_DESTRUCTIVE = { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: true } as const;

// Field shapes, limits and enums below are taken from Flexmail's OpenAPI document (version 1.6.0, checked 24 December 2026).

export const SUPPORTED_LANGUAGES = [
  "nl", "fr", "de", "it", "es", "ru", "da", "se", "zh", "pt", "pl", "en", "hu", "bg", "hr", "cs", "et", "fi", "el",
  "ga", "lv", "lt", "mt", "ro", "sk", "sl", "uk", "ca", "tr",
] as const;

const language = z
  .enum(SUPPORTED_LANGUAGES)
  .describe("Two-letter language code. Must be one of the account's configured contact languages (see flexmail_get_account).");
const contactId = z.number().int().min(1).describe("Flexmail contact id (a number)");
const numericId = z.number().int().min(1);
const uuid = z.string().uuid();
const interestId = uuid.describe("Interest id (a UUID, see flexmail_list_interests)");
const limit = z.number().int().min(1).max(500).optional().describe("Items per page, 1 to 500 (Flexmail's default is 25)");
const offset = z.number().int().min(0).optional().describe("Items to skip before the page starts (default 0)");
const email = z.string().email().max(200);
const customFields = z
  .record(z.union([z.string(), z.number(), z.array(z.string()), z.null()]))
  .describe(
    "Custom field values keyed by the field's placeholder (see flexmail_list_custom_fields): text, a number, a date as YYYY-MM-DD, " +
      "a list of option values for a multiple choice field, or null to empty the field. An unknown placeholder makes Flexmail answer 400.",
  );
const interestName = z
  .string()
  .min(1)
  .max(50)
  .regex(/^[^,]*$/, "No commas allowed")
  .describe("Internal name used inside the Flexmail account (max 50 characters, no commas)");
const interestVisibility = z.enum(["public", "private"]);
const interestLabel = z.string().max(50).describe("Public name shown to contacts (max 50 characters)");
const interestDescription = z.string().max(100).describe("Description shown to contacts (max 100 characters)");
const openTrackingConsent = z
  .enum(["yes", "no"])
  .describe(
    "The person's answer to tracking email opens: yes or no. Leave it out when you have no answer; the consent then stays not set. " +
      "Only the contact can reverse a no.",
  );

function createdId(res: { data: any; location: string | null }): unknown {
  if (res.data && typeof res.data === "object" && "id" in res.data) return res.data.id;
  return null;
}

type Handler = (args: any) => Promise<unknown>;
interface ToolConfig {
  title: string;
  description: string;
  inputSchema: Record<string, z.ZodTypeAny>;
  annotations: Record<string, boolean>;
}

/** Registers the tools and returns the names that were registered. Write tools only when the client allows writing. */
export function registerTools(server: McpServer, flexmail: FlexmailClient): string[] {
  const names: string[] = [];
  const add = (name: string, config: ToolConfig, handler: Handler) => {
    names.push(name);
    server.registerTool(name, config, async (args: any) => {
      try {
        return ok(await handler(args ?? {}));
      } catch (e) {
        return fail(e);
      }
    });
  };
  const read = (name: string, config: Omit<ToolConfig, "annotations">, handler: Handler) =>
    add(name, { ...config, annotations: READ_ONLY }, handler);
  const write = (name: string, config: ToolConfig, handler: Handler) => {
    if (!flexmail.config.allowWrite) return;
    if (!config.description.startsWith("Writes:")) throw new Error(`Write tool ${name} must have a description that starts with "Writes:".`);
    add(name, config, handler);
  };
  const path = (strings: TemplateStringsArray, ...values: (string | number)[]) =>
    strings.reduce((acc, s, i) => acc + s + (i < values.length ? encodeURIComponent(String(values[i])) : ""), "");

  // ===================== READ TOOLS =====================

  read(
    "flexmail_get_account",
    {
      title: "Flexmail account info",
      description:
        "Who the token belongs to (first name, name, company, email of the authenticated user) and the account's configured contact " +
        "languages with the default language. Call this first to test the connection, and before writing a contact's language.",
      inputSchema: {},
    },
    async () => {
      const [root, languages] = await Promise.all([flexmail.get("/"), flexmail.get("/account-contact-languages")]);
      return {
        apiHost: flexmail.config.baseUrl,
        writeEnabled: flexmail.config.allowWrite,
        user: root?.user ?? null,
        contactLanguages: languages?.languages ?? [],
        defaultLanguage: languages?.default_language ?? null,
      };
    },
  );

  read(
    "flexmail_list_contacts",
    {
      title: "List contacts",
      description:
        "A page of contacts (id, email, first_name, name, language, custom_fields, open_tracking_consent) with the total count. Filter on one interest id to get " +
        "only the contacts actively subscribed to that interest; with limit 1 this is a cheap way to count them. " +
        "To look up one person by email use flexmail_get_contact instead.",
      inputSchema: {
        interest_id: interestId.optional().describe("Only contacts actively subscribed to this interest (one UUID)"),
        limit,
        offset,
      },
    },
    async (a) => collection(await flexmail.get("/contacts", { interest: a.interest_id, limit: a.limit, offset: a.offset })),
  );

  read(
    "flexmail_get_contact",
    {
      title: "Get one contact",
      description:
        "One contact by id or by email address: email, names, language, custom field values and open_tracking_consent (yes, no or " +
        "not_set), plus (by default) the interests the " +
        "contact is subscribed to and the sources the contact came from. Returns found: false when no contact has that email. " +
        "Use it to answer 'is this person on our list and for what'.",
      inputSchema: {
        id: contactId.optional(),
        email: email.optional().describe("Email address to look up. Give either id or email."),
        include: z
          .array(z.enum(["interests", "sources", "preferences"]))
          .optional()
          .describe(
            "Related data to fetch, one extra request each. Default: interests and sources. " +
              "'preferences' is Flexmail's older, deprecated model and only useful on accounts that do not use interests.",
          ),
      },
    },
    async (a) => {
      if ((a.id === undefined) === (a.email === undefined)) throw new Error("Give exactly one of id or email.");
      let contact: any;
      if (a.id !== undefined) {
        contact = stripLinks(await flexmail.get(path`/contacts/${a.id}`));
      } else {
        const matches = halItems(await flexmail.get("/contacts", { email: a.email }));
        if (matches.length === 0) return { found: false, email: a.email };
        contact = matches[0];
      }
      const include: string[] = a.include ?? ["interests", "sources"];
      const out: Record<string, unknown> = { found: true, contact };
      const jobs: Promise<void>[] = [];
      if (include.includes("interests")) {
        jobs.push(
          flexmail.get(path`/contacts/${contact.id}/interest-subscriptions`).then((d) => {
            out.interests = normalizeInterestSubscriptions(d);
          }),
        );
      }
      if (include.includes("sources")) {
        jobs.push(
          flexmail.get(path`/contacts/${contact.id}/sources`, { limit: 500 }).then((d) => {
            out.sources = halItems(d);
          }),
        );
      }
      if (include.includes("preferences")) {
        jobs.push(
          flexmail.get(path`/contacts/${contact.id}/preferences`, { limit: 500 }).then((d) => {
            out.preferences = halItems(d);
          }),
        );
      }
      await Promise.all(jobs);
      return out;
    },
  );

  read(
    "flexmail_list_interests",
    {
      title: "List interests",
      description:
        "The account's interests (id, internal name, visibility public or private, public label, description) with the total count. " +
        "Interests are the topics contacts subscribe to. Use it to find an interest id before filtering contacts or subscribing someone.",
      inputSchema: {
        name: z.string().optional().describe("Only interests whose name contains this text"),
        visibility: interestVisibility.optional().describe("Only public or only private interests"),
        order_direction: z.enum(["asc", "desc"]).optional().describe("Sort by name ascending (default) or descending"),
        limit,
        offset,
      },
    },
    async (a) =>
      collection(
        await flexmail.get("/interests", {
          name: a.name,
          visibility: a.visibility,
          order_by: a.order_direction ? "name" : undefined,
          order_direction: a.order_direction,
          limit: a.limit,
          offset: a.offset,
        }),
      ),
  );

  read(
    "flexmail_get_interest",
    {
      title: "Get one interest",
      description: "One interest by id: internal name, visibility, public label and description.",
      inputSchema: { id: interestId },
    },
    async (a) => stripLinks(await flexmail.get(path`/interests/${a.id}`)),
  );

  read(
    "flexmail_get_interest_translations",
    {
      title: "Get interest translations",
      description:
        "The label and description of one interest in every configured contact language (for example nl, fr, en). " +
        "Flexmail answers 404 when the account has only one contact language. Use it to check what Dutch- and French-speaking contacts see.",
      inputSchema: { id: interestId },
    },
    async (a) => stripLinks(await flexmail.get(path`/interests/${a.id}/translations`)),
  );

  read(
    "flexmail_list_segments",
    {
      title: "List segments",
      description:
        "All valid and active segments: id, name, number_of_contacts, parent_id when the segment has a parent, and last_campaign_date " +
        "when a campaign was ever sent to it. Use it for 'how big is each audience' and 'when did we last mail this group'.",
      inputSchema: {},
    },
    async () => collection(await flexmail.get("/segments")),
  );

  read(
    "flexmail_list_sources",
    {
      title: "List sources",
      description:
        "The account's sources (id, name) with the total count. A source records where a contact came from (a form, an import, an " +
        "integration). A source id is required to create a contact or to import contacts.",
      inputSchema: { limit, offset },
    },
    async (a) => collection(await flexmail.get("/sources", { limit: a.limit, offset: a.offset })),
  );

  read(
    "flexmail_list_custom_fields",
    {
      title: "List custom fields",
      description:
        "The account's custom contact fields: id, type (free_text, numeric, date or multiple_choice), placeholder and name; multiple " +
        "choice fields also list their options and whether several values are allowed. The placeholder is the key used in a contact's " +
        "custom_fields, so read this before interpreting or writing custom field values.",
      inputSchema: {
        type: z.enum(["free_text", "numeric", "date", "multiple_choice"]).optional().describe("Only fields of this type"),
        language: language.optional().describe("Language for field and option names. Default: the account's default contact language."),
      },
    },
    async (a) => collection(await flexmail.get("/custom-fields", { type: a.type, language: a.language })),
  );

  read(
    "flexmail_list_opt_in_forms",
    {
      title: "List opt-in forms",
      description:
        "The account's active opt-in forms: id, name, language and created_at. An opt-in form id is needed to submit a double opt-in.",
      inputSchema: {},
    },
    async () => collection(await flexmail.get("/opt-in-forms")),
  );

  read(
    "flexmail_get_opt_in_form",
    {
      title: "Get one opt-in form",
      description:
        "One opt-in form in detail: name, language, the fields it asks for (with required and rank), the confirmation email settings " +
        "(subject, from_name, from_email, reply_to_email) and the interest ids (max 5) a confirmed contact is subscribed to.",
      inputSchema: { id: numericId.describe("Opt-in form id (a number, see flexmail_list_opt_in_forms)") },
    },
    async (a) => stripLinks(await flexmail.get(path`/opt-in-forms/${a.id}`)),
  );

  read(
    "flexmail_list_preferences",
    {
      title: "List preferences (deprecated model)",
      description:
        "The account's preferences (id, title, label, description) with the total count. Flexmail has deprecated preferences in favour " +
        "of interests; use this only for an older account that does not use interests yet.",
      inputSchema: { limit, offset },
    },
    async (a) => collection(await flexmail.get("/preferences", { limit: a.limit, offset: a.offset })),
  );

  read(
    "flexmail_list_webhooks",
    {
      title: "List webhooks",
      description:
        "The webhooks configured on the account: id, event_name, target_url and enabled (Flexmail disables a webhook after 10 " +
        "delivery attempts without acknowledgement, or at once when the receiver answers 3xx; a disabled webhook cannot be " +
        "re-enabled). The verification token is left out of the answer. Use it to see which systems are notified about contact changes.",
      inputSchema: {},
    },
    async () => {
      const items = halItems(await flexmail.get("/webhooks")).map(({ verification_token: _secret, ...rest }: any) => rest);
      return collection(null, items);
    },
  );

  read(
    "flexmail_list_webhook_events",
    {
      title: "List webhook events",
      description:
        "The event names a webhook can subscribe to on this account (for example contact.created, contact.updated). The list depends " +
        "on the account's plan.",
      inputSchema: {},
    },
    async () => {
      const data = await flexmail.get("/webhook-events");
      return { events: Array.isArray(data?.events) ? data.events : [] };
    },
  );

  read(
    "flexmail_get_contact_import",
    {
      title: "Get contact import status",
      description:
        "Status of one bulk contact import (idle, queued, processing, completed, rejected or failed) and, once completed, the report: " +
        "total_added, total_updated, total_ignored (ignored records have a blacklisted email address) and how the open tracking " +
        "consent of contacts changed (new_not_set, set_to_yes, set_to_no, kept_no).",
      inputSchema: { id: uuid.describe("Import id (a UUID, returned by flexmail_import_contacts)") },
    },
    async (a) => stripLinks(await flexmail.get(path`/contacts/imports/${a.id}`)),
  );

  // ===================== WRITE TOOLS (FLEXMAIL_ALLOW_WRITE=1) =====================

  write(
    "flexmail_create_contact",
    {
      title: "Create a contact",
      description:
        "Writes: creates one contact in Flexmail without a confirmation email, so only use it for a person who already gave consent. " +
        "Returns the new contact id. Flexmail answers 409 when the email already exists and 400 when the address is blacklisted " +
        "(then use flexmail_submit_opt_in).",
      inputSchema: {
        email: email.describe("Email address of the contact (max 200 characters). It cannot be changed afterwards."),
        language,
        source_id: numericId.describe("Source id that records where the contact came from (see flexmail_list_sources)"),
        first_name: z.string().max(50).optional(),
        name: z.string().max(50).optional().describe("Last name"),
        custom_fields: customFields.optional(),
        open_tracking_consent: openTrackingConsent.optional(),
      },
      annotations: WRITE_ADDITIVE,
    },
    async (a) => {
      const body: Record<string, unknown> = { email: a.email, language: a.language, source: a.source_id };
      if (a.first_name !== undefined) body.first_name = a.first_name;
      if (a.name !== undefined) body.name = a.name;
      if (a.custom_fields !== undefined) body.custom_fields = a.custom_fields;
      if (a.open_tracking_consent !== undefined) body.open_tracking_consent = a.open_tracking_consent;
      const res = await flexmail.request("POST", "/contacts", { body });
      return { created: true, id: createdId(res), location: res.location };
    },
  );

  write(
    "flexmail_update_contact",
    {
      title: "Update a contact",
      description:
        "Writes: changes the given fields of one contact (first name, name, language, custom field values) and leaves the rest as it is. " +
        "The email address cannot be changed through the API. Returns updated: true.",
      inputSchema: {
        id: contactId,
        first_name: z.string().max(50).optional(),
        name: z.string().max(50).optional().describe("Last name"),
        language: language.optional(),
        custom_fields: customFields.optional(),
      },
      annotations: WRITE_UPDATE,
    },
    async (a) => {
      const body: Record<string, unknown> = {};
      for (const k of ["first_name", "name", "language", "custom_fields"]) if (a[k] !== undefined) body[k] = a[k];
      if (Object.keys(body).length === 0) throw new Error("Give at least one field to change.");
      await flexmail.request("PATCH", path`/contacts/${a.id}`, { body });
      return { updated: true, id: a.id, changed: Object.keys(body) };
    },
  );

  write(
    "flexmail_unsubscribe_contact",
    {
      title: "Unsubscribe a contact",
      description:
        "Writes: unsubscribes one contact from all communication. This cannot be undone through the API: an unsubscribed contact can " +
        "only come back by confirming a new double opt-in. Returns unsubscribed: true.",
      inputSchema: { id: contactId },
      annotations: WRITE_DESTRUCTIVE,
    },
    async (a) => {
      await flexmail.request("POST", path`/contacts/${a.id}/unsubscribe`);
      return { unsubscribed: true, id: a.id };
    },
  );

  write(
    "flexmail_add_contact_interest",
    {
      title: "Subscribe a contact to an interest",
      description:
        "Writes: subscribes one contact to one interest. Flexmail refuses with 403 when the contact unsubscribed from this interest " +
        "themselves. Returns subscribed: true.",
      inputSchema: { contact_id: contactId, interest_id: interestId },
      annotations: WRITE_ADDITIVE,
    },
    async (a) => {
      const res = await flexmail.request("POST", path`/contacts/${a.contact_id}/interest-subscriptions`, {
        body: { interest_id: a.interest_id },
      });
      return { subscribed: true, contact_id: a.contact_id, interest_id: a.interest_id, location: res.location };
    },
  );

  write(
    "flexmail_remove_contact_interest",
    {
      title: "Remove a contact from an interest",
      description: "Writes: removes one contact from one interest. The contact itself stays. Returns removed: true.",
      inputSchema: { contact_id: contactId, interest_id: interestId },
      annotations: WRITE_DESTRUCTIVE,
    },
    async (a) => {
      await flexmail.request("DELETE", path`/contacts/${a.contact_id}/interest-subscriptions/${a.interest_id}`);
      return { removed: true, contact_id: a.contact_id, interest_id: a.interest_id };
    },
  );

  write(
    "flexmail_submit_opt_in",
    {
      title: "Submit a double opt-in",
      description:
        "Writes: starts the double opt-in process, which makes Flexmail send a confirmation email to the given address (a third " +
        "party). The contact is created only when the person confirms within 24 hours, and is then subscribed to the form's interests. " +
        "This is the only way to resubscribe a former contact or a blacklisted address. Flexmail answers 409 when the email is already " +
        "a contact or has a pending opt-in. Returns submitted: true.",
      inputSchema: {
        email: email.describe("Email address that receives the confirmation email"),
        opt_in_form_id: numericId.describe("Opt-in form whose email settings and interests are used (see flexmail_list_opt_in_forms)"),
        first_name: z.string().max(50).optional().describe("First name. URLs are not allowed."),
        name: z.string().max(50).optional().describe("Last name. URLs are not allowed."),
        language: language.optional().describe("Language of the contact. Default: the language of the opt-in form."),
        custom_fields: customFields.optional(),
        open_tracking_consent: openTrackingConsent
          .optional()
          .describe("The person's answer to an open tracking question on your form (yes or no). Recorded only when the opt-in is confirmed."),
      },
      annotations: WRITE_ADDITIVE,
    },
    async (a) => {
      const body: Record<string, unknown> = { email: a.email, opt_in_form_id: a.opt_in_form_id };
      for (const k of ["first_name", "name", "language", "custom_fields", "open_tracking_consent"]) if (a[k] !== undefined) body[k] = a[k];
      await flexmail.request("POST", "/opt-ins", { body });
      return { submitted: true, email: a.email, opt_in_form_id: a.opt_in_form_id, note: "The contact exists only after the person confirms within 24 hours." };
    },
  );

  write(
    "flexmail_import_contacts",
    {
      title: "Bulk import contacts",
      description:
        "Writes: creates or updates up to 1000 contacts in one bulk import (create import, add records, start it) without confirmation " +
        "emails, so only use it for people who already gave consent. Returns the import id and its first status; the import runs in the " +
        "background, so check it with flexmail_get_contact_import. Flexmail runs one import at a time and answers 409 when another one " +
        "is running. Records with a blacklisted email are ignored.",
      inputSchema: {
        records: z
          .array(
            z.object({
              email: email,
              language,
              source_ids: z.array(numericId).min(1).describe("Source ids to couple to the contact (at least one)"),
              first_name: z.string().max(50).optional(),
              name: z.string().max(50).optional().describe("Last name"),
              custom_fields: customFields.optional(),
              interest_ids: z.array(uuid).optional().describe("Interest ids to subscribe the contact to (accounts that use interests)"),
              open_tracking_consent: openTrackingConsent
                .optional()
                .describe("yes or no. An import never turns an existing no into yes; when records for one contact disagree, no wins."),
            }),
          )
          .min(1)
          .max(1000)
          .describe("The contacts to create or update, matched on email address"),
      },
      annotations: WRITE_ADDITIVE,
    },
    async (a) => {
      const records = (a.records as any[]).map((r) => {
        const rec: Record<string, unknown> = { email: r.email, language: r.language, sources: r.source_ids };
        if (r.first_name !== undefined) rec.first_name = r.first_name;
        if (r.name !== undefined) rec.name = r.name;
        if (r.custom_fields !== undefined) rec.custom_fields = r.custom_fields;
        if (r.interest_ids !== undefined) rec.interests = r.interest_ids;
        if (r.open_tracking_consent !== undefined) rec.open_tracking_consent = r.open_tracking_consent;
        return rec;
      });
      const created = await flexmail.request("POST", "/contacts/imports", { body: {} });
      const importId = createdId(created);
      if (typeof importId !== "string" || !importId) {
        throw new Error("Flexmail created the import but returned no id, so no records were added and nothing was started.");
      }
      try {
        await flexmail.request("POST", path`/contacts/imports/${importId}/records`, { body: records });
        const started = await flexmail.request("POST", path`/contacts/imports/${importId}/start`);
        return { import_id: importId, status: started.data?.status ?? null, records: records.length, location: started.location };
      } catch (e) {
        const message = e instanceof Error ? e.message : String(e);
        throw new Error(`Import ${importId} was created but not started. ${message}`);
      }
    },
  );

  write(
    "flexmail_create_interest",
    {
      title: "Create an interest",
      description: "Writes: creates a new interest on the account. Returns the new interest id (a UUID).",
      inputSchema: {
        name: interestName,
        visibility: interestVisibility.describe("public: contacts can see and choose it. private: internal only."),
        label: interestLabel.optional(),
        description: interestDescription.optional(),
      },
      annotations: WRITE_ADDITIVE,
    },
    async (a) => {
      const body: Record<string, unknown> = { name: a.name, visibility: a.visibility };
      if (a.label !== undefined) body.label = a.label;
      if (a.description !== undefined) body.description = a.description;
      const res = await flexmail.request("POST", "/interests", { body });
      return { created: true, id: createdId(res), location: res.location };
    },
  );

  write(
    "flexmail_update_interest",
    {
      title: "Update an interest",
      description:
        "Writes: changes the given fields of one interest (name, visibility, label, description) and leaves the rest as it is. " +
        "Returns updated: true.",
      inputSchema: {
        id: interestId,
        name: interestName.optional(),
        visibility: interestVisibility.optional(),
        label: interestLabel.optional(),
        description: interestDescription.optional(),
      },
      annotations: WRITE_UPDATE,
    },
    async (a) => {
      const body: Record<string, unknown> = {};
      for (const k of ["name", "visibility", "label", "description"]) if (a[k] !== undefined) body[k] = a[k];
      if (Object.keys(body).length === 0) throw new Error("Give at least one field to change.");
      await flexmail.request("PATCH", path`/interests/${a.id}`, { body });
      return { updated: true, id: a.id, changed: Object.keys(body) };
    },
  );

  write(
    "flexmail_create_webhook",
    {
      title: "Create a webhook",
      description:
        "Writes: creates a webhook, after which Flexmail sends contact data to the target URL (a third party) every time the event " +
        "happens. Flexmail verifies the receiver during creation and answers 400 when that fails; at most 10 webhooks per event. " +
        "Returns the new webhook id.",
      inputSchema: {
        event_name: z.string().min(1).describe("Event to subscribe to, for example contact.created (see flexmail_list_webhook_events)"),
        target_url: z
          .string()
          .url()
          .max(255)
          .refine((u) => u.startsWith("https://"), "Must be an https URL")
          .describe("Publicly reachable https URL (port 443) that receives the callbacks"),
        verification_token: z
          .string()
          .regex(/^[a-zA-Z0-9]{12,40}$/, "12 to 40 letters and digits")
          .optional()
          .describe("Token the receiver uses to prove its identity. Flexmail generates one when omitted."),
      },
      annotations: WRITE_ADDITIVE,
    },
    async (a) => {
      const body: Record<string, unknown> = { event_name: a.event_name, target_url: a.target_url };
      if (a.verification_token !== undefined) body.verification_token = a.verification_token;
      const res = await flexmail.request("POST", "/webhooks", { body });
      return { created: true, id: createdId(res), location: res.location };
    },
  );

  write(
    "flexmail_delete_webhook",
    {
      title: "Delete a webhook",
      description: "Writes: deletes one webhook, so its target URL no longer receives events. Returns deleted: true.",
      inputSchema: { id: uuid.describe("Webhook id (a UUID, see flexmail_list_webhooks)") },
      annotations: WRITE_DESTRUCTIVE,
    },
    async (a) => {
      await flexmail.request("DELETE", path`/webhooks/${a.id}`);
      return { deleted: true, id: a.id };
    },
  );

  return names;
}

export const READ_TOOL_NAMES = [
  "flexmail_get_account",
  "flexmail_list_contacts",
  "flexmail_get_contact",
  "flexmail_list_interests",
  "flexmail_get_interest",
  "flexmail_get_interest_translations",
  "flexmail_list_segments",
  "flexmail_list_sources",
  "flexmail_list_custom_fields",
  "flexmail_list_opt_in_forms",
  "flexmail_get_opt_in_form",
  "flexmail_list_preferences",
  "flexmail_list_webhooks",
  "flexmail_list_webhook_events",
  "flexmail_get_contact_import",
];

export const WRITE_TOOL_NAMES = [
  "flexmail_create_contact",
  "flexmail_update_contact",
  "flexmail_unsubscribe_contact",
  "flexmail_add_contact_interest",
  "flexmail_remove_contact_interest",
  "flexmail_submit_opt_in",
  "flexmail_import_contacts",
  "flexmail_create_interest",
  "flexmail_update_interest",
  "flexmail_create_webhook",
  "flexmail_delete_webhook",
];
