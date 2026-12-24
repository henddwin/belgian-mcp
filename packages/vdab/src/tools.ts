import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { VdabClient, buildPath, configFromEnv } from "./client.js";

export const SERVER_INFO = { name: "belgian-mcp-vdab", version: "0.1.0" };

export const INSTRUCTIONS =
  "Read-only access to VDAB's open data: Competent 2 (the Flemish standard for occupations and competences: " +
  "occupational profiles, technical competences, skills, knowledge items, behavioural indicators, soft skills, " +
  "alternative job titles, economic sectors, areas of interest, proofs of learning) and the upcoming VDAB events. " +
  "Vacancies, trainings and candidate profiles are NOT available here: VDAB only opens those to partners with a signed agreement. " +
  "Competent data is versioned by release; use releaseNumber 'current' unless the user names a release. " +
  "IDs stay the same across releases, codes (like OP-202) can change. Texts come in nl, fr, en and de, often only nl and fr. " +
  "Start with vdab_search_competent to find the ID of an occupation or competence by keyword.";

let shared: VdabClient | null = null;
export function sharedVdabClient(): VdabClient {
  if (!shared) shared = new VdabClient(configFromEnv());
  return shared;
}

export function createServer(vdab: VdabClient = sharedVdabClient()): McpServer {
  const server = new McpServer(SERVER_INFO, { instructions: INSTRUCTIONS });
  registerTools(server, vdab);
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

/** Drop null and undefined fields (VDAB sends "en": null, "de": null on most texts). */
export function compact(v: any): any {
  if (Array.isArray(v)) return v.map(compact);
  if (v && typeof v === "object") {
    const out: Record<string, any> = {};
    for (const [k, val] of Object.entries(v)) {
      if (val === null || val === undefined) continue;
      out[k] = compact(val);
    }
    return out;
  }
  return v;
}

/** HAL "_links" as {rel: href}; VDAB's link hosts can differ from the API host (see AGENTS.md). */
export function links(v: any): Record<string, string> | undefined {
  const l = v?._links;
  if (!l || typeof l !== "object") return undefined;
  const out: Record<string, string> = {};
  for (const [rel, link] of Object.entries(l)) {
    if (link && typeof (link as any).href === "string") out[rel] = (link as any).href;
  }
  return Object.keys(out).length ? out : undefined;
}

function withoutLinks(v: any): any {
  if (!v || typeof v !== "object") return v;
  const { _links, ...rest } = v;
  return rest;
}

/** Spring HATEOAS page: {_embedded: {<listKey>: [...]}, page: {...}}. An empty page has no _embedded at all. */
export function paged(body: any, listKey: string) {
  const list: any[] = body?._embedded?.[listKey] ?? [];
  const p = body?.page ?? {};
  return {
    page: {
      number: p.number ?? null,
      size: p.size ?? null,
      totalElements: p.totalElements ?? null,
      totalPages: p.totalPages ?? null,
    },
    items: list.map((i) => compact(withoutLinks(i))),
  };
}

const release = z
  .string()
  .min(1)
  .max(20)
  .regex(/^(current|\d+(\.\d+)*)$/, "Use 'current' or a release number like 3.23")
  .optional()
  .describe("Competent release number, e.g. 3.23. Default 'current' (the release in force today).");
const page = z.number().int().min(0).optional().describe("Zero-based page index (default 0)");
const size = z.number().int().min(1).max(100).optional().describe("Results per page (VDAB default 20). VDAB documents no maximum; this server allows at most 100.");
const langs = z
  .array(z.enum(["nl", "fr", "en", "de"]))
  .max(4)
  .optional()
  .describe("Content languages to return (nl, fr, en, de). Leave out for VDAB's default.");
const sort = z
  .array(z.string().regex(/^[A-Za-z.]+(,(asc|desc))?$/, "Use property or property,asc|desc"))
  .max(3)
  .optional()
  .describe("Sort criteria as property,(asc|desc), e.g. code,asc");
const entityId = z.string().min(1).max(64).regex(/^[A-Za-z0-9-]+$/, "An ID is a UUID like cee9ee58-43a9-4300-b6c4-8bf1f7b59c28");

/** Competent building blocks: API path segment, HAL list key, and which optional features the OpenAPI file documents. */
export const ENTITY_TYPES = {
  occupationalprofiles: { listKey: "occupationalProfileListInfoList", detailLang: true, usedCheck: false, usedFilter: false },
  technicalcompetences: { listKey: "technicalCompetenceListInfoList", detailLang: true, usedCheck: true, usedFilter: true },
  skills: { listKey: "skillList", detailLang: true, usedCheck: true, usedFilter: false },
  knowledges: { listKey: "knowledgeList", detailLang: true, usedCheck: true, usedFilter: false },
  behaviouralindicators: { listKey: "behaviouralIndicatorList", detailLang: true, usedCheck: true, usedFilter: false },
  softskills: { listKey: "softSkillList", detailLang: true, usedCheck: true, usedFilter: true },
  alternativenames: { listKey: "alternativeNameList", detailLang: false, usedCheck: true, usedFilter: true },
  economicsectors: { listKey: "economicSectorList", detailLang: true, usedCheck: true, usedFilter: false },
  areasofinterest: { listKey: "areaOfInterestList", detailLang: true, usedCheck: true, usedFilter: false },
  proofsoflearning: { listKey: "proofOfLearningList", detailLang: true, usedCheck: true, usedFilter: false },
  regions: { listKey: "regionList", detailLang: true, usedCheck: false, usedFilter: false },
} as const;
type EntityType = keyof typeof ENTITY_TYPES;
const ENTITY_TYPE_NAMES = Object.keys(ENTITY_TYPES) as [EntityType, ...EntityType[]];
const USED_CHECK_TYPES = ENTITY_TYPE_NAMES.filter((t) => ENTITY_TYPES[t].usedCheck) as [EntityType, ...EntityType[]];

const entityType = z
  .enum(ENTITY_TYPE_NAMES)
  .describe(
    "Which Competent building block: occupationalprofiles (beroepscompetentieprofielen), technicalcompetences, skills, knowledges, " +
      "behaviouralindicators, softskills, alternativenames (other job titles), economicsectors, areasofinterest, proofsoflearning, regions",
  );

/** Search entity types, as enumerated for GET /search in the OpenAPI file. */
const SEARCH_ENTITY_TYPES = [
  "ALTERNATIVE_NAME",
  "AREA_OF_INTEREST",
  "BEHAVIOURAL_INDICATOR",
  "COMPETENCE",
  "COMPETENCE_SET",
  "ECONOMIC_SECTOR",
  "KNOWLEDGE",
  "OCCUPATIONAL_PROFILE",
  "PROOF_OF_LEARNING",
  "REGION",
  "SKILL",
  "SOFT_SKILL",
  "TEMPLATE",
  "SKILL_TAG",
] as const;
/** Delta entity types, as enumerated for GET /releases/{releaseNumber}/deltas. */
const DELTA_ENTITY_TYPES = [
  "COMPETENCE",
  "COMPETENCE_SET",
  "SKILL",
  "KNOWLEDGE",
  "BEHAVIOURAL_INDICATOR",
  "PROOF_OF_LEARNING",
  "ECONOMIC_SECTOR",
  "AREA_OF_INTEREST",
  "OCCUPATIONAL_PROFILE",
  "ALTERNATIVE_NAME",
  "SOFT_SKILL",
  "REGION",
  "TEMPLATE",
  "RELATION",
  "SKILL_TAG",
] as const;

function searchResults(body: any) {
  const p = paged(body, "competentSearchResultList");
  const raw: any[] = body?._embedded?.competentSearchResultList ?? [];
  return {
    page: p.page,
    results: raw.map((r) =>
      compact({
        id: r?.document?.id,
        entityType: r?.document?.entityType,
        code: r?.document?.code,
        title: r?.document?.title,
        releaseNumber: r?.document?.releaseNumber,
        usedInOccupationalProfiles: r?.document?.usedInOccupationalProfiles,
        highlight: r?.highlight,
      }),
    ),
  };
}

// ---------- tools ----------

export function registerTools(server: McpServer, vdab: VdabClient) {
  // 1. Releases
  server.registerTool(
    "vdab_list_competent_releases",
    {
      title: "Competent releases",
      description:
        "The Competent release numbers VDAB publishes (Competent gets several releases a year). " +
        "Use it to see which release numbers exist before comparing releases or asking for an older one.",
      inputSchema: { page, size, sort },
      annotations: READ_ONLY,
    },
    async (a) => {
      try {
        const body = await vdab.get("competent", "/releases", { page: a.page, size: a.size, sort: a.sort });
        const raw: any[] = body?._embedded?.stringList ?? [];
        return ok({ page: paged(body, "stringList").page, releases: raw.map((r) => r?.content).filter(Boolean) });
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    "vdab_get_competent_release",
    {
      title: "Competent release details",
      description:
        "One Competent release: number, description, release date, previous and next release. " +
        "Use 'current' to learn which release is in force today. Also a cheap first call to test the API key.",
      inputSchema: {
        releaseNumber: release,
        showRome3Details: z.boolean().optional().describe("Include the link for competent sheets (ROME 3), as VDAB documents it"),
      },
      annotations: READ_ONLY,
    },
    async (a) => {
      try {
        const r = a.releaseNumber ?? "current";
        const body = await vdab.get("competent", buildPath("releases", r), { showRome3Details: a.showRome3Details });
        return ok({ release: compact(withoutLinks(body)), links: links(body) });
      } catch (e) {
        return fail(e);
      }
    },
  );

  // 2. Search
  server.registerTool(
    "vdab_search_competent",
    {
      title: "Search Competent",
      description:
        "Keyword search over Competent: occupations (OCCUPATIONAL_PROFILE), other job titles (ALTERNATIVE_NAME), competences, " +
        "skills, knowledge items, soft skills and more. Returns id, type, code, title and a highlight per hit. " +
        "Use it first to turn a job title like 'verpleegkundige' or 'heftruckchauffeur' into an ID for the other tools.",
      inputSchema: {
        searchValue: z.string().min(1).max(200).describe("Search words, best in Dutch (VDAB's main language), e.g. 'boekhouder'"),
        releaseNumber: release,
        language: z.enum(["nl", "fr", "en", "de"]).optional().describe("Language to search and show titles in (default nl)"),
        entityTypes: z.array(z.enum(SEARCH_ENTITY_TYPES)).max(14).optional().describe("Limit to these types, e.g. ['OCCUPATIONAL_PROFILE']"),
        page,
        size,
        sort: z
          .array(z.string().regex(/^[A-Za-z]+(,(asc|desc))?$/))
          .max(2)
          .optional()
          .describe("SCORE (default) or TITLE, optionally with ,asc or ,desc"),
      },
      annotations: READ_ONLY,
    },
    async (a) => {
      try {
        const body = await vdab.get("competent", "/search", {
          searchValue: a.searchValue,
          releaseNumber: a.releaseNumber,
          language: a.language,
          entityTypes: a.entityTypes,
          page: a.page,
          size: a.size,
          sort: a.sort,
        });
        return ok({ searchValue: a.searchValue, ...searchResults(body) });
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    "vdab_get_competent_by_ids",
    {
      title: "Competent items by ID",
      description:
        "Look up one or more Competent IDs of any type at once: returns type, code and title per ID. " +
        "Use it when you have IDs (from a delta, a link or another system) and do not know what they are.",
      inputSchema: {
        ids: z.array(entityId).min(1).max(50).describe("Competent IDs (UUIDs)"),
        releaseNumber: release,
        language: z.enum(["nl", "fr", "en", "de"]).optional().describe("Language for the titles (default nl)"),
        page,
        size,
      },
      annotations: READ_ONLY,
    },
    async (a) => {
      try {
        // Path parameter of type array, style simple: comma separated.
        const path = "/search/" + a.ids.map(encodeURIComponent).join(",");
        const body = await vdab.get("competent", path, {
          releaseNumber: a.releaseNumber,
          language: a.language,
          page: a.page,
          size: a.size,
        });
        return ok(searchResults(body));
      } catch (e) {
        return fail(e);
      }
    },
  );

  // 3. Building blocks
  server.registerTool(
    "vdab_list_competent_items",
    {
      title: "List Competent building blocks",
      description:
        "One page of a Competent list: occupational profiles, technical competences, skills, knowledge items, behavioural indicators, " +
        "soft skills, alternative job titles, economic sectors, areas of interest, proofs of learning or regions. " +
        "Use it to browse or export a whole list; to find one item by name, vdab_search_competent is faster.",
      inputSchema: {
        type: entityType,
        releaseNumber: release,
        page,
        size,
        sort,
        lang: langs,
        usedInOccupationalProfiles: z
          .enum(["USED", "NOT_USED", "ALL"])
          .optional()
          .describe(
            "Only for technicalcompetences, softskills and alternativenames: filter on use in an occupational profile. " +
              "VDAB's OpenAPI file is contradictory about the default (schema default USED, text says all are returned); pass ALL to be sure you get everything.",
          ),
      },
      annotations: READ_ONLY,
    },
    async (a) => {
      try {
        const t = ENTITY_TYPES[a.type];
        if (a.usedInOccupationalProfiles && !t.usedFilter) {
          return fail(new Error(`usedInOccupationalProfiles is not supported for ${a.type}; it exists for technicalcompetences, softskills and alternativenames.`));
        }
        const r = a.releaseNumber ?? "current";
        const body = await vdab.get("competent", buildPath("releases", r, a.type), {
          page: a.page,
          size: a.size,
          sort: a.sort,
          lang: a.lang,
          usedInOccupationalProfiles: a.usedInOccupationalProfiles,
        });
        return ok({ type: a.type, releaseNumber: r, ...paged(body, t.listKey) });
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    "vdab_get_competent_item",
    {
      title: "Get one Competent building block",
      description:
        "Everything VDAB publishes about one Competent item by ID. For an occupational profile: code, title, description, " +
        "working context, public URL and the links VDAB includes. For a technical competence: the skill with its knowledge items " +
        "and behavioural indicators. For skills, knowledge and the rest: code, description, preamble and type.",
      inputSchema: {
        type: entityType,
        id: entityId.describe("Competent ID (UUID), e.g. from vdab_search_competent"),
        releaseNumber: release,
        lang: langs,
      },
      annotations: READ_ONLY,
    },
    async (a) => {
      try {
        const t = ENTITY_TYPES[a.type];
        const r = a.releaseNumber ?? "current";
        const body = await vdab.get("competent", buildPath("releases", r, a.type, a.id), t.detailLang ? { lang: a.lang } : {});
        return ok({ type: a.type, releaseNumber: r, item: compact(withoutLinks(body)), links: links(body) });
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    "vdab_check_competent_usage",
    {
      title: "Is a Competent item used in an occupation",
      description:
        "Whether one Competent item (a competence, skill, knowledge item, soft skill, alternative job title, sector, area of interest " +
        "or proof of learning) is used in at least one occupational profile in the release. Returns true or false.",
      inputSchema: {
        type: z.enum(USED_CHECK_TYPES).describe("Building block type (occupational profiles and regions have no such check)"),
        id: entityId.describe("Competent ID (UUID)"),
        releaseNumber: release,
      },
      annotations: READ_ONLY,
    },
    async (a) => {
      try {
        const r = a.releaseNumber ?? "current";
        const body = await vdab.get("competent", buildPath("releases", r, a.type, a.id, "occupationalprofiles", "used"));
        return ok({ type: a.type, id: a.id, releaseNumber: r, usedInOccupationalProfiles: body?.content ?? null });
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    "vdab_list_competent_changes",
    {
      title: "Changes in a Competent release",
      description:
        "What changed between the given release and the one before it: per item the operation (CREATE, UPDATE, DELETE, REPLACE) " +
        "and, for replacements, the most likely successor. Use it to keep job descriptions or a skills matrix in line with a new release.",
      inputSchema: {
        releaseNumber: release,
        entityType: z.enum(DELTA_ENTITY_TYPES).optional().describe("Only changes of this type, e.g. OCCUPATIONAL_PROFILE"),
        page,
        size,
        sort,
      },
      annotations: READ_ONLY,
    },
    async (a) => {
      try {
        const r = a.releaseNumber ?? "current";
        const body = await vdab.get("competent", buildPath("releases", r, "deltas"), {
          entityType: a.entityType,
          page: a.page,
          size: a.size,
          sort: a.sort,
        });
        return ok({ releaseNumber: r, ...paged(body, "deltaList") });
      } catch (e) {
        return fail(e);
      }
    },
  );

  // 4. Events
  server.registerTool(
    "vdab_list_events",
    {
      title: "Upcoming VDAB events",
      description:
        "Upcoming VDAB events as published on vdab.be (job fairs, info sessions, workshops), one row per session: title, category, " +
        "target group, date, online or address, organiser IDs and public URL. VDAB returns all upcoming events; the text, place and " +
        "date filters here are applied locally on that answer.",
      inputSchema: {
        companyId: z.string().max(64).optional().describe("Only events of this organiser company_id (filtered by VDAB)"),
        organisationId: z.string().max(64).optional().describe("Only events of this organiser organisation_id (filtered by VDAB)"),
        text: z.string().max(100).optional().describe("Only sessions whose title, session title, category, target group or cluster contains this text"),
        postalCode: z.string().regex(/^\d{4}$/).optional().describe("Only sessions in this Belgian postal code, e.g. 9000"),
        locality: z.string().max(80).optional().describe("Only sessions in this municipality (case-insensitive), e.g. Gent"),
        online: z.boolean().optional().describe("true: only online sessions, false: only on location"),
        fromDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe("Only sessions on or after this date (YYYY-MM-DD)"),
        toDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe("Only sessions on or before this date (YYYY-MM-DD)"),
        limit: z.number().int().min(1).max(200).optional().describe("Maximum sessions to return (default 50)"),
      },
      annotations: READ_ONLY,
    },
    async (a) => {
      try {
        const body = await vdab.get("events", "/evenementen", { company_id: a.companyId, organisation_id: a.organisationId });
        if (!Array.isArray(body)) throw new Error("VDAB events answer was not a list as documented.");
        const needle = a.text?.toLowerCase();
        const town = a.locality?.toLowerCase();
        const day = (e: any) => (typeof e.field_event_session_date === "string" ? e.field_event_session_date.slice(0, 10) : "");
        const filtered = body.filter((e: any) => {
          if (needle) {
            const hay = [
              e.parent_event_field_title,
              e.field_event_session_title_1,
              e.parent_event_field_categorie_name,
              e.parent_event_field_doelgroep_name,
              e.parent_event_field_cluster_name,
            ]
              .filter((x) => typeof x === "string")
              .join(" ")
              .toLowerCase();
            if (!hay.includes(needle)) return false;
          }
          if (a.postalCode && String(e.postal_code ?? "") !== a.postalCode) return false;
          if (town && String(e.locality ?? "").toLowerCase() !== town) return false;
          if (a.online !== undefined && Boolean(e.online) !== a.online) return false;
          if (a.fromDate && (!day(e) || day(e) < a.fromDate)) return false;
          if (a.toDate && (!day(e) || day(e) > a.toDate)) return false;
          return true;
        });
        filtered.sort((x: any, y: any) => String(x.field_event_session_date ?? "").localeCompare(String(y.field_event_session_date ?? "")));
        const limit = a.limit ?? 50;
        const sessions = filtered.slice(0, limit).map((e: any) =>
          compact({
            sessionId: e.id,
            title: e.parent_event_field_title,
            sessionTitle: e.field_event_session_title_1,
            date: e.field_event_session_date,
            category: e.parent_event_field_categorie_name,
            targetGroup: e.parent_event_field_doelgroep_name,
            cluster: e.parent_event_field_cluster_name,
            clusterCode: e.parent_event_field_cluster_code,
            ageGroup: e.parent_event_field_age_target_group_name,
            ageFrom: e.parent_event_field_age_target_group_age_range_from,
            ageTo: e.parent_event_field_age_target_group_age_range_to,
            online: e.online,
            address: e.address_line1,
            postalCode: e.postal_code,
            locality: e.locality,
            latlon: e.latlon,
            language: e.language,
            published: e.status,
            url: e.url,
            organisationId: e.organisation_id,
            companyId: e.company_id,
          }),
        );
        return ok({
          totalFromVdab: body.length,
          matched: filtered.length,
          returned: sessions.length,
          truncated: filtered.length > sessions.length,
          sessions,
        });
      } catch (e) {
        return fail(e);
      }
    },
  );
}

export const TOOL_NAMES = [
  "vdab_list_competent_releases",
  "vdab_get_competent_release",
  "vdab_search_competent",
  "vdab_get_competent_by_ids",
  "vdab_list_competent_items",
  "vdab_get_competent_item",
  "vdab_check_competent_usage",
  "vdab_list_competent_changes",
  "vdab_list_events",
];
