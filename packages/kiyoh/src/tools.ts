import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { KiyohClient, configFromEnv } from "./client.js";

export const SERVER_INFO = { name: "belgian-mcp-kiyoh", version: "0.1.0" };

export const INSTRUCTIONS =
  "Access to a shop's reviews on Kiyoh (or its sister platform Klantenvertellen): average score, number of reviews, " +
  "recommendation percentage, per-question averages, the reviews themselves with the shop's replies, recently removed " +
  "reviews, and the same for a location group. Scores are on Kiyoh's 1 to 10 scale. " +
  "Read-only unless the operator set KIYOH_ALLOW_WRITE=1; the invite tool then exists and its description starts with \"Writes:\". " +
  "Start with kiyoh_get_location_statistics to test the connection.";

export const READ_TOOL_NAMES = [
  "kiyoh_get_location_statistics",
  "kiyoh_list_reviews",
  "kiyoh_list_updated_locations",
  "kiyoh_list_removed_reviews",
  "kiyoh_get_group_statistics",
  "kiyoh_list_group_reviews",
] as const;
export const WRITE_TOOL_NAMES = ["kiyoh_send_review_invite"] as const;
export const TOOL_NAMES = [...READ_TOOL_NAMES, ...WRITE_TOOL_NAMES] as const;

// One client per process for stdio and self-hosted HTTP. The hosted adapter never uses this; it builds its own.
let shared: KiyohClient | null = null;
export function sharedKiyohClient(): KiyohClient {
  if (!shared) shared = new KiyohClient(configFromEnv());
  return shared;
}

export function createServer(client: KiyohClient = sharedKiyohClient()): McpServer {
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

/** The two documented date formats: yyyy-MM-dd and yyyy-MM-dd'T'HH:mm:ss.SSSZ. */
const kiyohDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}:\d{2}\.\d{3}Z)?$/, "Use YYYY-MM-DD or YYYY-MM-DDTHH:mm:ss.SSSZ")
  .describe("Date as YYYY-MM-DD, or a UTC timestamp as YYYY-MM-DDTHH:mm:ss.SSSZ");

const locationId = z.string().min(1).optional().describe("Kiyoh location (account) id. Default: KIYOH_LOCATION_ID.");
// Documented values only: orderBy is CREATE_DATE or RATING (not UPDATE_DATE); sortOrder is ASC or DESC.
const ORDER_BY = ["CREATE_DATE", "RATING"] as const;
const SORT_ORDER = ["ASC", "DESC"] as const;
const locale = z
  .string()
  .regex(/^[a-z]{2}$/, "ISO 639-1 code such as nl, fr or en")
  .optional()
  .describe("Language for the question texts, ISO 639-1 (nl, fr, en, de)");
const pageNumber = z.number().int().min(0).optional().describe("Page number, starting at 0 (documented default 0)");
const limit = z.number().int().min(1).max(250).optional().describe("Reviews per page, max 250 (documented maximum). Default 50.");
const showQuestionId = z.boolean().optional().describe("true adds the question ids to the answers and averages");

/** The location's statistics without the (possibly long) reviews array. */
function withoutReviews(body: any) {
  if (!body || typeof body !== "object") return body;
  const { reviews: _drop, ...rest } = body;
  return rest;
}

