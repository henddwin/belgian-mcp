import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { MAX_RETRIEVABLE_NOTICES, Scope, SearchResponse, TedClient, configFromEnv } from "./client.js";
import {
  BELGIAN_REGIONS,
  FORM_TYPES,
  NOTICE_TYPES,
  NoticeFilter,
  SortOrder,
  buildQuery,
  normalizePublicationNumber,
} from "./query.js";

export const SERVER_INFO = { name: "belgian-mcp-e-procurement", version: "0.1.0" };

export const INSTRUCTIONS =
  "Read-only search over public procurement notices published on TED (Tenders Electronic Daily, the EU's official journal " +
  "supplement), filtered by default to Belgian buyers. Belgian contracts at or above the EU thresholds are published on TED; " +
  "Belgian notices below those thresholds appear only on the national e-Procurement platform (publicprocurement.be) and are NOT " +
  "covered. Nothing can be submitted, changed or sent through this server. Notices link to publicprocurement.be for the tender " +
  "documents and electronic submission. Dates are YYYY-MM-DD, CPV codes are 8 digits, regions are NUTS codes " +
  "(BE1 Brussels, BE2 Flanders, BE3 Wallonia). Start with e_procurement_list_open_tenders for 'what can we bid on'.";

let shared: TedClient | null = null;
export function sharedTedClient(): TedClient {
  if (!shared) shared = new TedClient(configFromEnv());
  return shared;
}

export function createServer(ted: TedClient = sharedTedClient()): McpServer {
  const server = new McpServer(SERVER_INFO, { instructions: INSTRUCTIONS });
  registerTools(server, ted);
  return server;
}

// ---------- helpers ----------

export type Lang = "nld" | "fra" | "deu" | "eng";
const LANG_TO_LINK: Record<Lang, string> = { nld: "NLD", fra: "FRA", deu: "DEU", eng: "ENG" };

export function today(): string {
  return new Date().toISOString().slice(0, 10);
}
export function addDays(iso: string, days: number): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function ok(data: unknown) {
  return { content: [{ type: "text" as const, text: JSON.stringify(data, null, 1) }] };
}
function fail(e: unknown) {
  const message = e instanceof Error ? e.message : String(e);
  return { content: [{ type: "text" as const, text: JSON.stringify({ error: message }) }], isError: true };
}
const READ_ONLY = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true } as const;

const unique = <T>(xs: T[]): T[] => [...new Set(xs)];
const asArray = (v: unknown): unknown[] => (v === undefined || v === null ? [] : Array.isArray(v) ? v : [v]);
const strings = (v: unknown): string[] => asArray(v).filter((x) => x !== null && x !== undefined && x !== "").map(String);

/** TED dates come as "2026-12-24+01:00"; keep the calendar date. */
export function day(v: unknown): string | null {
  const s = strings(v)[0];
  return s ? s.slice(0, 10) : null;
}

