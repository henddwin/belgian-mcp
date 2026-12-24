import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { RecruiteeClient, RecruiteeError, configFromEnv } from "./client.js";

export const SERVER_INFO = { name: "belgian-mcp-recruitee", version: "0.1.0" };

export const INSTRUCTIONS =
  "Access to one company's Tellent Recruitee applicant tracking account: job offers and talent pools, candidates with " +
  "their jobs and pipeline stages, departments and locations. The token acts as the user who made it, so results show " +
  "only what that user may see. Candidate data is personal data under the GDPR: show only what the question needs. " +
  "Read-only unless the operator set RECRUITEE_ALLOW_WRITE=1; the write tool then exists and its description starts with \"Writes:\". " +
  "Start with recruitee_check_connection if you are unsure the connection works.";

export const READ_TOOL_NAMES = [
  "recruitee_check_connection",
  "recruitee_list_offers",
  "recruitee_get_offer",
  "recruitee_search_candidates",
  "recruitee_list_departments",
  "recruitee_list_locations",
] as const;
export const WRITE_TOOL_NAMES = ["recruitee_create_candidate"] as const;
export const TOOL_NAMES = [...READ_TOOL_NAMES, ...WRITE_TOOL_NAMES] as const;

// One client per process for stdio and self-hosted HTTP. The hosted adapter never uses this; it builds its own.
let shared: RecruiteeClient | null = null;
export function sharedRecruiteeClient(): RecruiteeClient {
  if (!shared) shared = new RecruiteeClient(configFromEnv());
  return shared;
}

export function createServer(client: RecruiteeClient = sharedRecruiteeClient()): McpServer {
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

/** Throws when the documented key is missing, so a changed answer never looks like "no results". */
function listAt(body: any, key: string, label: string): any[] {
  if (Array.isArray(body?.[key])) return body[key];
  throw new RecruiteeError(`Recruitee answered ${label} without the documented ${key} array.`);
}
function objectAt(body: any, key: string, label: string): any {
  const v = body?.[key];
  if (v && typeof v === "object" && !Array.isArray(v)) return v;
  throw new RecruiteeError(`Recruitee answered ${label} without the documented ${key} object.`);
}

const READ_ONLY = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true } as const;
const WRITE = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true } as const;

/** Job status values documented on the /offers/:id reference page. */
const OFFER_STATUSES = ["draft", "internal", "published", "closed", "archived"] as const;

/** Keywords for include[] on GET /offers, from Tellent's /offers refactor document. */
const OFFER_INCLUDES = [
  "description",
  "requirements",
  "highlight",
  "tags",
  "work_model",
  "follower_ids",
  "job_scheduler",
  "issues",
  "counters",
  "dynamic_fields",
  "salary",
  "location_ids",
] as const;

/** Sort fields documented for /search/new/candidates; each takes the suffix _asc or _desc. */
const CANDIDATE_SORT_FIELDS = [
  "relevance",
  "created_at",
  "candidate_name",
  "candidate_rating",
  "candidate_positive_ratings",
  "candidate_job_title",
  "candidate_stage_name",
  "gdpr_expires_at",
  "gdpr_uncompleted_change_request_created_at",
  "gdpr_uncompleted_removal_request_created_at",
] as const;
const CANDIDATE_SORTS = CANDIDATE_SORT_FIELDS.flatMap((f) => [`${f}_asc`, `${f}_desc`]) as [string, ...string[]];

const ids = (what: string) => z.array(z.number().int().positive()).max(100).optional().describe(`Only offers with one of these ${what}`);

/** The fields of a candidate search hit that answer pipeline questions. Everything else stays in Recruitee. */
function slimCandidate(c: any) {
  return {
    id: c?.id ?? null,
    name: c?.name ?? null,
    emails: c?.emails ?? [],
    phones: c?.phones ?? [],
    source: c?.source ?? null,
    tags: c?.tags ?? [],
    created_at: c?.created_at ?? null,
    updated_at: c?.updated_at ?? null,
    last_activity_at: c?.last_activity_at ?? null,
    gdpr_status: c?.gdpr_status ?? null,
    gdpr_expires_at: c?.gdpr_expires_at ?? null,
    placements: Array.isArray(c?.placements)
      ? c.placements.map((p: any) => ({
          id: p?.id ?? null,
          offer: p?.offer ?? null,
          stage: p?.stage ? { id: p.stage.id ?? null, name: p.stage.name ?? null } : null,
          disqualified: p?.disqualified ?? null,
          disqualify_reason: p?.disqualify_reason ?? null,
          overdue_at: p?.overdue_at ?? null,
        }))
      : [],
  };
}

