import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { CodexClient, configFromEnv } from "./client.js";

export const SERVER_INFO = { name: "belgian-mcp-vlaamse-codex", version: "0.1.0" };

export const INSTRUCTIONS =
  "Read-only access to the Vlaamse Codex, the Flemish government's database of legislation that applies in Flanders " +
  "(an unofficial consolidation of the acts of all Flemish lawmakers since 1959: decrees, Flemish Government decisions, ministerial decisions, " +
  "circulars; acts of other lawmakers, such as federal laws, only where Flemish texts ratified or changed them or they set basic rules for Flanders). " +
  "Texts are in Dutch. Search with Dutch terms. " +
  "Typical flow: vlaamse_codex_search_legislation (or _advanced) to find a document id, vlaamse_codex_get_document_outline to see its " +
  "chapters and article ids, then vlaamse_codex_get_article_text with a date to read the article as it was valid on that day. " +
  "If the user cites an article number of a known act (for example Vlaamse Codex Fiscaliteit art. 2.1.4.0.1), get the act's numac with " +
  "vlaamse_codex_get_document and use vlaamse_codex_find_article. " +
  "This is a legal information source, not legal advice; the official text is the one in the Belgisch Staatsblad.";

let shared: CodexClient | null = null;
export function sharedCodexClient(): CodexClient {
  if (!shared) shared = new CodexClient(configFromEnv());
  return shared;
}

export function createServer(codex: CodexClient = sharedCodexClient()): McpServer {
  const server = new McpServer(SERVER_INFO, { instructions: INSTRUCTIONS });
  registerTools(server, codex);
  return server;
}

// ---------- helpers ----------

const READ_ONLY = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true } as const;

function ok(data: unknown) {
  return { content: [{ type: "text" as const, text: JSON.stringify(data, null, 1) }] };
}
function fail(e: unknown) {
  const message = e instanceof Error ? e.message : String(e);
  return { content: [{ type: "text" as const, text: JSON.stringify({ error: message }) }], isError: true };
}

export function today(): string {
  return new Date().toISOString().slice(0, 10);
}

/**
 * "2026-12-11T00:00:00" -> "2026-12-11". The API uses "0001-01-01T00:00:00" (the .NET default) where a date is
 * not filled in, for example BSDatum of a text not yet published in the Belgisch Staatsblad; that becomes null.
 */
export function day(v: unknown): string | null {
  if (typeof v !== "string" || !v) return null;
  const d = v.slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d) || d.startsWith("0001-")) return null;
  return d;
}

/** StartDatumConditie / EindDatumConditie values, from the release notes (najaar 2024). */
export const DATE_CONDITIONS: Record<string, string> = {
  SpecifiedDate: "Specified date",
  DateToBeDeterminedByFlemishGovernment: "Datum te bepalen door de Vlaamse Regering",
  DateToBeDeterminedByMinister: "Datum te bepalen door de minister",
  DateDependentOnExternalEvent: "Datum afhankelijk van externe gebeurtenis",
  TenDaysAfterPublicationInBelgianOfficialGazette: "Tien dagen na publicatie in het Belgisch Staatsblad",
  TenDaysAfterPublicationModifiedVersionInBelgianOfficialGazette:
    "Tien dagen na publicatie van de wijzigende tekst in het Belgisch Staatsblad",
  DateOfPublicationInBelgianOfficialGazette: "Datum van publicatie in het Belgisch Staatsblad",
  DateOfPublicationModifiedVersionInBelgianOfficialGazette:
    "Datum van publicatie van de wijzigende tekst in het Belgisch Staatsblad",
  DateToBeDeterminedByKing: "Datum te bepalen door de Koning",
};

/**
 * A start or end date with its condition. When the condition is not SpecifiedDate the date field may still hold a
 * legacy "magic date" (such as 2999-12-31) for backward compatibility; the release notes say so. We then return
 * date null and the condition in words, so an agent never reads 2999-12-31 as a real date.
 */
export function validity(date: unknown, condition: unknown) {
  const c = typeof condition === "string" && condition ? condition : "SpecifiedDate";
  if (c === "SpecifiedDate") return { date: day(date), condition: null as string | null };
  return { date: null, condition: DATE_CONDITIONS[c] ?? c };
}

function period(x: any, startKey = "StartDatum", endKey = "EindDatum") {
  const s = validity(x?.[startKey], x?.StartDatumConditie);
  const e = validity(x?.[endKey], x?.EindDatumConditie);
  return { validFrom: s.date, validFromCondition: s.condition, validUntil: e.date, validUntilCondition: e.condition };
}

