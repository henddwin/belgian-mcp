import { describe, expect, it } from "vitest";
import { callJson, connect, makeCodex, mockFetch } from "./helpers.js";
import { CodexApiError, vendorMessage } from "../src/client.js";
import { day, flattenOutline, htmlToText, normalizeArticleNumber, validity } from "../src/tools.js";

const P = "/api";

describe("helpers", () => {
  it("day() trims times and treats the .NET default 0001-01-01 as no date", () => {
    expect(day("2026-12-11T00:00:00")).toBe("2026-12-11");
    expect(day("2026-12-11T00:00:00Z")).toBe("2026-12-11");
    expect(day("0001-01-01T00:00:00Z")).toBeNull();
    expect(day(null)).toBeNull();
  });

  it("validity() hides legacy magic dates behind the condition in words", () => {
    expect(validity("2999-12-31T00:00:00", "DateToBeDeterminedByFlemishGovernment")).toEqual({
      date: null,
      condition: "Datum te bepalen door de Vlaamse Regering",
    });
    expect(validity("2014-01-01T00:00:00", "SpecifiedDate")).toEqual({ date: "2014-01-01", condition: null });
  });

  it("htmlToText keeps paragraphs and line breaks, decodes entities, collapses spaces", () => {
    expect(htmlToText("<p>§ 1. Tarief 3,97&nbsp;%.<br>\n<br>\n1°   een&amp;ander;</p>")).toBe("§ 1. Tarief 3,97 %.\n\n1° een&ander;");
  });

  it("normalizeArticleNumber adds the trailing dot and strips 'art.'", () => {
    expect(normalizeArticleNumber("2.1.4.0.1")).toBe("2.1.4.0.1.");
    expect(normalizeArticleNumber("Art. 12.")).toBe("12.");
    expect(normalizeArticleNumber("artikel 6.3/1")).toBe("6.3/1.");
  });

  it("vendorMessage reads the three error body shapes", () => {
    expect(vendorMessage('"Article was not found."')).toBe("Article was not found.");
    expect(vendorMessage('{"Message":"The request is invalid."}')).toBe("The request is invalid.");
    expect(vendorMessage("")).toBe("");
  });

  it("flattenOutline picks the chapter version valid on the date", async () => {
    const tree = JSON.parse((await import("node:fs")).readFileSync(new URL("./fixtures/structure.json", import.meta.url), "utf8"));
    const old = flattenOutline(tree, "2015-06-01").find((r) => r.id === 9200004);
    const now = flattenOutline(tree, "2026-12-24").find((r) => r.id === 9200004);
    expect(old?.title).toBe("Afdeling 4 Oude tarieven");
    expect(now?.title).toBe("Afdeling 4 Tarieven");
  });
});