export function registerTools(server: McpServer, client: KiyohClient) {
  // ===================== READ TOOLS =====================

  server.registerTool(
    "kiyoh_get_location_statistics",
    {
      title: "Get a location's review statistics",
      description:
        "Returns one Kiyoh location's average score (1 to 10), number of reviews, recommendation percentage, the same over the last 12 months, " +
        "the public review page URL, the URL where customers write a review, and the average per question (overall, recommend, custom questions). " +
        "Use first to test the connection, and to answer \"what is our Kiyoh score\".",
      inputSchema: { location_id: locationId, show_question_id: showQuestionId },
      annotations: READ_ONLY,
    },
    async (a) => {
      try {
        const id = client.location(a.location_id);
        const res = await client.request("GET", "/v1/publication/review/external/location/statistics", {
          query: { locationId: id, showQuestionId: a.show_question_id },
        });
        return ok({ platform: client.config.platform, writesEnabled: client.config.allowWrite, statistics: res.body });
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    "kiyoh_list_reviews",
    {
      title: "List a location's reviews",
      description:
        "Returns a location's statistics plus one page of its reviews: review id, author name, city, total score, the answers per question " +
        "(one-liner, opinion, recommend), the shop's reply, language, reference code and the created and updated dates. " +
        "Sort by CREATE_DATE or RATING, filter by date, one review id or the reference code sent with the invite. Use it to read what customers wrote.",
      inputSchema: {
        location_id: locationId,
        locale,
        review_id: z.string().min(1).optional().describe("Only this review"),
        reference_code: z.string().min(1).optional().describe("Only the review with this reference code (ref_code from the invite)"),
        order_by: z.enum(ORDER_BY).optional().describe("CREATE_DATE (default) or RATING"),
        sort_order: z.enum(SORT_ORDER).optional().describe("ASC or DESC"),
        date_since: kiyohDate.optional().describe("Only reviews created after this moment"),
        updated_since: kiyohDate.optional().describe("Only reviews updated after this moment"),
        page: pageNumber,
        limit,
        include_non_public: z.boolean().optional().describe("true also returns reviews that are not public (ignored for limited tokens)"),
        show_question_id: showQuestionId,
      },
      annotations: READ_ONLY,
    },
    async (a) => {
      try {
        const id = client.location(a.location_id);
        const res = await client.request("GET", "/v1/publication/review/external", {
          query: {
            locationId: id,
            locale: a.locale,
            reviewId: a.review_id,
            referenceCode: a.reference_code,
            orderBy: a.order_by,
            sortOrder: a.sort_order,
            dateSince: a.date_since,
            updatedSince: a.updated_since,
            pageNumber: a.page,
            limit: a.limit ?? 50,
            includeNonPublicReviews: a.include_non_public,
            showQuestionId: a.show_question_id,
          },
        });
        const reviews: any[] = Array.isArray(res.body?.reviews) ? res.body.reviews : [];
        const pageSize = a.limit ?? 50;
        return ok({
          location: withoutReviews(res.body),
          reviews,
          returned: reviews.length,
          page: a.page ?? 0,
          next_page: reviews.length === pageSize ? (a.page ?? 0) + 1 : null,
        });
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    "kiyoh_list_updated_locations",
    {
      title: "List locations with new or updated reviews",
      description:
        "Lists the locations the token can see that received new reviews (date_since) or updated reviews (updated_since) after a moment, with " +
        "location id, name, address, average score, number of reviews, stars per level, recommendation percentage and last-12-month figures. " +
        "Use it to find location ids, or to see what changed since the last check. One of date_since or updated_since is required.",
      inputSchema: {
        date_since: kiyohDate.optional().describe("Locations with reviews created after this moment"),
        updated_since: kiyohDate.optional().describe("Locations with reviews updated after this moment"),
        start: z.number().int().min(0).optional().describe("Offset, starting at 0. Default 0."),
        limit: z.number().int().min(1).max(250).optional().describe("Rows to return. Default 50."),
      },
      annotations: READ_ONLY,
    },
    async (a) => {
      try {
        if (!a.date_since && !a.updated_since) {
          throw new Error("Pass date_since or updated_since: Kiyoh refuses this call without one (400 INVALID_DATE).");
        }
        const res = await client.request("GET", "/v1/publication/review/locations/latest", {
          query: { dateSince: a.date_since, updatedSince: a.updated_since, start: a.start ?? 0, limit: a.limit ?? 50 },
        });
        const locations: any[] = Array.isArray(res.body) ? res.body : [];
        return ok({ locations, returned: locations.length });
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    "kiyoh_list_removed_reviews",
    {
      title: "List recently removed reviews",
      description:
        "Lists reviews removed from Kiyoh after a moment, each with tenant id, location id, review id and the removal date. " +
        "Use it to keep a copy of the reviews in sync, or to answer \"which reviews disappeared since last week\".",
      inputSchema: { updated_since: kiyohDate.describe("Reviews removed after this moment (required)") },
      annotations: READ_ONLY,
    },
    async (a) => {
      try {
        const res = await client.request("GET", "/v1/publication/review/removed/latest", { query: { updatedSince: a.updated_since } });
        const removed: any[] = Array.isArray(res.body) ? res.body : [];
        return ok({ removed, returned: removed.length });
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    "kiyoh_get_group_statistics",
    {
      title: "Get location group statistics",
      description:
        "Returns statistics for a location group (several shops or branches under one brand): average score, number of reviews, recommendation " +
        "percentage, number of locations, last-12-month figures, review page URL and per-question averages. Without a group id it returns every " +
        "group linked to the token. Fails with 401 when the token has no group.",
      inputSchema: {
        location_group_id: z.string().min(1).optional().describe("One group id. Leave out for all groups of the token."),
        show_question_id: showQuestionId,
      },
      annotations: READ_ONLY,
    },
    async (a) => {
      try {
        const res = await client.request("GET", "/v1/publication/review/external/group/statistics", {
          query: { locationGroupId: a.location_group_id, showQuestionId: a.show_question_id },
        });
        const groups: any[] = Array.isArray(res.body) ? res.body : [];
        return ok({ groups, returned: groups.length });
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    "kiyoh_list_group_reviews",
    {
      title: "List a location group's reviews",
      description:
        "Returns a location group's statistics plus one page of the reviews across its locations, in the same review shape as kiyoh_list_reviews. " +
        "Use it for a brand with several branches when the question is about all of them together. Sort by CREATE_DATE or RATING.",
      inputSchema: {
        group_id: z.string().min(1).describe("Location group id"),
        locale,
        review_id: z.string().min(1).optional().describe("Only this review"),
        order_by: z.enum(ORDER_BY).optional().describe("CREATE_DATE (default) or RATING"),
        sort_order: z.enum(SORT_ORDER).optional().describe("ASC or DESC"),
        date_since: kiyohDate.optional().describe("Only reviews created after this moment"),
        updated_since: kiyohDate.optional().describe("Only reviews updated after this moment"),
        page: pageNumber,
        limit,
        show_question_id: showQuestionId,
      },
      annotations: READ_ONLY,
    },
    async (a) => {
      try {
        const res = await client.request("GET", "/v1/publication/review/external/group", {
          query: {
            groupId: a.group_id,
            locale: a.locale,
            reviewId: a.review_id,
            orderBy: a.order_by,
            sortOrder: a.sort_order,
            dateSince: a.date_since,
            updatedSince: a.updated_since,
            pageNumber: a.page,
            limit: a.limit ?? 50,
            showQuestionId: a.show_question_id,
          },
        });
        const reviews: any[] = Array.isArray(res.body?.reviews) ? res.body.reviews : [];
        const pageSize = a.limit ?? 50;
        return ok({
          group: withoutReviews(res.body),
          reviews,
          returned: reviews.length,
          page: a.page ?? 0,
          next_page: reviews.length === pageSize ? (a.page ?? 0) + 1 : null,
        });
      } catch (e) {
        return fail(e);
      }
    },
  );

  // ===================== WRITE TOOLS =====================
  // Registered only with KIYOH_ALLOW_WRITE=1.

  if (client.config.allowWrite) {
    server.registerTool(
      "kiyoh_send_review_invite",
      {
        title: "Schedule a review invite e-mail",
        description:
          "Writes: schedules a Kiyoh review invite e-mail to one customer, sent after delay_days (0 = immediately). The customer receives a real " +
          "e-mail from Kiyoh in the chosen language, and it counts against the shop's invite allowance. Kiyoh refuses a second invite to the same " +
          "address within 30 days (INVITATION_ALREADY_PLACED). Only call this after the user confirmed the address, the timing and the language.",
        inputSchema: {
          location_id: locationId,
          email: z.string().email().describe("E-mail address that receives the invite"),
          delay_days: z.number().int().min(0).max(365).describe("Days before the e-mail is sent; 0 sends it immediately"),
          language: z.string().regex(/^[a-z]{2}$/, "Lower-case two-letter code, e.g. nl").describe("Language of the invite e-mail, e.g. nl (case sensitive)"),
          first_name: z.string().min(1).max(100).optional().describe("Customer first name, to personalise the invite"),
          last_name: z.string().min(1).max(100).optional().describe("Customer last name"),
          ref_code: z.string().min(1).max(100).optional().describe("Your own reference, e.g. the order number. Shows in invite history and on the review."),
        },
        annotations: WRITE,
      },
      async (a) => {
        try {
          const id = client.location(a.location_id);
          const res = await client.request("POST", "/v1/invite/external", {
            json: {
              location_id: id,
              invite_email: a.email,
              delay: a.delay_days,
              first_name: a.first_name,
              last_name: a.last_name,
              ref_code: a.ref_code,
              language: a.language,
            },
          });
          return ok({ scheduled: true, status: res.status, location_id: id, delay_days: a.delay_days, response: res.body });
        } catch (e) {
          return fail(e);
        }
      },
    );
  }
}