const ENTITIES: Record<string, string> = { nbsp: " ", amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", euro: "€", sect: "§", deg: "°" };

/** Article texts come as HTML fragments (<p>, <br>, tables). Plain text for reading and quoting. */
export function htmlToText(html: unknown): string {
  if (typeof html !== "string") return "";
  return html
    .replace(/\r/g, "")
    // The API writes "<br>\n"; count that as one line break, not two.
    .replace(/<\s*br\s*\/?>\n?/gi, "\n")
    .replace(/<\/(p|div|li|tr|h[1-6])\s*>\n?/gi, "\n")
    .replace(/<\/t[dh]\s*>/gi, "\t")
    .replace(/<[^>]+>/g, "")
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&([a-z]+);/gi, (m, n) => ENTITIES[n.toLowerCase()] ?? m)
    .split("\n")
    .map((l) => l.replace(/[ \t ]+/g, " ").trim())
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

const clean = (s: unknown) => (typeof s === "string" ? s.replace(/\s+/g, " ").trim() || null : null);

export const PUBLIC_SITE = "https://codex.vlaanderen.be";

// ---------- normalizers ----------

export function normalizeSearchResult(r: any) {
  return {
    documentsFound: r?.GevondenDocumenten ?? null,
    articlesFound: r?.GevondenArtikelen ?? null,
    skip: r?.Skip ?? null,
    results: (r?.ResultatenLijst ?? []).map((x: any) => ({
      documentId: x.Id,
      title: clean(x.Opschrift),
      date: day(x.Datum),
      gazetteDate: day(x.BSDatum),
      hasContent: Boolean(x.HeeftInhoud),
      matchingArticleVersionIds: Array.isArray(x.Versies) ? x.Versies : [],
    })),
  };
}

export function normalizeDocumentList(r: any) {
  return {
    total: r?.TotaalAantal ?? null,
    documents: (r?.ResultatenLijst ?? []).map((x: any) => ({
      documentId: x.Id,
      type: x.WetgevingDocumentType ?? null,
      date: day(x.Datum),
      title: clean(x.Opschrift),
      hasContent: Boolean(x.HeeftInhoud),
    })),
  };
}

export function normalizeDocument(d: any) {
  return {
    documentId: d.Id,
    type: d.WetgevingDocumentType ?? null,
    date: day(d.Datum),
    title: clean(d.Opschrift),
    numac: d.Numac ?? null,
    gazetteDate: day(d.BSDatum),
    gazettePage: d.BSPagina || null,
    ...period(d),
    isFederal: Boolean(d.IsFederaal),
    royalDecreeNumber: d.KbNummer || null,
    hasContent: Boolean(d.HeeftInhoud),
    comment: clean(d.Commentaar),
    remarks: Array.isArray(d.Opmerkingen) ? d.Opmerkingen.map(clean).filter(Boolean) : [],
  };
}

export interface OutlineRow {
  depth: number;
  kind: "chapter" | "article";
  /** WetgevingHoofdstuk id for chapters, WetgevingArtikel id for articles. */
  id: number;
  title: string | null;
  articleType?: string | null;
  chapterVersionId?: number | null;
  validFrom?: string | null;
  validUntil?: string | null;
}

/** Pick the chapter version valid on `date`; else the one with the latest start date (same rule the API uses). */
export function pickVersion(versions: any[], date: string): any | null {
  if (!versions?.length) return null;
  const valid = versions.find((v) => {
    const s = day(v.StartDatum);
    const e = day(v.EindDatum);
    return (!s || s <= date) && (!e || e >= date);
  });
  if (valid) return valid;
  return [...versions].sort((a, b) => String(day(b.StartDatum) ?? "").localeCompare(String(day(a.StartDatum) ?? "")))[0];
}

export function flattenOutline(tree: any, date: string): OutlineRow[] {
  const rows: OutlineRow[] = [];
  const walk = (items: any[], depth: number) => {
    for (const it of items ?? []) {
      if (it.ItemType === "A") {
        rows.push({ depth, kind: "article", id: it.Id, title: clean(it.Titel), articleType: it.ArtikelType || null });
      } else if (it.ItemType === "H") {
        const v = pickVersion(it.Versions ?? [], date);
        const p = v ? period(v) : null;
        rows.push({
          depth,
          kind: "chapter",
          id: it.Id,
          title: clean(it.Titel) ?? clean(v?.Titel),
          chapterVersionId: v?.Id ?? null,
          validFrom: p?.validFrom ?? null,
          validUntil: p?.validUntil ?? null,
        });
      }
      walk(it.Items ?? [], depth + 1);
    }
  };
  walk(tree?.Items ?? [], 0);
  return rows;
}

export function normalizeArticleVersion(v: any, format: "text" | "html" = "text") {
  return {
    articleVersionId: v.Id,
    articleNumber: v.ArtikelNummer ?? null,
    articleType: v.ArtikelType || null,
    ...period(v),
    text: format === "html" ? (v.Tekst ?? "") : htmlToText(v.Tekst),
    comment: clean(htmlToText(v.Commentaar)),
  };
}

function normalizeVersionListItem(v: any) {
  return { versionId: v.Id, articleNumber: v.ArtikelNummer ?? undefined, articleType: v.ArtikelType || undefined, ...period(v) };
}

function normalizeDocRelation(x: any) {
  return {
    relationType: x.RelatieType ?? null,
    relationTypeId: x.RelatieTypeId ?? null,
    documentId: x.WetgevingDocumentId ?? null,
    type: x.WetgevingDocumentType ?? null,
    date: day(x.Datum),
    title: clean(x.Opschrift),
    gazetteDate: day(x.BSDatum),
    gazettePage: x.BSPagina || null,
  };
}

function normalizeArticleRelation(x: any) {
  return {
    relationType: x.RelatieType ?? null,
    documentId: x.WetgevingDocumentId ?? null,
    documentType: x.WetgevingDocumentType ?? null,
    documentDate: day(x.Datum),
    documentTitle: clean(x.Opschrift),
    gazetteDate: day(x.BSDatum),
    articleId: x.WetgevingArtikelId ?? null,
    articleVersionId: x.WetgevingArtikelVersieId ?? null,
    articleNumber: x.ArtikelNummer ?? null,
    inherited: typeof x.Geerfd === "boolean" ? x.Geerfd : null,
  };
}

// ---------- schemas ----------

/** True for a real calendar date in YYYY-MM-DD (2026-02-30 is false). */
export function isRealDate(v: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const d = new Date(`${v}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
}

// The live API silently ignores an impossible gewijzigdSinds or Structuur datum (2026-02-30) and then answers as if no
// date was given (every document, or today's structure). So impossible dates are refused here instead.
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD").refine(isRealDate, "Use a real calendar date as YYYY-MM-DD");
const id = z.number().int().positive();
const skip = z.number().int().min(0).default(0).describe("Number of results to skip (paging). Default 0.");
const take = (def: number, max: number) =>
  z.number().int().min(1).max(max).default(def).describe(`Number of results to return, 1 to ${max}. Default ${def}.`);

/** The article numbers in the Codex end with a dot ("2.1.4.0.1."). Users usually type them without. */
export function normalizeArticleNumber(n: string): string {
  const t = n.trim().replace(/^(art(ikel)?\.?\s*)/i, "").trim();
  return t.endsWith(".") ? t : `${t}.`;
}

export function registerTools(server: McpServer, codex: CodexClient) {
  const reg = server.registerTool.bind(server) as (name: string, config: any, cb: any) => unknown;

  // 1. Simple search
  reg(
    "vlaamse_codex_search_legislation",
    {
      title: "Search Flemish legislation",
      description:
        "Full-text search over the Vlaamse Codex. Returns matching documents (id, title, date, Belgisch Staatsblad date) with the " +
        "number of documents and articles found, and for each document the ids of the article versions that matched, newest first (observed order; the docs state none). " +
        "Use Dutch search terms (for example 'onroerende voorheffing', 'erfbelasting', 'Vlaamse Codex Fiscaliteit'). " +
        "Use this first when the user describes a topic; use vlaamse_codex_search_legislation_advanced to filter by type or date.",
      inputSchema: {
        query: z.string().min(1).describe("Search term(s), in Dutch."),
        skip,
        take: take(25, 100),
      },
      annotations: READ_ONLY,
    },
    async ({ query, skip, take }: { query: string; skip: number; take: number }) => {
      try {
        const r = await codex.get("/api/WetgevingDocument/Zoeken", { zoekTerm: query, skip, take });
        return ok({ query, ...normalizeSearchResult(r) });
      } catch (e) {
        return fail(e);
      }
    },
  );

  // 2. Advanced search
  reg(
    "vlaamse_codex_search_legislation_advanced",
    {
      title: "Advanced search in Flemish legislation",
      description:
        "Search the Vlaamse Codex with filters: words in the title, words in the text, document type (id from " +
        "vlaamse_codex_list_document_types, e.g. Decreet), signing date range, Belgisch Staatsblad publication date range, " +
        "keyword ids (from vlaamse_codex_search_keywords), and only texts that are still in force. Returns the same shape as " +
        "vlaamse_codex_search_legislation. Use it for questions like 'which decrees changed the Vlaamse Codex Fiscaliteit in 2025'.",
      inputSchema: {
        title: z.string().optional().describe("Words that must appear in the title (Opschrift)."),
        text: z.string().optional().describe("Words that must appear in the text (Tekst)."),
        documentTypeId: id.optional().describe("Document type id, from vlaamse_codex_list_document_types."),
        dateFrom: isoDate.optional().describe("Document date from (YYYY-MM-DD)."),
        dateTo: isoDate.optional().describe("Document date until (YYYY-MM-DD)."),
        gazetteDateFrom: isoDate.optional().describe("Belgisch Staatsblad publication date from (YYYY-MM-DD)."),
        gazetteDateTo: isoDate.optional().describe("Belgisch Staatsblad publication date until (YYYY-MM-DD)."),
        onlyValid: z.boolean().optional().describe("Only texts that are currently valid (EnkelGeldigeTeksten)."),
        keywordIds: z.array(id).max(20).optional().describe("Keyword (trefwoord) ids."),
        skip,
        take: take(25, 100),
      },
      annotations: READ_ONLY,
    },
    async (a: any) => {
      try {
        const dt = (d?: string) => (d ? `${d}T00:00:00` : undefined);
        const body: Record<string, unknown> = {
          Opschrift: a.title,
          Tekst: a.text,
          WetgevingDocumentTypeId: a.documentTypeId,
          DatumVan: dt(a.dateFrom),
          DatumTot: dt(a.dateTo),
          BSDatumVan: dt(a.gazetteDateFrom),
          BSDatumTot: dt(a.gazetteDateTo),
          EnkelGeldigeTeksten: a.onlyValid,
          TrefwoordIds: a.keywordIds,
        };
        for (const k of Object.keys(body)) if (body[k] === undefined) delete body[k];
        if (Object.keys(body).length === 0) {
          return fail(new Error("Give at least one filter (title, text, documentTypeId, a date, onlyValid or keywordIds)."));
        }
        const r = await codex.post("/api/WetgevingDocument/GeavanceerdZoeken", body, { skip: a.skip, take: a.take });
        return ok({ filters: body, ...normalizeSearchResult(r) });
      } catch (e) {
        return fail(e);
      }
    },
  );

  // 3. Document detail
  reg(
    "vlaamse_codex_get_document",
    {
      title: "Get a legislative document",
      description:
        "One document of the Vlaamse Codex by its Codex id or by its numac (the Belgisch Staatsblad number): type, date, title, numac, " +
        "Staatsblad date and page, entry into force and end date (with the condition in words when the date is 'to be determined'), " +
        "whether it is federal, remarks, and its keywords. Use it to check whether an act is in force and to get the numac for " +
        "vlaamse_codex_find_article.",
      inputSchema: {
        documentId: id.optional().describe("Codex document id (WetgevingDocument id)."),
        numac: id.optional().describe("Numac of the act, e.g. from the Belgisch Staatsblad."),
        includeKeywords: z.boolean().default(true).describe("Also fetch the document's keywords (one extra call). Default true."),
      },
      annotations: READ_ONLY,
    },
    async ({ documentId, numac, includeKeywords }: { documentId?: number; numac?: number; includeKeywords: boolean }) => {
      try {
        if ((documentId === undefined) === (numac === undefined)) return fail(new Error("Give exactly one of documentId or numac."));
        const d = await codex.get(documentId !== undefined ? `/api/v2/WetgevingDocument/${documentId}` : `/api/v2/WetgevingDocument/numac/${numac}`);
        const doc = normalizeDocument(d);
        let keywords: { id: number; name: string }[] | undefined;
        if (includeKeywords) {
          const k = await codex.get(`/api/WetgevingDocument/${doc.documentId}/Trefwoorden`, { take: 100 });
          keywords = (k?.ResultatenLijst ?? []).map((x: any) => ({ id: x.Id, name: x.Naam }));
        }
        return ok({ ...doc, keywords });
      } catch (e) {
        return fail(e);
      }
    },
  );

  // 4. Outline
  reg(
    "vlaamse_codex_get_document_outline",
    {
      title: "Table of contents of a document",
      description:
        "The structure of one document as valid on a date: titles, chapters, sections (with their chapter ids) and articles (with their " +
        "article ids and numbers), flattened to rows with a depth. Use it to find the article id you need for vlaamse_codex_get_article_text " +
        "or vlaamse_codex_list_article_versions. Large codes have thousands of rows; filter with titleContains or articlePrefix.",
      inputSchema: {
        documentId: id.describe("Codex document id."),
        date: isoDate.optional().describe("Structure as valid on this date (YYYY-MM-DD). Default today."),
        includeArticles: z.boolean().default(true).describe("Include article rows. Default true."),
        titleContains: z.string().optional().describe("Only chapter rows whose title contains this text (case-insensitive), with their articles."),
        articlePrefix: z.string().optional().describe("Only article rows whose number starts with this, e.g. '2.1.4'."),
        limit: z.number().int().min(1).max(1000).default(300).describe("Maximum rows returned. Default 300."),
      },
      annotations: READ_ONLY,
    },
    async (a: any) => {
      try {
        const date = a.date ?? today();
        const tree = await codex.get(`/api/v2/WetgevingDocument/${a.documentId}/Structuur`, {
          includeArtikelen: a.includeArticles,
          datum: a.date,
        });
        let rows = flattenOutline(tree, date);
        if (a.titleContains) {
          const needle = String(a.titleContains).toLowerCase();
          const keep: OutlineRow[] = [];
          let inside: number | null = null;
          for (const r of rows) {
            if (inside !== null && r.depth <= inside && r.kind === "chapter") inside = null;
            if (r.kind === "chapter" && (r.title ?? "").toLowerCase().includes(needle) && inside === null) inside = r.depth;
            if (inside !== null) keep.push(r);
          }
          rows = keep;
        }
        if (a.articlePrefix) {
          const p = String(a.articlePrefix).trim();
          rows = rows.filter((r) => r.kind === "article" && (r.title ?? "").startsWith(p));
        }
        return ok({
          documentId: a.documentId,
          asOf: date,
          rows: rows.slice(0, a.limit),
          returned: Math.min(rows.length, a.limit),
          total: rows.length,
          truncated: rows.length > a.limit,
        });
      } catch (e) {
        return fail(e);
      }
    },
  );

  // 5. Find article by number
  reg(
    "vlaamse_codex_find_article",
    {
      title: "Find an article by its number",
      description:
        "Turn 'article X of the act with numac N' into Codex ids: returns the article id, the document id and the breadcrumb " +
        "(title, chapter, section) of that article in the version of the act valid on the date. Follow with " +
        "vlaamse_codex_get_article_text. A trailing dot is added to the number if missing, because the Codex stores numbers as '2.1.4.0.1.'.",
      inputSchema: {
        numac: id.describe("Numac of the act (see vlaamse_codex_get_document)."),
        articleNumber: z.string().min(1).describe("Article number as printed, e.g. '2.1.4.0.1' or '12'."),
        date: isoDate.optional().describe("Look in the version of the act valid on this date (YYYY-MM-DD). Default today."),
      },
      annotations: READ_ONLY,
    },
    async ({ numac, articleNumber, date }: { numac: number; articleNumber: string; date?: string }) => {
      try {
        const nr = normalizeArticleNumber(articleNumber);
        const r: any[] = await codex.get("/api/v2/WetgevingArtikel/artikelIdEnDocumentId", { numac, artikelNummer: nr, datum: date });
        return ok({
          numac,
          articleNumber: nr,
          matches: (r ?? []).map((x) => ({
            articleId: x.wetgevingArtikelId,
            documentId: x.wetgevingDocumentId,
            articleNumber: x.artikelNummer,
            breadcrumbs: (x.breadcrumbs ?? []).map(clean).filter(Boolean),
          })),
        });
      } catch (e) {
        return fail(e);
      }
    },
  );

  // 6. Article text
  reg(
    "vlaamse_codex_get_article_text",
    {
      title: "Read an article as valid on a date",
      description:
        "The text of one article as it was (or will be) valid on a given date, as plain text (or the original HTML), with the article " +
        "number and the period this version is valid. Give articleId (+ optional date, default today) or an articleVersionId from " +
        "vlaamse_codex_list_article_versions. Use it to quote the law that applied on a specific day, e.g. the tax rate in 2020.",
      inputSchema: {
        articleId: id.optional().describe("Codex article id (WetgevingArtikel id)."),
        date: isoDate.optional().describe("With articleId: the version valid on this date (YYYY-MM-DD). Default today."),
        articleVersionId: id.optional().describe("A specific article version id instead of articleId + date."),
        format: z.enum(["text", "html"]).default("text").describe("text (default) strips the HTML; html returns it as stored."),
      },
      annotations: READ_ONLY,
    },
    async (a: any) => {
      try {
        if ((a.articleId === undefined) === (a.articleVersionId === undefined)) {
          return fail(new Error("Give exactly one of articleId or articleVersionId."));
        }
        if (a.articleVersionId !== undefined && a.date) return fail(new Error("date only applies with articleId."));
        const v =
          a.articleVersionId !== undefined
            ? await codex.get(`/api/WetgevingArtikelVersie/${a.articleVersionId}`)
            : await codex.get(`/api/WetgevingArtikel/${a.articleId}/Versies/${a.date ?? today()}`);
        return ok({
          articleId: a.articleId ?? null,
          asOf: a.articleVersionId !== undefined ? null : (a.date ?? today()),
          ...normalizeArticleVersion(v, a.format),
        });
      } catch (e) {
        return fail(e);
      }
    },
  );

  // 7. Article versions
  reg(
    "vlaamse_codex_list_article_versions",
    {
      title: "Versions of an article over time",
      description:
        "Every known version of one article with its version id and the period it is valid (from, until, or the condition in words when " +
        "the date is still to be determined). Use it to see when an article changed; read a version with vlaamse_codex_get_article_text.",
      inputSchema: { articleId: id.describe("Codex article id.") },
      annotations: READ_ONLY,
    },
    async ({ articleId }: { articleId: number }) => {
      try {
        const r = await codex.get(`/api/WetgevingArtikel/${articleId}/Versies`);
        return ok({ articleId, total: r?.TotaalAantal ?? null, versions: (r?.ResultatenLijst ?? []).map(normalizeVersionListItem) });
      } catch (e) {
        return fail(e);
      }
    },
  );

  // 8. Article amendments
  reg(
    "vlaamse_codex_list_article_amendments",
    {
      title: "What changed an article version",
      description:
        "For one article version: the articles of other acts that inserted, replaced or changed it (with document, article number and " +
        "relation type such as 'Gewijzigd bij'), plus document-level relations. Use it to answer 'which decree changed this article, and when'.",
      inputSchema: {
        articleVersionId: id.describe("Article version id, from vlaamse_codex_list_article_versions."),
        take: take(50, 200),
      },
      annotations: READ_ONLY,
    },
    async ({ articleVersionId, take }: { articleVersionId: number; take: number }) => {
      try {
        const [art, docs] = await Promise.all([
          codex.get(`/api/WetgevingArtikelVersie/${articleVersionId}/ArtikelversieRelaties`),
          codex.get(`/api/WetgevingArtikelVersie/${articleVersionId}/DocumentRelaties`, { take }),
        ]);
        return ok({
          articleVersionId,
          articleRelations: (art?.ResultatenLijst ?? []).map(normalizeArticleRelation),
          articleRelationsTotal: art?.TotaalAantal ?? null,
          documentRelations: (docs?.ResultatenLijst ?? []).map(normalizeDocRelation),
          documentRelationsTotal: docs?.TotaalAantal ?? null,
        });
      } catch (e) {
        return fail(e);
      }
    },
  );

  // 9. Document versions
  reg(
    "vlaamse_codex_list_document_versions",
    {
      title: "Versions of a document",
      description:
        "Every known version (consolidation) of one document with its version id and validity period. Use it to see how often an act " +
        "was consolidated and which date to pass to the outline or article tools.",
      inputSchema: { documentId: id.describe("Codex document id.") },
      annotations: READ_ONLY,
    },
    async ({ documentId }: { documentId: number }) => {
      try {
        const r = await codex.get(`/api/WetgevingDocument/${documentId}/Versies`);
        return ok({ documentId, total: r?.TotaalAantal ?? null, versions: (r?.ResultatenLijst ?? []).map(normalizeVersionListItem) });
      } catch (e) {
        return fail(e);
      }
    },
  );

  // 10. Document relations
  reg(
    "vlaamse_codex_list_document_relations",
    {
      title: "Acts this document changes or is changed by",
      description:
        "Relations of one document to other acts: the acts it changes ('Wijzigt'), the acts that changed it ('Gewijzigd bij'), and " +
        "'Zie ook' references, each with id, type, date, title and Staatsblad date. relationType filters the fetched page, so keep take " +
        "high enough (total shows how many relations exist). Use it for " +
        "'what has amended this decree' or 'what does this new decree change'.",
      inputSchema: {
        documentId: id.describe("Codex document id."),
        relationType: z.string().optional().describe("Only this relation type, e.g. 'Wijzigt', 'Gewijzigd bij', 'Zie ook' (case-insensitive)."),
        skip,
        take: take(100, 500),
      },
      annotations: READ_ONLY,
    },
    async ({ documentId, relationType, skip, take }: { documentId: number; relationType?: string; skip: number; take: number }) => {
      try {
        const r = await codex.get(`/api/WetgevingDocument/${documentId}/DocumentRelaties`, { skip, take });
        let rel = (r?.ResultatenLijst ?? []).map(normalizeDocRelation);
        if (relationType) rel = rel.filter((x: any) => String(x.relationType ?? "").toLowerCase() === relationType.toLowerCase());
        return ok({ documentId, total: r?.TotaalAantal ?? null, returned: rel.length, relations: rel });
      } catch (e) {
        return fail(e);
      }
    },
  );

  // 11. External links + errata
  reg(
    "vlaamse_codex_list_document_links",
    {
      title: "Court rulings, links and errata of a document",
      description:
        "External links attached to one document (for example Grondwettelijk Hof rulings, parliamentary documents) with their type, and " +
        "the errata published in the Belgisch Staatsblad (date and page). Use it to check whether an act was challenged or corrected.",
      inputSchema: { documentId: id.describe("Codex document id."), take: take(100, 500) },
      annotations: READ_ONLY,
    },
    async ({ documentId, take }: { documentId: number; take: number }) => {
      try {
        const [links, errata] = await Promise.all([
          codex.get(`/api/WetgevingDocument/${documentId}/ExterneLinks`, { take }),
          codex.get(`/api/WetgevingDocument/${documentId}/Errata`, { take }),
        ]);
        return ok({
          documentId,
          externalLinks: (links?.ResultatenLijst ?? []).map((x: any) => ({ type: x.Type ?? null, url: x.Href ?? null })),
          externalLinksTotal: links?.TotaalAantal ?? null,
          errata: (errata?.ResultatenLijst ?? []).map((x: any) => ({ id: x.Id, gazetteDate: day(x.BSDatum), gazettePage: x.BSPagina || null })),
          errataTotal: errata?.TotaalAantal ?? null,
        });
      } catch (e) {
        return fail(e);
      }
    },
  );

  // 12. Documents by date
  reg(
    "vlaamse_codex_list_documents_by_date",
    {
      title: "Legislation signed in a year, month or day",
      description:
        "Documents with a given date (the signing date, not the Staatsblad date): a whole year, a month or one day, optionally only those " +
        "changed in the Codex since a date. Returns id, type, date and title with the total count. Use it for 'what did the Flemish " +
        "Government decide on 13 December 2013'.",
      inputSchema: {
        year: z.number().int().min(1800).max(2100),
        month: z.number().int().min(1).max(12).optional(),
        day: z.number().int().min(1).max(31).optional().describe("Requires month."),
        changedSince: isoDate.optional().describe("Only documents changed in the Codex since this date (gewijzigdSinds)."),
        skip,
        take: take(25, 100),
      },
      annotations: READ_ONLY,
    },
    async (a: any) => {
      try {
        if (a.day !== undefined && a.month === undefined) return fail(new Error("day requires month."));
        const path = ["/api/WetgevingDocument/Datum", a.year, a.month, a.day].filter((x) => x !== undefined).join("/");
        const r = await codex.get(path, { skip: a.skip, take: a.take, gewijzigdSinds: a.changedSince });
        return ok({ year: a.year, month: a.month ?? null, day: a.day ?? null, ...normalizeDocumentList(r) });
      } catch (e) {
        return fail(e);
      }
    },
  );

  // 13. Changed since
  reg(
    "vlaamse_codex_list_changed_documents",
    {
      title: "Documents changed in the Codex since a date",
      description:
        "All documents that were added or changed in the Vlaamse Codex since a date, with id, type, date and title and the total count. " +
        "Use it for a weekly 'what is new or updated' check, then open the interesting ones with vlaamse_codex_get_document.",
      inputSchema: { since: isoDate.describe("Changed since this date (YYYY-MM-DD)."), skip, take: take(25, 100) },
      annotations: READ_ONLY,
    },
    async ({ since, skip, take }: { since: string; skip: number; take: number }) => {
      try {
        const r = await codex.get("/api/WetgevingDocument", { gewijzigdSinds: since, skip, take });
        return ok({ since, ...normalizeDocumentList(r) });
      } catch (e) {
        return fail(e);
      }
    },
  );

  // 14. Document types
  reg(
    "vlaamse_codex_list_document_types",
    {
      title: "Document types",
      description:
        "The kinds of legislation in the Codex (Decreet, Besluit van de Vlaamse Regering, Ministerieel besluit, Wet, Koninklijk Besluit, " +
        "Omzendbrief, ...) with their id, code and abbreviation. Use the id as documentTypeId in the advanced search or " +
        "vlaamse_codex_list_documents_of_type.",
      inputSchema: {},
      annotations: READ_ONLY,
    },
    async () => {
      try {
        // The list is paged; fetch pages until all are in.
        const types: any[] = [];
        let total = Infinity;
        // TotaalAantal has been observed to be larger than the number of rows the API hands out, so stop at the first empty page.
        let apiTotal: number | null = null;
        for (let s = 0; s < total && s < 1000; ) {
          const r = await codex.get("/api/WetgevingDocumentType", { skip: s, take: 100 });
          total = r?.TotaalAantal ?? 0;
          apiTotal = r?.TotaalAantal ?? null;
          const page = r?.ResultatenLijst ?? [];
          types.push(...page);
          if (page.length === 0) break;
          s += page.length;
        }
        return ok({
          total: types.length,
          apiReportedTotal: apiTotal,
          types: types.map((x) => ({ id: x.Id, name: x.Omschrijving ?? null, code: x.Code ?? null, abbreviation: x.Afkorting ?? null })),
        });
      } catch (e) {
        return fail(e);
      }
    },
  );

  // 15. Documents of a type
  reg(
    "vlaamse_codex_list_documents_of_type",
    {
      title: "Documents of one type",
      description:
        "Documents of one type (for example all Omzendbrieven), optionally only those changed in the Codex since a date. Returns id, " +
        "date and title with the total count.",
      inputSchema: {
        documentTypeId: id.describe("Type id from vlaamse_codex_list_document_types."),
        changedSince: isoDate.optional().describe("Only documents changed in the Codex since this date."),
        skip,
        take: take(25, 100),
      },
      annotations: READ_ONLY,
    },
    async ({ documentTypeId, changedSince, skip, take }: { documentTypeId: number; changedSince?: string; skip: number; take: number }) => {
      try {
        const r = await codex.get(`/api/WetgevingDocumentType/${documentTypeId}/WetgevingDocumenten`, { skip, take, gewijzigdSinds: changedSince });
        return ok({ documentTypeId, ...normalizeDocumentList(r) });
      } catch (e) {
        return fail(e);
      }
    },
  );

  // 16. Keywords
  reg(
    "vlaamse_codex_search_keywords",
    {
      title: "Search keywords",
      description:
        "Find Codex keywords (trefwoorden) that contain or start with a word, with their ids. Use the ids in the advanced search or " +
        "vlaamse_codex_list_keyword_documents to find every act tagged with a subject such as 'erfbelasting'.",
      inputSchema: {
        value: z.string().min(1).describe("Word to look for, in Dutch."),
        match: z.enum(["contains", "startsWith"]).default("contains"),
        skip,
        take: take(25, 100),
      },
      annotations: READ_ONLY,
    },
    async ({ value, match, skip, take }: { value: string; match: string; skip: number; take: number }) => {
      try {
        const op = match === "startsWith" ? "BegintMet" : "Bevat";
        const r = await codex.get(`/api/Trefwoord/${op}/${encodeURIComponent(value)}`, { skip, take });
        return ok({
          value,
          match,
          total: r?.TotaalAantal ?? null,
          keywords: (r?.ResultatenLijst ?? []).map((x: any) => ({ id: x.Id, name: x.Naam ?? null })),
        });
      } catch (e) {
        return fail(e);
      }
    },
  );

  // 17. Documents for a keyword
  reg(
    "vlaamse_codex_list_keyword_documents",
    {
      title: "Documents tagged with a keyword",
      description: "Documents tagged with one keyword id (from vlaamse_codex_search_keywords): id, type, date and title with the total count.",
      inputSchema: {
        keywordId: id,
        changedSince: isoDate.optional().describe("Only documents changed in the Codex since this date."),
        skip,
        take: take(25, 100),
      },
      annotations: READ_ONLY,
    },
    async ({ keywordId, changedSince, skip, take }: { keywordId: number; changedSince?: string; skip: number; take: number }) => {
      try {
        const r = await codex.get(`/api/Trefwoord/${keywordId}/WetgevingDocumenten`, { skip, take, gewijzigdSinds: changedSince });
        return ok({ keywordId, ...normalizeDocumentList(r) });
      } catch (e) {
        return fail(e);
      }
    },
  );

  // 18. Updated until
  reg(
    "vlaamse_codex_get_updated_until",
    {
      title: "How current the Codex is",
      description:
        "The date up to which the Vlaamse Codex has been updated. Mention it when answering 'what is the law today', since newer " +
        "Staatsblad publications may not be in the Codex yet. Also a cheap connection test.",
      inputSchema: {},
      annotations: READ_ONLY,
    },
    async () => {
      try {
        // Swagger declares a structure tree here, but the live API answers a bare date string ("2026-12-23T00:00:00").
        const r = await codex.get("/api/WetgevingDocument/BijgewerktTot");
        if (typeof r !== "string") throw new Error(`Unexpected BijgewerktTot answer (expected a date string): ${JSON.stringify(r).slice(0, 200)}`);
        return ok({ updatedUntil: day(r), site: PUBLIC_SITE });
      } catch (e) {
        return fail(e);
      }
    },
  );
}

export const TOOL_NAMES = [
  "vlaamse_codex_search_legislation",
  "vlaamse_codex_search_legislation_advanced",
  "vlaamse_codex_get_document",
  "vlaamse_codex_get_document_outline",
  "vlaamse_codex_find_article",
  "vlaamse_codex_get_article_text",
  "vlaamse_codex_list_article_versions",
  "vlaamse_codex_list_article_amendments",
  "vlaamse_codex_list_document_versions",
  "vlaamse_codex_list_document_relations",
  "vlaamse_codex_list_document_links",
  "vlaamse_codex_list_documents_by_date",
  "vlaamse_codex_list_changed_documents",
  "vlaamse_codex_list_document_types",
  "vlaamse_codex_list_documents_of_type",
  "vlaamse_codex_search_keywords",
  "vlaamse_codex_list_keyword_documents",
  "vlaamse_codex_get_updated_until",
];