describe("tools", () => {
  it("search_legislation calls Zoeken and normalizes results", async () => {
    const m = mockFetch({ [`GET ${P}/WetgevingDocument/Zoeken`]: "search" });
    const c = await connect(makeCodex(m.impl));
    const r = await callJson(c, "vlaamse_codex_search_legislation", { query: "lokale heffingen", take: 2 });
    expect(r.isError).toBe(false);
    expect(m.requests[0].url.searchParams.get("zoekTerm")).toBe("lokale heffingen");
    expect(m.requests[0].url.searchParams.get("take")).toBe("2");
    expect(r.data.documentsFound).toBe(2);
    expect(r.data.results[0]).toMatchObject({ documentId: 9000002, date: "2026-11-13", gazetteDate: "2026-12-11", matchingArticleVersionIds: [9500010] });
    expect(r.data.results[1].gazetteDate).toBeNull();
  });

  it("search_legislation_advanced posts a documented SearchInput body", async () => {
    const m = mockFetch({ [`POST ${P}/WetgevingDocument/GeavanceerdZoeken`]: "search" });
    const c = await connect(makeCodex(m.impl));
    const r = await callJson(c, "vlaamse_codex_search_legislation_advanced", {
      title: "Voorbeeldcodex",
      documentTypeId: 1000001,
      dateFrom: "2025-01-01",
      onlyValid: true,
      keywordIds: [9100001],
    });
    expect(r.isError).toBe(false);
    expect(m.requests[0].body).toEqual({
      Opschrift: "Voorbeeldcodex",
      WetgevingDocumentTypeId: 1000001,
      DatumVan: "2025-01-01T00:00:00",
      EnkelGeldigeTeksten: true,
      TrefwoordIds: [9100001],
    });
  });

  it("search_legislation_advanced refuses an empty filter without calling the API", async () => {
    const m = mockFetch({});
    const c = await connect(makeCodex(m.impl));
    const r = await callJson(c, "vlaamse_codex_search_legislation_advanced", {});
    expect(r.isError).toBe(true);
    expect(m.requests).toHaveLength(0);
  });

  it("get_document by numac uses the v2 numac endpoint and adds keywords", async () => {
    const m = mockFetch({
      [`GET ${P}/v2/WetgevingDocument/numac/2099000001`]: "document",
      [`GET ${P}/WetgevingDocument/9000001/Trefwoorden`]: "keywords-of-document",
    });
    const c = await connect(makeCodex(m.impl));
    const r = await callJson(c, "vlaamse_codex_get_document", { numac: 2099000001 });
    expect(r.isError).toBe(false);
    expect(r.data).toMatchObject({
      documentId: 9000001,
      type: "Decreet",
      numac: 2099000001,
      validFrom: "2014-01-01",
      validUntil: null,
      gazettePage: 101516,
      comment: null,
    });
    expect(r.data.keywords).toEqual([
      { id: 9100001, name: "fiscaliteit" },
      { id: 9100002, name: "voorbeeldheffing" },
    ]);
  });

  it("get_document shows a 'to be determined' entry into force in words", async () => {
    const m = mockFetch({ [`GET ${P}/v2/WetgevingDocument/9000002`]: "document-pending" });
    const c = await connect(makeCodex(m.impl));
    const r = await callJson(c, "vlaamse_codex_get_document", { documentId: 9000002, includeKeywords: false });
    expect(r.data.validFrom).toBeNull();
    expect(r.data.validFromCondition).toBe("Datum te bepalen door de Vlaamse Regering");
    expect(r.data.gazetteDate).toBeNull();
    expect(r.data.remarks).toEqual(["Nog niet in werking."]);
  });

  it("get_document needs exactly one of documentId or numac", async () => {
    const c = await connect(makeCodex(mockFetch({}).impl));
    expect((await callJson(c, "vlaamse_codex_get_document", {})).isError).toBe(true);
    expect((await callJson(c, "vlaamse_codex_get_document", { documentId: 1, numac: 2 })).isError).toBe(true);
  });

  it("get_document_outline flattens and filters", async () => {
    const m = mockFetch({ [`GET ${P}/v2/WetgevingDocument/9000001/Structuur`]: "structure" });
    const c = await connect(makeCodex(m.impl));
    const all = await callJson(c, "vlaamse_codex_get_document_outline", { documentId: 9000001, date: "2026-12-24" });
    expect(m.requests[0].url.searchParams.get("includeArtikelen")).toBe("true");
    expect(m.requests[0].url.searchParams.get("datum")).toBe("2026-12-24");
    expect(all.data.total).toBe(8);
    expect(all.data.rows[0]).toMatchObject({ depth: 0, kind: "chapter", title: "TITEL 1 Inleidende bepalingen" });
    expect(all.data.rows[2]).toMatchObject({ depth: 2, kind: "article", id: 9300001, title: "1.1.0.0.1." });

    const tar = await callJson(c, "vlaamse_codex_get_document_outline", { documentId: 9000001, date: "2026-12-24", titleContains: "tarieven" });
    expect(tar.data.rows.map((r: any) => r.id)).toEqual([9200004, 9300003, 9300004]);

    const pre = await callJson(c, "vlaamse_codex_get_document_outline", { documentId: 9000001, articlePrefix: "2.1.4.0.2" });
    expect(pre.data.rows.map((r: any) => r.id)).toEqual([9300004]);
  });

  it("find_article sends the number with a trailing dot", async () => {
    const m = mockFetch({ [`GET ${P}/v2/WetgevingArtikel/artikelIdEnDocumentId`]: "find-article" });
    const c = await connect(makeCodex(m.impl));
    const r = await callJson(c, "vlaamse_codex_find_article", { numac: 2099000001, articleNumber: "2.1.4.0.1", date: "2020-06-01" });
    expect(m.requests[0].url.searchParams.get("artikelNummer")).toBe("2.1.4.0.1.");
    expect(m.requests[0].url.searchParams.get("numac")).toBe("2099000001");
    expect(m.requests[0].url.searchParams.get("datum")).toBe("2020-06-01");
    expect(r.data.matches[0]).toEqual({
      articleId: 9300003,
      documentId: 9000001,
      articleNumber: "2.1.4.0.1.",
      breadcrumbs: ["houdende de Voorbeeldcodex", "TITEL 2 Belastingheffing", "Afdeling 4 Tarieven"],
    });
  });

  it("find_article surfaces the API's 404 message", async () => {
    const m = mockFetch({ [`GET ${P}/v2/WetgevingArtikel/artikelIdEnDocumentId`]: { status: 404, fixture: "error-not-found" } });
    const c = await connect(makeCodex(m.impl));
    const r = await callJson(c, "vlaamse_codex_find_article", { numac: 2099000001, articleNumber: "1" });
    expect(r.isError).toBe(true);
    expect(r.data.error).toContain("HTTP 404");
    expect(r.data.error).toContain("Article '1' was not found");
  });

  it("get_article_text by article id and date reads the dated version as plain text", async () => {
    const m = mockFetch({ [`GET ${P}/WetgevingArtikel/9300003/Versies/2020-06-01`]: "article-version" });
    const c = await connect(makeCodex(m.impl));
    const r = await callJson(c, "vlaamse_codex_get_article_text", { articleId: 9300003, date: "2020-06-01" });
    expect(r.isError).toBe(false);
    expect(r.data).toMatchObject({ articleVersionId: 9400003, articleNumber: "2.1.4.0.1.", validFrom: "2020-01-01", validUntil: "2020-12-31", asOf: "2020-06-01" });
    expect(r.data.text).toBe(
      "§ 1. Het tarief van de voorbeeldheffing bedraagt 3,97 %.\n\n§ 2. In afwijking van paragraaf 1 bedraagt het tarief 2,54 % voor :\n1° de eigendommen van een fictieve vereniging;\n2° ...;",
    );
  });

  it("get_article_text by version id can return HTML", async () => {
    const m = mockFetch({ [`GET ${P}/WetgevingArtikelVersie/9400003`]: "article-version" });
    const c = await connect(makeCodex(m.impl));
    const r = await callJson(c, "vlaamse_codex_get_article_text", { articleVersionId: 9400003, format: "html" });
    expect(r.data.text).toContain("<br>");
    expect(r.data.asOf).toBeNull();
  });

  it("get_article_text rejects ambiguous input", async () => {
    const c = await connect(makeCodex(mockFetch({}).impl));
    expect((await callJson(c, "vlaamse_codex_get_article_text", {})).isError).toBe(true);
    expect((await callJson(c, "vlaamse_codex_get_article_text", { articleVersionId: 1, date: "2020-01-01" })).isError).toBe(true);
  });

  it("list_article_versions maps periods and conditions", async () => {
    const m = mockFetch({ [`GET ${P}/WetgevingArtikel/9300003/Versies`]: "article-versions" });
    const c = await connect(makeCodex(m.impl));
    const r = await callJson(c, "vlaamse_codex_list_article_versions", { articleId: 9300003 });
    expect(r.data.total).toBe(3);
    expect(r.data.versions[2]).toMatchObject({ versionId: 9400004, validFrom: "2021-01-01", validUntil: null, validUntilCondition: "Datum te bepalen door de minister" });
  });

  it("list_article_amendments combines article and document relations", async () => {
    const m = mockFetch({
      [`GET ${P}/WetgevingArtikelVersie/9400003/ArtikelversieRelaties`]: "article-version-relations",
      [`GET ${P}/WetgevingArtikelVersie/9400003/DocumentRelaties`]: "empty-list",
    });
    const c = await connect(makeCodex(m.impl));
    const r = await callJson(c, "vlaamse_codex_list_article_amendments", { articleVersionId: 9400003 });
    expect(r.data.articleRelations[0]).toMatchObject({ relationType: "Gewijzigd bij", documentId: 9000901, articleNumber: "3.", inherited: true, gazetteDate: "2019-12-31" });
    expect(r.data.documentRelations).toEqual([]);
  });

  it("list_document_versions", async () => {
    const m = mockFetch({ [`GET ${P}/WetgevingDocument/9000001/Versies`]: "document-versions" });
    const c = await connect(makeCodex(m.impl));
    const r = await callJson(c, "vlaamse_codex_list_document_versions", { documentId: 9000001 });
    expect(r.data.versions[0]).toMatchObject({ versionId: 9700001, validFrom: null });
  });

  it("list_document_relations filters on relation type", async () => {
    const m = mockFetch({ [`GET ${P}/WetgevingDocument/9000001/DocumentRelaties`]: "document-relations" });
    const c = await connect(makeCodex(m.impl));
    const r = await callJson(c, "vlaamse_codex_list_document_relations", { documentId: 9000001, relationType: "gewijzigd bij" });
    expect(r.data.total).toBe(3);
    expect(r.data.relations).toHaveLength(1);
    expect(r.data.relations[0]).toMatchObject({ documentId: 9000011, relationTypeId: 6 });
  });

  it("list_document_links returns external links and errata", async () => {
    const m = mockFetch({
      [`GET ${P}/WetgevingDocument/9000001/ExterneLinks`]: "external-links",
      [`GET ${P}/WetgevingDocument/9000001/Errata`]: "errata",
    });
    const c = await connect(makeCodex(m.impl));
    const r = await callJson(c, "vlaamse_codex_list_document_links", { documentId: 9000001 });
    expect(r.data.externalLinks[0].type).toBe("Grondwettelijk hof");
    expect(r.data.errata[0]).toEqual({ id: 9910001, gazetteDate: "2014-02-03", gazettePage: "8001" });
  });

  it("list_documents_by_date builds the year/month/day path", async () => {
    const m = mockFetch({ [`GET ${P}/WetgevingDocument/Datum/2013/12/13`]: "documents" });
    const c = await connect(makeCodex(m.impl));
    const r = await callJson(c, "vlaamse_codex_list_documents_by_date", { year: 2013, month: 12, day: 13, changedSince: "2026-01-01" });
    expect(m.requests[0].url.searchParams.get("gewijzigdSinds")).toBe("2026-01-01");
    expect(r.data.total).toBe(2);
    expect(r.data.documents[0]).toMatchObject({ documentId: 9000001, type: "Decreet", date: "2013-12-13" });
    expect((await callJson(c, "vlaamse_codex_list_documents_by_date", { year: 2013, day: 13 })).isError).toBe(true);
  });

  it("list_changed_documents passes gewijzigdSinds", async () => {
    const m = mockFetch({ [`GET ${P}/WetgevingDocument`]: "documents" });
    const c = await connect(makeCodex(m.impl));
    await callJson(c, "vlaamse_codex_list_changed_documents", { since: "2026-12-20" });
    expect(m.requests[0].url.searchParams.get("gewijzigdSinds")).toBe("2026-12-20");
  });

  it("refuses impossible dates without calling the API (the API would silently ignore them)", async () => {
    const m = mockFetch({});
    const c = await connect(makeCodex(m.impl));
    const changed = await callJson(c, "vlaamse_codex_list_changed_documents", { since: "2026-02-30" });
    expect(changed.isError).toBe(true);
    const outline = await callJson(c, "vlaamse_codex_get_document_outline", { documentId: 9000001, date: "2026-13-01" });
    expect(outline.isError).toBe(true);
    expect(m.requests).toHaveLength(0);
  });

  it("list_document_types pages until all types are in", async () => {
    const m = mockFetch({
      [`GET ${P}/WetgevingDocumentType`]: (u) => (u.searchParams.get("skip") === "0" ? "document-types-page1" : "document-types-page2"),
    });
    const c = await connect(makeCodex(m.impl));
    const r = await callJson(c, "vlaamse_codex_list_document_types");
    expect(r.data.total).toBe(3);
    expect(r.data.types[2]).toEqual({ id: 1000007, name: "Omzendbrief", code: "W", abbreviation: "Omz." });
  });

  it("list_documents_of_type, search_keywords, list_keyword_documents", async () => {
    const m = mockFetch({
      [`GET ${P}/WetgevingDocumentType/1000007/WetgevingDocumenten`]: "documents",
      [`GET ${P}/Trefwoord/BegintMet/belas`]: "keywords",
      [`GET ${P}/Trefwoord/9100010/WetgevingDocumenten`]: "documents",
    });
    const c = await connect(makeCodex(m.impl));
    expect((await callJson(c, "vlaamse_codex_list_documents_of_type", { documentTypeId: 1000007 })).data.total).toBe(2);
    const k = await callJson(c, "vlaamse_codex_search_keywords", { value: "belas", match: "startsWith" });
    expect(k.data.keywords[0]).toEqual({ id: 9100010, name: "belasting" });
    expect((await callJson(c, "vlaamse_codex_list_keyword_documents", { keywordId: 9100010 })).data.documents).toHaveLength(2);
  });

  it("get_updated_until reads the bare date string", async () => {
    const m = mockFetch({ [`GET ${P}/WetgevingDocument/BijgewerktTot`]: "updated-until" });
    const c = await connect(makeCodex(m.impl));
    const r = await callJson(c, "vlaamse_codex_get_updated_until");
    expect(r.data.updatedUntil).toBe("2026-12-23");
  });
});