export function registerTools(server: McpServer, client: RecruiteeClient) {
  // ===================== READ TOOLS =====================

  server.registerTool(
    "recruitee_check_connection",
    {
      title: "Check the Recruitee connection",
      description:
        "Calls the Recruitee departments endpoint with the API token and company id and returns whether it worked, the company id used, " +
        "the number of departments and whether the write tool is on. Use first to test the setup, or when another tool reports an authentication problem.",
      inputSchema: {},
      annotations: READ_ONLY,
    },
    async () => {
      try {
        const res = await client.request("GET", "/departments");
        const departments = listAt(res.body, "departments", "GET /departments");
        return ok({
          connected: true,
          companyId: client.config.companyId,
          departments: departments.length,
          writesEnabled: client.config.allowWrite,
        });
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    "recruitee_list_offers",
    {
      title: "List job offers",
      description:
        "Lists the company's offers (jobs and talent pools) with id, title, status, slug, department, recruiter, hiring manager, employment type, " +
        "publication and closing dates, up to 1000 per page, plus meta with page and total_count. Filter by status, department, location, recruiter " +
        "or hiring manager, and ask for extra fields such as counters (candidate counts) or description with include. Use it for \"which jobs are open\".",
      inputSchema: {
        statuses: z.array(z.enum(OFFER_STATUSES)).max(5).optional().describe("Only offers in these statuses: draft, internal, published, closed, archived"),
        department_ids: ids("department ids (from recruitee_list_departments)"),
        location_ids: ids("location ids (from recruitee_list_locations)"),
        recruiter_ids: ids("recruiter user ids"),
        hiring_manager_ids: ids("hiring manager user ids"),
        offer_ids: ids("offer ids"),
        include: z
          .array(z.enum(OFFER_INCLUDES))
          .max(OFFER_INCLUDES.length)
          .optional()
          .describe("Extra fields: counters (candidates, qualified, hired, disqualified, openings), description, requirements, tags, work_model, salary, location_ids, and more"),
        page: z.number().int().min(1).optional().describe("Page number, starting at 1"),
        limit: z.number().int().min(1).max(1000).optional().describe("Offers per page. Recruitee's default is 1000."),
      },
      annotations: READ_ONLY,
    },
    async (a) => {
      try {
        const res = await client.request("GET", "/offers", {
          query: {
            statuses: a.statuses,
            department_ids: a.department_ids,
            location_ids: a.location_ids,
            recruiter_ids: a.recruiter_ids,
            hiring_manager_ids: a.hiring_manager_ids,
            offer_ids: a.offer_ids,
            include: a.include,
            page: a.page,
            limit: a.limit,
          },
        });
        const offers = listAt(res.body, "offers", "GET /offers");
        return ok({ offers, returned: offers.length, meta: res.body?.meta ?? null });
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    "recruitee_get_offer",
    {
      title: "Get one job offer",
      description:
        "Returns one offer (job or talent pool) by id with its full record: title, status, kind, location, employment type, description, salary, " +
        "candidate counts and its pipeline template with the stage names in order. Use it to see the stages of a job before reading where candidates are.",
      inputSchema: {
        offer_id: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/, "An offer id from recruitee_list_offers").describe("Offer id"),
      },
      annotations: READ_ONLY,
    },
    async (a) => {
      try {
        const res = await client.request("GET", `/offers/${a.offer_id}`);
        return ok({ offer: objectAt(res.body, "offer", "GET /offers/{id}") });
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    "recruitee_search_candidates",
    {
      title: "Search candidates",
      description:
        "Searches the company's candidates and returns, per candidate, id, name, emails, phones, source, tags, dates, GDPR retention end and " +
        "placements (each job with its current stage and whether the candidate was disqualified), plus the total number of matches. " +
        "Use text for a free search, or filters for Recruitee's documented filter objects (status, stages, created_at, tags, source).",
      inputSchema: {
        text: z.string().min(1).max(200).optional().describe("Free text, sent as the filter {\"field\":\"all\",\"query\":text}"),
        filters: z
          .array(z.record(z.unknown()))
          .max(20)
          .optional()
          .describe(
            "Recruitee filter objects, sent as filters_json. Examples from the reference: {\"field\":\"status\",\"in\":[\"qualified\"]}, " +
              "{\"field\":\"created_at\",\"gte\":1548975600} (Unix seconds), {\"filter\":\"stages\",\"name\":{\"in\":[\"Phone interview\"]}}",
          ),
        sort_by: z.enum(CANDIDATE_SORTS).optional().describe("Sort, for example created_at_desc (Recruitee's default) or candidate_name_asc"),
        page: z.number().int().min(1).optional().describe("Page number, starting at 1"),
        limit: z.number().int().min(1).max(500).optional().describe("Candidates per page, default 60 (Recruitee's default)"),
      },
      annotations: READ_ONLY,
    },
    async (a) => {
      try {
        const filters: unknown[] = [...(a.text ? [{ field: "all", query: a.text }] : []), ...(a.filters ?? [])];
        const res = await client.request("GET", "/search/new/candidates", {
          query: {
            filters_json: filters.length ? JSON.stringify(filters) : undefined,
            sort_by: a.sort_by,
            page: a.page,
            limit: a.limit,
          },
        });
        const hits = listAt(res.body, "hits", "GET /search/new/candidates");
        return ok({ candidates: hits.map(slimCandidate), returned: hits.length, total: res.body?.total ?? null });
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    "recruitee_list_departments",
    {
      title: "List departments",
      description:
        "Lists the company's departments with id, name, translated names and the number of offers assigned to each. " +
        "Use it to turn a department name into the id that recruitee_list_offers filters on.",
      inputSchema: {},
      annotations: READ_ONLY,
    },
    async () => {
      try {
        const res = await client.request("GET", "/departments");
        const departments = listAt(res.body, "departments", "GET /departments");
        return ok({ departments, returned: departments.length });
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    "recruitee_list_locations",
    {
      title: "List locations",
      description:
        "Lists the company's office locations with id, name, street, postal code, city, country code and full address, plus meta with page and " +
        "total_count. view_mode full adds translations and active offer counts. Use it to find the location id for a city such as Gent or Brussel.",
      inputSchema: {
        query: z.string().min(1).max(100).optional().describe("Search term"),
        scope: z.enum(["active", "archived", "all"]).optional().describe("active, archived or all locations"),
        view_mode: z.enum(["brief", "full"]).optional().describe("brief (no translations) or full (translations and active offer counts)"),
        page: z.number().int().min(1).optional().describe("Page number, starting at 1"),
        limit: z.number().int().min(1).max(1000).optional().describe("Locations per page"),
      },
      annotations: READ_ONLY,
    },
    async (a) => {
      try {
        const res = await client.request("GET", "/locations", {
          query: { query: a.query, scope: a.scope, view_mode: a.view_mode, page: a.page, limit: a.limit },
        });
        const locations = listAt(res.body, "locations", "GET /locations");
        return ok({ locations, returned: locations.length, meta: res.body?.meta ?? null });
      } catch (e) {
        return fail(e);
      }
    },
  );

  // ===================== WRITE TOOLS =====================
  // Registered only with RECRUITEE_ALLOW_WRITE=1.

  if (client.config.allowWrite) {
    server.registerTool(
      "recruitee_create_candidate",
      {
        title: "Add a candidate",
        description:
          "Writes: adds a candidate to the Recruitee account as if a user added them by hand (no confirmation mail goes to the candidate, and the " +
          "profile says it was added by the token's user), optionally on one or more jobs in their default stage. This stores personal data; " +
          "only call it after the user confirmed the name, contact details and jobs.",
        inputSchema: {
          name: z.string().min(1).max(200).describe("Candidate name (required by Recruitee)"),
          emails: z.array(z.string().email()).max(10).optional().describe("Email addresses"),
          phones: z.array(z.string().min(3).max(40)).max(10).optional().describe("Phone numbers, for example +32 470 00 00 00"),
          links: z.array(z.string().url()).max(10).optional().describe("Links, for example a portfolio"),
          social_links: z.array(z.string().url()).max(10).optional().describe("Social profile links"),
          cover_letter: z.string().max(20_000).optional().describe("Cover letter text"),
          remote_cv_url: z.string().url().optional().describe("Link to a CV file on another website, which Recruitee fetches"),
          sources: z.array(z.string().min(1).max(100)).max(10).optional().describe("Source tags"),
          offer_ids: z.array(z.number().int().positive()).max(20).optional().describe("Offer ids to put the candidate on, in each job's default stage"),
        },
        annotations: WRITE,
      },
      async (a) => {
        try {
          const candidate: Record<string, unknown> = { name: a.name };
          for (const k of ["emails", "phones", "links", "social_links", "cover_letter", "remote_cv_url", "sources"] as const) {
            if (a[k] !== undefined) candidate[k] = a[k];
          }
          const body: Record<string, unknown> = { candidate };
          if (a.offer_ids?.length) body.offers = a.offer_ids;
          const res = await client.request("POST", "/candidates", { json: body });
          return ok({ candidate: objectAt(res.body, "candidate", "POST /candidates") });
        } catch (e) {
          return fail(e);
        }
      },
    );
  }
}
