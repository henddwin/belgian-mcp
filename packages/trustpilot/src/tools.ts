import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { TrustpilotClient, configFromEnv, safeId } from "./client.js";

export const SERVER_INFO = { name: "belgian-mcp-trustpilot", version: "0.1.0" };

export const INSTRUCTIONS =
  "Access to Trustpilot: any company's public TrustScore and reviews, and, with an API secret, the private review data of " +
  "the business units the application belongs to (reference ids and customer e-mail addresses) and its invitation templates. " +
  "Stars are 1 to 5; TrustScore is a separate score. Find a company with trustpilot_find_business_unit (by domain) first; the " +
  "returned id is the business_unit_id every other tool takes. " +
  "Read-only unless the operator set TRUSTPILOT_ALLOW_WRITE=1; write tools then exist and their description starts with \"Writes:\". " +
  "Start with trustpilot_get_status if you are unsure the connection works.";

export const READ_TOOL_NAMES = [
  "trustpilot_get_status",
  "trustpilot_find_business_unit",
  "trustpilot_search_business_units",
  "trustpilot_get_business_unit",
  "trustpilot_get_business_unit_profile",
  "trustpilot_get_review_links",
  "trustpilot_list_reviews",
  "trustpilot_get_review",
  "trustpilot_list_private_reviews",
  "trustpilot_get_private_review",
  "trustpilot_list_invitation_templates",
] as const;
export const WRITE_TOOL_NAMES = [
  "trustpilot_reply_to_review",
  "trustpilot_create_invitation_link",
  "trustpilot_send_email_invitation",
] as const;
export const TOOL_NAMES = [...READ_TOOL_NAMES, ...WRITE_TOOL_NAMES] as const;

// One client per process for stdio and self-hosted HTTP. The hosted adapter never uses this; it builds its own.
let shared: TrustpilotClient | null = null;
export function sharedTrustpilotClient(): TrustpilotClient {
  if (!shared) shared = new TrustpilotClient(configFromEnv());
  return shared;
}

export function createServer(client: TrustpilotClient = sharedTrustpilotClient()): McpServer {
  const server = new McpServer(SERVER_INFO, { instructions: INSTRUCTIONS });
  registerTools(server, client);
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

const READ_ONLY = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true } as const;
const WRITE = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true } as const;

/** Drops Trustpilot's HATEOAS "links" arrays, which only repeat URLs, to keep results short. */
function stripLinks(value: any): any {
  if (Array.isArray(value)) return value.map(stripLinks);
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) if (k !== "links") out[k] = stripLinks(v);
    return out;
  }
  return value;
}

// Documented on https://developers.trustpilot.com/business-units-api (orderBy values of both review endpoints).
const ORDER_BY = ["createdat.asc", "createdat.desc", "stars.asc", "stars.desc"] as const;

const businessUnitArg = z
  .string()
  .optional()
  .describe("Trustpilot business unit id (from trustpilot_find_business_unit). Default: TRUSTPILOT_BUSINESS_UNIT_ID.");
const starsArg = z.number().int().min(1).max(5).optional().describe("Only reviews with this many stars (1 to 5)");
const languageArg = z
  .string()
  .regex(/^[a-z]{2}$/, "Two-letter language code, e.g. nl")
  .optional()
  .describe("Only reviews in this language, as a two-letter code: nl, fr, de or en");
const pageArg = z.number().int().min(1).optional().describe("Page number, starting at 1");
const perPageArg = z.number().int().min(1).max(100).optional().describe("Reviews per page. This server sends 20 when left out and caps it at 100; Trustpilot documents no default or maximum.");
const localeArg = z
  .string()
  .regex(/^[a-z]{2}-[A-Z]{2}$/, "Locale like nl-BE")
  .describe("Locale such as nl-BE, fr-BE or en-GB");