describe("client", () => {
  it("surfaces 400 with the vendor message and 404 with an empty body", async () => {
    const m = mockFetch({
      [`GET ${P}/WetgevingArtikel/9300003/Versies`]: { status: 400, fixture: "error-bad-request" },
      [`GET ${P}/WetgevingArtikel/9300004/Versies`]: { status: 404, raw: "" },
    });
    const codex = makeCodex(m.impl);
    await expect(codex.get("/api/WetgevingArtikel/9300003/Versies")).rejects.toThrow(/HTTP 400 .*The request is invalid\./);
    const e = await codex.get("/api/WetgevingArtikel/9300004/Versies").catch((x) => x);
    expect(e).toBeInstanceOf(CodexApiError);
    expect(e.status).toBe(404);
    expect(e.message).toContain("empty body");
  });

  it("refuses POST paths outside the allowlist", async () => {
    const m = mockFetch({});
    const codex = makeCodex(m.impl);
    await expect(codex.post("/api/WetgevingDocument", [1])).rejects.toThrow(/allowlist/);
    expect(m.requests).toHaveLength(0);
  });

  it("caches identical GETs when cacheSeconds > 0", async () => {
    const m = mockFetch({ [`GET ${P}/WetgevingDocument/BijgewerktTot`]: "updated-until" });
    const codex = makeCodex(m.impl, { cacheSeconds: 60 });
    await codex.get("/api/WetgevingDocument/BijgewerktTot");
    await codex.get("/api/WetgevingDocument/BijgewerktTot");
    expect(m.requests).toHaveLength(1);
  });

  it("reports network failures clearly", async () => {
    const codex = makeCodex((async () => {
      throw new Error("ECONNREFUSED");
    }) as unknown as typeof fetch);
    await expect(codex.get("/api/WetgevingDocument/BijgewerktTot")).rejects.toThrow(/Could not reach the Vlaamse Codex API.*ECONNREFUSED/);
  });
});