export function num(v: unknown): number | null {
  const s = asArray(v)[0];
  if (s === undefined || s === null || s === "") return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

/**
 * Multilingual TED fields are objects keyed by ISO 639-2 language code (lower case),
 * with a string or a list of strings. Pick the preferred language, then nld, fra, eng, deu, then any.
 */
export function pick(v: unknown, lang: Lang): string[] {
  if (v === undefined || v === null) return [];
  if (typeof v === "string") return [v];
  if (Array.isArray(v)) return strings(v);
  if (typeof v !== "object") return [];
  const o = v as Record<string, unknown>;
  for (const l of [lang, "nld", "fra", "eng", "deu", "mul"]) {
    if (o[l] !== undefined) return unique(strings(o[l]));
  }
  const first = Object.values(o)[0];
  return unique(strings(first));
}
const pickOne = (v: unknown, lang: Lang): string | null => pick(v, lang)[0] ?? null;

function linkFor(links: any, kind: "html" | "pdf" | "xml", lang: Lang): string | null {
  const m = links?.[kind];
  if (!m || typeof m !== "object") return null;
  return m[LANG_TO_LINK[lang]] ?? m.ENG ?? m.MUL ?? (Object.values(m)[0] as string | undefined) ?? null;
}

/** Fields requested for list views (23 fields, so 50 notices per page stays far under 10 000 fields). */
export const SUMMARY_FIELDS = [
  "publication-number",
  "notice-title",
  "title-proc",
  "notice-type",
  "form-type",
  "procedure-type",
  "contract-nature",
  "publication-date",
  "deadline-receipt-tender-date-lot",
  "buyer-name",
  "buyer-city",
  "classification-cpv",
  "main-classification-proc",
  "place-of-performance",
  "estimated-value-proc",
  "estimated-value-cur-proc",
  "winner-name",
  "total-value",
  "total-value-cur",
  "document-url-lot",
  "submission-url-lot",
  "links",
];

/** Extra fields for one notice. */
export const DETAIL_FIELDS = [
  ...SUMMARY_FIELDS,
  "description-proc",
  "title-lot",
  "description-lot",
  "estimated-value-lot",
  "estimated-value-cur-lot",
  "tender-value",
  "tender-value-cur",
  "winner-country",
  "buyer-country",
  "organisation-email-buyer",
  "dispatch-date",
  "notice-version",
];

export function summarize(n: Record<string, any>, lang: Lang) {
  const deadlines = unique(strings(n["deadline-receipt-tender-date-lot"]).map((d) => d.slice(0, 10))).sort();
  const places = unique(strings(n["place-of-performance"]));
  return {
    publicationNumber: String(n["publication-number"] ?? ""),
    title: pickOne(n["notice-title"], lang),
    originalTitle: pickOne(n["title-proc"], lang),
    noticeType: n["notice-type"] ?? null,
    formType: n["form-type"] ?? null,
    procedureType: n["procedure-type"] ?? null,
    contractNature: unique(strings(n["contract-nature"])),
    publicationDate: day(n["publication-date"]),
    tenderDeadline: deadlines[0] ?? null,
    buyer: pickOne(n["buyer-name"], lang),
    buyerCity: pickOne(n["buyer-city"], lang),
    cpv: unique(strings(n["classification-cpv"])),
    mainCpv: strings(n["main-classification-proc"])[0] ?? null,
    regions: places.filter((p) => /^[A-Z]{2}[0-9A-Z]{1,3}$/.test(p) && !/^[A-Z]{3}$/.test(p)),
    countries: places.filter((p) => /^[A-Z]{3}$/.test(p)),
    estimatedValue: num(n["estimated-value-proc"]),
    estimatedValueCurrency: strings(n["estimated-value-cur-proc"])[0] ?? null,
    winners: pick(n["winner-name"], lang),
    awardedTotalValue: num(n["total-value"]),
    awardedTotalValueCurrency: strings(n["total-value-cur"])[0] ?? null,
    documentsUrl: strings(n["document-url-lot"])[0] ?? null,
    submissionUrl: strings(n["submission-url-lot"])[0] ?? null,
    tedUrl: linkFor(n.links, "html", lang),
  };
}

export function detail(n: Record<string, any>, lang: Lang) {
  const titles = pick(n["title-lot"], lang);
  const descriptions = pick(n["description-lot"], lang);
  const lotValues = asArray(n["estimated-value-lot"]).map(num);
  const tenderValues = asArray(n["tender-value"]).map(num);
  return {
    ...summarize(n, lang),
    procedureDescription: pickOne(n["description-proc"], lang),
    lotTitles: titles,
    lotDescriptions: descriptions,
    lotEstimatedValues: lotValues.filter((v): v is number => v !== null),
    lotEstimatedValueCurrency: strings(n["estimated-value-cur-lot"])[0] ?? null,
    allTenderDeadlines: unique(strings(n["deadline-receipt-tender-date-lot"])).sort(),
    winningTenderValues: tenderValues.filter((v): v is number => v !== null),
    winningTenderValueCurrency: strings(n["tender-value-cur"])[0] ?? null,
    winnerCountries: unique(strings(n["winner-country"])),
    buyerCountry: strings(n["buyer-country"])[0] ?? null,
    buyerEmails: unique(strings(n["organisation-email-buyer"])),
    dispatchDate: day(n["dispatch-date"]),
    noticeVersion: num(n["notice-version"]),
    pdfUrl: linkFor(n.links, "pdf", lang),
    xmlUrl: linkFor(n.links, "xml", lang),
  };
}

function pageInfo(res: SearchResponse, page: number, limit: number) {
  const total = res.totalNoticeCount;
  const reachable = total === null ? null : Math.min(total, MAX_RETRIEVABLE_NOTICES);
  return {
    total,
    page,
    limit,
    returned: res.notices.length,
    hasMore: reachable === null ? res.notices.length === limit : page * limit < reachable,
    timedOut: res.timedOut || undefined,
    note:
      total !== null && total > MAX_RETRIEVABLE_NOTICES
        ? `Only the first ${MAX_RETRIEVABLE_NOTICES} matches can be paged through; narrow the filters.`
        : undefined,
  };
}

// ---------- shared input schemas ----------

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD");
const lang = z
  .enum(["nld", "fra", "deu", "eng"])
  .optional()
  .describe("Preferred language for titles and names when the notice has several (default nld). Falls back to the notice's own language.");
const cpv = z
  .array(z.string())
  .max(20)
  .optional()
  .describe("CPV codes, 8 digits (45000000 or 45000000-7, includes sub-codes) or a 2 to 7 digit prefix (e.g. 7222). OR between codes.");
const regions = z
  .array(z.string())
  .max(20)
  .optional()
  .describe("Place of performance as Belgian NUTS codes: BE1 Brussels, BE2 Flanders, BE3 Wallonia, BE21 Antwerpen, BE23 Oost-Vlaanderen, ... OR between codes.");
const page = z.number().int().min(1).max(300).optional().describe("Result page, starting at 1 (default 1)");
const limit = z.number().int().min(1).max(50).optional().describe("Notices per page, 1 to 50 (default 20)");
const keyword = z
  .string()
  .max(200)
  .optional()
  .describe("Words searched in the full notice text, all must match (any language; e.g. 'schoonmaak', 'nettoyage', 'software'). End a word with * for a prefix.");

function listTool(ted: TedClient, filter: NoticeFilter, sort: SortOrder, args: { page?: number; limit?: number; language?: Lang; scope?: Scope }) {
  const p = args.page ?? 1;
  const l = args.limit ?? 20;
  const language = args.language ?? "nld";
  const query = buildQuery(filter, sort);
  return ted
    .search({ query, fields: SUMMARY_FIELDS, page: p, limit: l, scope: args.scope ?? "ALL", paginationMode: "PAGE_NUMBER" })
    .then((res) => ({ query, ...pageInfo(res, p, l), notices: res.notices.map((n) => summarize(n, language)) }));
}

// ---------- tools ----------

export function registerTools(server: McpServer, ted: TedClient) {
  // 1. Free search
  server.registerTool(
    "e_procurement_search_notices",
    {
      title: "Search Belgian procurement notices",
      description:
        "Search public procurement notices from Belgian buyers on TED by keyword, CPV code, buyer name, winner name, region " +
        "(NUTS), notice kind and publication or deadline dates. Returns one summary per notice: publication number, title, " +
        "buyer, CPV codes, regions, tender deadline, estimated or awarded value, winners, and links to TED and to the " +
        "publicprocurement.be documents. Use for any question that combines filters; use e_procurement_get_notice for full detail.",
      inputSchema: {
        keyword,
        exactPhrase: z.boolean().optional().describe("Search the keyword as one exact phrase (default false: all words, stemmed)."),
        cpv,
        buyerName: z.string().max(200).optional().describe("Words in the buyer's name, all must match (e.g. 'Stad Gent', 'Charleroi', 'Fluvius')."),
        winnerName: z.string().max(200).optional().describe("Words in an awarded supplier's name (award notices only)."),
        regions,
        formTypes: z
          .array(z.enum(FORM_TYPES))
          .optional()
          .describe("planning = prior information, competition = open call for tenders, result = award, cont-modif = contract change, dir-awa-pre = direct award pre-announcement."),
        noticeTypes: z.array(z.enum(NOTICE_TYPES)).optional().describe("eForms notice types, e.g. cn-standard (contract notice), can-standard (award notice), pin-only."),
        publishedFrom: isoDate.optional().describe("Published on or after (YYYY-MM-DD)"),
        publishedTo: isoDate.optional().describe("Published on or before (YYYY-MM-DD)"),
        deadlineFrom: isoDate.optional().describe("Tender deadline on or after (YYYY-MM-DD)"),
        deadlineTo: isoDate.optional().describe("Tender deadline on or before (YYYY-MM-DD)"),
        includeForeignBuyers: z.boolean().optional().describe("Also return notices from buyers outside Belgium (default false). Combine with regions to find foreign buyers buying in Belgium."),
        activeOnly: z.boolean().optional().describe("Only notices TED considers active (scope ACTIVE). Default false (all notices, including closed and archived ones)."),
        sort: z.enum(["newest", "oldest", "deadline"]).optional().describe("Default newest (publication date, newest first)."),
        page,
        limit,
        language: lang,
      },
      annotations: READ_ONLY,
    },
    async (args) => {
      try {
        const filter: NoticeFilter = {
          keyword: args.keyword,
          exactPhrase: args.exactPhrase,
          cpv: args.cpv,
          buyerName: args.buyerName,
          winnerName: args.winnerName,
          regions: args.regions,
          formTypes: args.formTypes,
          noticeTypes: args.noticeTypes,
          publishedFrom: args.publishedFrom,
          publishedTo: args.publishedTo,
          deadlineFrom: args.deadlineFrom,
          deadlineTo: args.deadlineTo,
          belgianBuyersOnly: !(args.includeForeignBuyers ?? false),
        };
        return ok(await listTool(ted, filter, (args.sort ?? "newest") as SortOrder, { ...args, scope: args.activeOnly ? "ACTIVE" : "ALL" }));
      } catch (e) {
        return fail(e);
      }
    },
  );

  // 2. Open calls for tenders
  server.registerTool(
    "e_procurement_list_open_tenders",
    {
      title: "Open Belgian calls for tenders",
      description:
        "Calls for competition from Belgian buyers whose tender deadline is today or later, soonest deadline first. Returns " +
        "title, buyer, CPV, region, deadline, estimated value and the publicprocurement.be links to download documents and " +
        "submit. Use for 'what can we bid on' questions; filter by keyword, CPV, region or buyer.",
      inputSchema: {
        keyword,
        cpv,
        regions,
        buyerName: z.string().max(200).optional().describe("Words in the buyer's name, all must match."),
        closingWithinDays: z.number().int().min(1).max(365).optional().describe("Only tenders whose deadline falls within this many days from today."),
        sort: z.enum(["deadline", "newest"]).optional().describe("Default deadline (soonest first)."),
        page,
        limit,
        language: lang,
      },
      annotations: READ_ONLY,
    },
    async (args) => {
      try {
        const from = today();
        const filter: NoticeFilter = {
          keyword: args.keyword,
          cpv: args.cpv,
          regions: args.regions,
          buyerName: args.buyerName,
          formTypes: ["competition"],
          deadlineFrom: from,
          deadlineTo: args.closingWithinDays ? addDays(from, args.closingWithinDays) : undefined,
        };
        return ok(await listTool(ted, filter, (args.sort ?? "deadline") as SortOrder, args));
      } catch (e) {
        return fail(e);
      }
    },
  );

  // 3. Recent notices
  server.registerTool(
    "e_procurement_list_recent_notices",
    {
      title: "Recent Belgian notices",
      description:
        "Notices from Belgian buyers published in the last N days (default 7), newest first: calls for tenders, awards, prior " +
        "information and modifications, optionally narrowed by kind, CPV, region or keyword. Use for a weekly tender watch or " +
        "'what was published this week'.",
      inputSchema: {
        days: z.number().int().min(1).max(90).optional().describe("Look back this many days including today (default 7)."),
        formTypes: z.array(z.enum(FORM_TYPES)).optional().describe("Notice kinds, e.g. ['competition'] or ['result']. Default all."),
        keyword,
        cpv,
        regions,
        page,
        limit,
        language: lang,
      },
      annotations: READ_ONLY,
    },
    async (args) => {
      try {
        const to = today();
        const filter: NoticeFilter = {
          keyword: args.keyword,
          cpv: args.cpv,
          regions: args.regions,
          formTypes: args.formTypes,
          publishedFrom: addDays(to, -((args.days ?? 7) - 1)),
          publishedTo: to,
        };
        return ok(await listTool(ted, filter, "newest", args));
      } catch (e) {
        return fail(e);
      }
    },
  );

  // 4. Awards
  server.registerTool(
    "e_procurement_list_awards",
    {
      title: "Belgian contract awards",
      description:
        "Contract award (result) notices from Belgian buyers: who won, the awarded total value and currency, buyer, CPV and " +
        "date. Filter by winner name (e.g. a competitor), buyer name, CPV, region, keyword or publication dates. Use for " +
        "'who wins these contracts', competitor and price benchmarking questions.",
      inputSchema: {
        winnerName: z.string().max(200).optional().describe("Words in the winning supplier's name, all must match."),
        buyerName: z.string().max(200).optional().describe("Words in the buyer's name, all must match."),
        keyword,
        cpv,
        regions,
        publishedFrom: isoDate.optional().describe("Published on or after (YYYY-MM-DD)"),
        publishedTo: isoDate.optional().describe("Published on or before (YYYY-MM-DD)"),
        page,
        limit,
        language: lang,
      },
      annotations: READ_ONLY,
    },
    async (args) => {
      try {
        const filter: NoticeFilter = {
          winnerName: args.winnerName,
          buyerName: args.buyerName,
          keyword: args.keyword,
          cpv: args.cpv,
          regions: args.regions,
          publishedFrom: args.publishedFrom,
          publishedTo: args.publishedTo,
          formTypes: ["result"],
        };
        return ok(await listTool(ted, filter, "newest", args));
      } catch (e) {
        return fail(e);
      }
    },
  );

  // 5. One notice
  server.registerTool(
    "e_procurement_get_notice",
    {
      title: "One procurement notice",
      description:
        "Full detail of one TED notice by publication number (e.g. 831830-2026): procedure title and description, every lot " +
        "title and description, estimated values per lot, all tender deadlines, buyer contact email, winners and winning tender " +
        "values, and links to the TED page, PDF, XML and the publicprocurement.be documents and submission workspace. Works for " +
        "any country's notice.",
      inputSchema: {
        publicationNumber: z.string().describe("TED publication number, number-year, e.g. 831830-2026"),
        language: lang,
      },
      annotations: READ_ONLY,
    },
    async (args) => {
      try {
        const id = normalizePublicationNumber(args.publicationNumber);
        const res = await ted.search({ query: `publication-number=${id}`, fields: DETAIL_FIELDS, page: 1, limit: 1, scope: "ALL" });
        const n = res.notices[0];
        if (!n) return fail(new Error(`No TED notice with publication number ${id}.`));
        return ok(detail(n, args.language ?? "nld"));
      } catch (e) {
        return fail(e);
      }
    },
  );

  // 6. Expert query
  server.registerTool(
    "e_procurement_run_expert_query",
    {
      title: "Run a TED expert query",
      description:
        "Run a raw TED expert search query (the syntax of ted.europa.eu Expert Search, e.g. " +
        "\"buyer-country=BEL AND classification-cpv IN (72000000) AND publication-date>=20260101 SORT BY publication-date DESC\"). " +
        "Not limited to Belgium. Returns the total count and the requested fields per notice (default: the summary fields), or " +
        "only a syntax check with checkOnly. Use when the other tools cannot express the filter, or to count matches.",
      inputSchema: {
        query: z.string().min(1).max(2000).describe("TED expert search query. Dates YYYYMMDD; AND, OR, NOT, IN (...), ~, =, >=, <=, SORT BY."),
        fields: z
          .array(z.string().regex(/^[A-Za-z0-9()\-]+$/, "TED field name"))
          .min(1)
          .max(60)
          .optional()
          .describe("TED field names to return (see the field list in https://api.ted.europa.eu/api-v3.yaml). Default: summary fields, normalized."),
        checkOnly: z.boolean().optional().describe("Only check the query syntax, do not run it."),
        scope: z.enum(["ALL", "ACTIVE", "LATEST"]).optional().describe("ALL (default), ACTIVE notices, or LATEST = the current OJ S issue only."),
        page,
        limit,
        language: lang,
      },
      annotations: READ_ONLY,
    },
    async (args) => {
      try {
        const p = args.page ?? 1;
        const l = args.limit ?? 20;
        const raw = Boolean(args.fields?.length);
        const res = await ted.search({
          query: args.query,
          fields: raw ? args.fields! : SUMMARY_FIELDS,
          page: p,
          limit: l,
          scope: args.scope ?? "ALL",
          checkQuerySyntax: args.checkOnly ? true : undefined,
        });
        if (args.checkOnly) return ok({ query: args.query, syntaxOk: true });
        const language = args.language ?? "nld";
        return ok({
          query: args.query,
          ...pageInfo(res, p, l),
          notices: raw
            ? res.notices.map((n) => {
                const { links, ...rest } = n as Record<string, any>;
                return { ...rest, tedUrl: linkFor(links, "html", language) };
              })
            : res.notices.map((n) => summarize(n, language)),
        });
      } catch (e) {
        return fail(e);
      }
    },
  );
}

export const TOOL_NAMES = [
  "e_procurement_search_notices",
  "e_procurement_list_open_tenders",
  "e_procurement_list_recent_notices",
  "e_procurement_list_awards",
  "e_procurement_get_notice",
  "e_procurement_run_expert_query",
] as const;

export { BELGIAN_REGIONS };