export function registerTools(server: McpServer, client: TrustpilotClient) {
  // ===================== READ TOOLS =====================

  server.registerTool(
    "trustpilot_get_status",
    {
      title: "Check the Trustpilot connection",
      description:
        "Checks the API key with a cheap public call (the configured business unit, or a lookup of trustpilot.com) and, when " +
        "TRUSTPILOT_API_SECRET is set, requests a client credentials token to prove the secret works. Returns which parts are " +
        "configured and whether write tools are on. Use first, or when another tool reports an authentication problem.",
      inputSchema: {},
      annotations: READ_ONLY,
    },
    async () => {
      try {
        const res = client.config.businessUnitId
          ? await client.request("GET", `/v1/business-units/${safeId(client.config.businessUnitId, "TRUSTPILOT_BUSINESS_UNIT_ID")}`, { auth: "apikey" })
          : await client.request("GET", "/v1/business-units/find", { auth: "apikey", query: { name: "trustpilot.com" } });
        let privateApis: string;
        if (client.privateConfigured) {
          await client.accessToken();
          privateApis = "token obtained";
        } else {
          privateApis = "TRUSTPILOT_API_SECRET not set: private review and invitation tools will fail";
        }
        return ok({
          connected: true,
          checkedBusinessUnit: { id: res.body?.id ?? null, displayName: res.body?.displayName ?? null },
          defaultBusinessUnitId: client.config.businessUnitId || null,
          privateApis,
          businessUserIdSet: Boolean(client.config.businessUserId),
          writesEnabled: client.config.allowWrite,
        });
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    "trustpilot_find_business_unit",
    {
      title: "Find a business unit by domain",
      description:
        "Looks up the Trustpilot business unit for a website domain (for example example.be) and returns its id, display name, " +
        "website, country, TrustScore, stars and review counts per star. Use it to answer \"what is this shop's Trustpilot score\" " +
        "and to get the business_unit_id the other tools need.",
      inputSchema: { domain: z.string().min(3).max(253).describe("Website domain, e.g. example.be or www.example.be") },
      annotations: READ_ONLY,
    },
    async (a) => {
      try {
        const res = await client.request("GET", "/v1/business-units/find", { auth: "apikey", query: { name: a.domain.trim() } });
        return ok({ businessUnit: stripLinks(res.body) });
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    "trustpilot_search_business_units",
    {
      title: "Search business units by name",
      description:
        "Searches Trustpilot business units by name, optionally in one country (BE, NL), and returns their ids, display names and " +
        "identifying domains. Use it when you know the company name but not its domain. Past the last page the list is empty.",
      inputSchema: {
        query: z.string().min(1).max(200).describe("Search term, matched against identifying and referring names"),
        country: z.string().regex(/^[A-Z]{2}$/, "Two capital letters, e.g. BE").optional().describe("Country code, e.g. BE or NL"),
        page: pageArg,
        per_page: z.number().int().min(1).max(100).optional().describe("Results per page (this server caps it at 100; Trustpilot documents no maximum)"),
      },
      annotations: READ_ONLY,
    },
    async (a) => {
      try {
        const res = await client.request("GET", "/v1/business-units/search", {
          auth: "apikey",
          query: { query: a.query, country: a.country, page: a.page, perpage: a.per_page },
        });
        const units: any[] = Array.isArray(res.body?.businessUnits) ? res.body.businessUnits : [];
        return ok({ businessUnits: stripLinks(units), returned: units.length });
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    "trustpilot_get_business_unit",
    {
      title: "Get a business unit's score",
      description:
        "Returns one business unit by id: display name, website, country, status, TrustScore, stars and the number of reviews per " +
        "star (and how many count towards the TrustScore). Use it for \"how are we doing on Trustpilot\" once you know the id.",
      inputSchema: { business_unit_id: businessUnitArg },
      annotations: READ_ONLY,
    },
    async (a) => {
      try {
        const id = client.businessUnit(a.business_unit_id);
        const res = await client.request("GET", `/v1/business-units/${id}`, { auth: "apikey" });
        return ok({ businessUnit: stripLinks(res.body) });
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    "trustpilot_get_business_unit_profile",
    {
      title: "Get a business unit's public profile",
      description:
        "Returns the public profile of a business unit: company name, e-mail, phone, address, description, social media links, " +
        "whether the profile is claimed and whether the company is a Trustpilot subscriber. Use it for \"who is behind this " +
        "Trustpilot page\" and contact details.",
      inputSchema: { business_unit_id: businessUnitArg },
      annotations: READ_ONLY,
    },
    async (a) => {
      try {
        const id = client.businessUnit(a.business_unit_id);
        const res = await client.request("GET", `/v1/business-units/${id}/profileinfo`, { auth: "apikey" });
        return ok({ profile: stripLinks(res.body) });
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    "trustpilot_get_review_links",
    {
      title: "Get profile and review-writing links",
      description:
        "Returns the public Trustpilot profile URL and the URL where a customer writes a review (evaluate link) for a business " +
        "unit, in a given locale such as nl-BE. Use it when the user wants a link to put in an e-mail, receipt or website.",
      inputSchema: { business_unit_id: businessUnitArg, locale: localeArg },
      annotations: READ_ONLY,
    },
    async (a) => {
      try {
        const id = client.businessUnit(a.business_unit_id);
        const res = await client.request("GET", `/v1/business-units/${id}/web-links`, { auth: "apikey", query: { locale: a.locale } });
        return ok(stripLinks(res.body));
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    "trustpilot_list_reviews",
    {
      title: "List public reviews",
      description:
        "Lists the public service reviews of a business unit with id, stars, title, text, language, dates, verified flag, the " +
        "company's reply and the reviewer's display name. Filter by stars, language and whether the company replied; sort by date " +
        "or stars. Use it for \"show the latest 1-star reviews we have not answered\". No customer e-mail or order id here.",
      inputSchema: {
        business_unit_id: businessUnitArg,
        stars: starsArg,
        language: languageArg,
        responded: z.boolean().optional().describe("true: only reviews with a company reply; false: only without"),
        order_by: z.enum(ORDER_BY).optional().describe("Sort order, e.g. createdat.desc for newest first"),
        page: pageArg,
        per_page: perPageArg,
      },
      annotations: READ_ONLY,
    },
    async (a) => {
      try {
        const id = client.businessUnit(a.business_unit_id);
        const res = await client.request("GET", `/v1/business-units/${id}/reviews`, {
          auth: "apikey",
          query: {
            stars: a.stars,
            language: a.language,
            responded: a.responded,
            orderBy: a.order_by,
            page: a.page,
            perPage: a.per_page ?? 20,
          },
        });
        const reviews: any[] = Array.isArray(res.body?.reviews) ? res.body.reviews : [];
        return ok({ reviews: stripLinks(reviews), returned: reviews.length, page: a.page ?? 1 });
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    "trustpilot_get_review",
    {
      title: "Get one public review",
      description:
        "Returns one public service review by its review id: stars, title, text, language, dates, likes, verified flag, the " +
        "company's reply, the reviewer's display name and the business unit it is about. Use it to read a review in full.",
      inputSchema: { review_id: z.string().min(1).describe("Trustpilot review id") },
      annotations: READ_ONLY,
    },
    async (a) => {
      try {
        const res = await client.request("GET", `/v1/reviews/${safeId(a.review_id, "review_id")}`, { auth: "apikey" });
        return ok({ review: stripLinks(res.body) });
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    "trustpilot_list_private_reviews",
    {
      title: "List reviews with private data",
      description:
        "Lists a business unit's reviews with the private fields the public list leaves out: status (active or reported), the " +
        "reference id (often an order number), the customer's e-mail (referralEmail), source, tags and report data. Filter by " +
        "stars, language, reply, reported, reference id and a date window. Needs TRUSTPILOT_API_SECRET. Use it to match reviews to orders.",
      inputSchema: {
        business_unit_id: businessUnitArg,
        stars: starsArg,
        language: languageArg,
        responded: z.boolean().optional().describe("true: only reviews with a company reply; false: only without"),
        reported: z.boolean().optional().describe("true: only reported reviews"),
        reference_id: z.string().max(200).optional().describe("Only the review with this reference id (for example an order number)"),
        start_date_time: z.string().max(40).optional().describe("Only reviews from this moment, ISO 8601, e.g. 2026-12-01T00:00:00"),
        end_date_time: z.string().max(40).optional().describe("Only reviews up to this moment, ISO 8601"),
        order_by: z.enum(ORDER_BY).optional().describe("Sort order, e.g. createdat.desc for newest first"),
        page: pageArg,
        per_page: perPageArg,
      },
      annotations: READ_ONLY,
    },
    async (a) => {
      try {
        const id = client.businessUnit(a.business_unit_id);
        const res = await client.request("GET", `/v1/private/business-units/${id}/reviews`, {
          auth: "oauth",
          query: {
            stars: a.stars,
            language: a.language,
            responded: a.responded,
            reported: a.reported,
            referenceId: a.reference_id,
            startDateTime: a.start_date_time,
            endDateTime: a.end_date_time,
            orderBy: a.order_by,
            page: a.page,
            perPage: a.per_page ?? 20,
          },
        });
        const reviews: any[] = Array.isArray(res.body?.reviews) ? res.body.reviews : [];
        return ok({ reviews: stripLinks(reviews), returned: reviews.length, page: a.page ?? 1 });
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    "trustpilot_get_private_review",
    {
      title: "Get one review with private data",
      description:
        "Returns one review by id with its private fields: status (active or reported), report data, reference id, the customer's " +
        "e-mail (referralEmail), source, tags and Find Reviewer requests. Needs TRUSTPILOT_API_SECRET. Use it before replying to a " +
        "review, to know which order it is about.",
      inputSchema: { review_id: z.string().min(1).describe("Trustpilot review id") },
      annotations: READ_ONLY,
    },
    async (a) => {
      try {
        const res = await client.request("GET", `/v1/private/reviews/${safeId(a.review_id, "review_id")}`, { auth: "oauth" });
        return ok({ review: stripLinks(res.body) });
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    "trustpilot_list_invitation_templates",
    {
      title: "List invitation templates",
      description:
        "Lists the business unit's review invitation e-mail templates, default and custom, with id, name, locale, language and type " +
        "(service or product review). Needs TRUSTPILOT_API_SECRET. Use it to pick the template_id for trustpilot_send_email_invitation.",
      inputSchema: { business_unit_id: businessUnitArg },
      annotations: READ_ONLY,
    },
    async (a) => {
      try {
        const id = client.businessUnit(a.business_unit_id);
        const res = await client.request("GET", `/v1/private/business-units/${id}/templates`, { auth: "oauth", host: "invitations" });
        const templates: any[] = Array.isArray(res.body?.templates) ? res.body.templates : [];
        return ok({ templates, returned: templates.length });
      } catch (e) {
        return fail(e);
      }
    },
  );

  // ===================== WRITE TOOLS =====================
  // Registered only with TRUSTPILOT_ALLOW_WRITE=1. Every description starts with "Writes:".

  if (client.config.allowWrite) {
    server.registerTool(
      "trustpilot_reply_to_review",
      {
        title: "Reply to a review",
        description:
          "Writes: publishes the company's public reply under a Trustpilot review, visible to everyone on the profile. The author is " +
          "TRUSTPILOT_BUSINESS_USER_ID unless author_business_user_id is given. Only call this after the user approved the exact text.",
        inputSchema: {
          review_id: z.string().min(1).describe("Trustpilot review id"),
          message: z.string().min(1).max(5000).describe("The reply text, exactly as approved by the user"),
          author_business_user_id: z.string().optional().describe("Business user id of the author. Default: TRUSTPILOT_BUSINESS_USER_ID."),
        },
        annotations: WRITE,
      },
      async (a) => {
        try {
          const author = (a.author_business_user_id ?? "").trim() || client.config.businessUserId;
          if (!author) {
            throw new Error("A reply needs an author: pass author_business_user_id or set TRUSTPILOT_BUSINESS_USER_ID.");
          }
          const res = await client.request("POST", `/v1/private/reviews/${safeId(a.review_id, "review_id")}/reply`, {
            auth: "oauth",
            json: { authorBusinessUserId: safeId(author, "author_business_user_id"), message: a.message },
          });
          return ok({ replied: true, status: res.status, response: res.body });
        } catch (e) {
          return fail(e);
        }
      },
    );

    server.registerTool(
      "trustpilot_create_invitation_link",
      {
        title: "Create a review invitation link",
        description:
          "Writes: creates a unique Trustpilot review invitation link for one customer (name, e-mail, reference id) and returns its id " +
          "and URL. Nothing is mailed; the link counts against the invitation allowance. Only call this after the user confirmed the customer.",
        inputSchema: {
          business_unit_id: businessUnitArg,
          email: z.string().email().describe("The customer's e-mail address"),
          name: z.string().min(1).max(200).describe("The customer's name"),
          reference_id: z.string().min(1).max(200).describe("Your reference, for example the order number"),
          locale: localeArg,
          location_id: z.string().max(200).optional().describe("Location id, for businesses with several locations"),
          tags: z.array(z.string().max(100)).max(20).optional().describe("Tags to put on the review"),
          redirect_uri: z.string().url().optional().describe("Where to send the customer after the review"),
        },
        annotations: WRITE,
      },
      async (a) => {
        try {
          const id = client.businessUnit(a.business_unit_id);
          const res = await client.request("POST", `/v1/private/business-units/${id}/invitation-links`, {
            auth: "oauth",
            host: "invitations",
            json: {
              locationId: a.location_id,
              referenceId: a.reference_id,
              email: a.email,
              name: a.name,
              locale: a.locale,
              tags: a.tags,
              redirectUri: a.redirect_uri,
            },
          });
          return ok({ invitationLink: res.body });
        } catch (e) {
          return fail(e);
        }
      },
    );

    server.registerTool(
      "trustpilot_send_email_invitation",
      {
        title: "Send a review invitation e-mail",
        description:
          "Writes: asks Trustpilot to e-mail one customer an invitation to review the company (service review only), now or at a " +
          "preferred send time. The mail goes to a real person and counts against the invitation allowance. Needs " +
          "TRUSTPILOT_BUSINESS_USER_ID (an Admin or Manager). Only call this after the user confirmed the customer and the timing.",
        inputSchema: {
          business_unit_id: businessUnitArg,
          consumer_email: z.string().email().describe("The customer's e-mail address"),
          consumer_name: z.string().min(1).max(200).describe("The customer's name"),
          reference_number: z.string().min(1).max(200).describe("Your reference, for example the order number"),
          locale: localeArg,
          sender_name: z.string().max(200).optional().describe("Sender name shown in the e-mail"),
          sender_email: z.string().email().optional().describe("Sender e-mail address"),
          reply_to: z.string().email().optional().describe("Reply-to address"),
          location_id: z.string().max(200).optional().describe("Location id, for businesses with several locations"),
          template_id: z.string().optional().describe("Template id from trustpilot_list_invitation_templates"),
          preferred_send_time: z.string().max(40).optional().describe("When to send, UTC ISO 8601, e.g. 2026-12-28T09:00:00.000Z"),
          redirect_uri: z.string().url().optional().describe("Where to send the customer after the review"),
          tags: z.array(z.string().max(100)).max(20).optional().describe("Tags to put on the review"),
        },
        annotations: WRITE,
      },
      async (a) => {
        try {
          const id = client.businessUnit(a.business_unit_id);
          const res = await client.request("POST", `/v1/private/business-units/${id}/email-invitations`, {
            auth: "oauth",
            host: "invitations",
            businessUser: true,
            json: {
              replyTo: a.reply_to,
              locale: a.locale,
              senderName: a.sender_name,
              senderEmail: a.sender_email,
              locationId: a.location_id,
              referenceNumber: a.reference_number,
              consumerName: a.consumer_name,
              consumerEmail: a.consumer_email,
              type: "email",
              serviceReviewInvitation: {
                templateId: a.template_id ? safeId(a.template_id, "template_id") : undefined,
                preferredSendTime: a.preferred_send_time,
                redirectUri: a.redirect_uri,
                tags: a.tags,
              },
            },
          });
          return ok({ invited: true, status: res.status, response: res.body });
        } catch (e) {
          return fail(e);
        }
      },
    );
  }
}
