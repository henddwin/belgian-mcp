# Vlaamse Codex for agents

The Vlaamse Codex is the Flemish government's consolidated database of legislation that applies in Flanders. This
server reads it through the public open data API. Everything is read-only and public.

## The data model in plain words

* A **document** (WetgevingDocument) is one act: a decree (Decreet), a Besluit van de Vlaamse Regering (BVR), a
  ministerial decision, a circular (Omzendbrief). Acts of other lawmakers (federal laws, royal decrees, codes such as a
  Wetboek) appear only when a Flemish text ratified or changed them, or when they set basic rules for Flanders (such as
  the rules that divide powers). It has a Codex id, a date (the signing date), a title (Opschrift), and usually a **numac**,
  the number under which the Belgisch Staatsblad published it, plus the Staatsblad date and page.
* A document is split into **chapters** (WetgevingHoofdstuk: titles, chapters, sections, all called hoofdstuk) and
  **articles** (WetgevingArtikel). Chapters and articles have stable ids.
* The text lives on **versions**. Each article has one or more article versions, each valid from a start date to an
  end date. Chapter titles also have versions. Documents have document versions (consolidations).
* **Relations** link acts: "Wijzigt" (this act changes that one), "Gewijzigd bij" (this act was changed by that one),
  "Zie ook". Article versions also carry relations to the articles that inserted or changed them.
* **Keywords** (trefwoorden) tag documents by subject. There is also a theme tree; this server does not expose it
  because many documents have no theme.

## How to answer the usual questions

1. **"What does the law say about X?"** `vlaamse_codex_search_legislation` with Dutch terms. Pick the act (often the
   code itself, such as the Vlaamse Codex Fiscaliteit or the Vlaamse Codex Wonen, rather than a decree that amends it).
   Then `vlaamse_codex_get_document_outline` with `titleContains` to find the section, and
   `vlaamse_codex_get_article_text` for the article.
2. **"What was the rule on a date?"** Always pass `date` to `vlaamse_codex_get_article_text`. Without it you get
   today's version. The answer includes `validFrom` and `validUntil` of that version; mention them.
3. **"Article 2.1.4.0.1 VCF"** Get the act's numac with `vlaamse_codex_get_document` (or from a search), then
   `vlaamse_codex_find_article`.
4. **"What changed, and by which decree?"** `vlaamse_codex_list_article_versions` shows when the article changed;
   `vlaamse_codex_list_article_amendments` on a version shows the amending act and article.
5. **"What is new?"** `vlaamse_codex_list_changed_documents` with a `since` date, and
   `vlaamse_codex_get_updated_until` to say how current the Codex is.

## Belgian specifics

* **Regions and levels.** The Codex holds the acts of all Flemish lawmakers (Vlaams Parlement, Vlaamse Regering,
  Flemish ministers and senior officials) published since 1 January 1959, as an unofficial consolidation. Federal and
  other acts appear only when Flemish texts ratified or changed them, or when they set basic rules for Flanders
  ([codex.vlaanderen.be](https://codex.vlaanderen.be), "Welke informatie vindt u in de Vlaamse Codex?"). Brussels and
  Wallonia have their own regional rules; the Codex does not cover them. A federal act appears with `isFederal: true`.
* **Flemish taxes** live in the Vlaamse Codex Fiscaliteit (VCF, decree of 13 December 2013): onroerende voorheffing,
  registratiebelasting (verkooprecht), erfbelasting, schenkbelasting, verkeersbelasting and more. Its articles use a
  five-part numbering that follows the structure (`2.1.4.0.1` sits in title 2, chapter 1, section 4 "Tarieven" of the
  onroerende voorheffing). VAT, corporate tax and
  personal income tax are federal and are not in the VCF.
* **Numac** is the Belgisch Staatsblad publication number, the most reliable cross-system id for an act. The authentic
  text is the Staatsblad publication; the Codex is a consolidation.
* **Language.** All texts and titles are in Dutch. Search in Dutch ("erfbelasting", not "inheritance tax").
* **Entry into force.** Dates are sometimes not fixed in the act itself ("Datum te bepalen door de Vlaamse Regering",
  "Tien dagen na publicatie in het Belgisch Staatsblad"). The server then returns the date as `null` and the
  condition in words in `validFromCondition` or `validUntilCondition`. Never present such an act as in force on a
  specific date without checking.

## Limits and caching

* No API key, no documented rate limit. Be polite: one well-filtered call beats many. The server caches identical
  answers for 5 minutes.
* The tools ask for 25 results per page by default and accept up to 100 (search, lists) or 500 (relations, links);
  use `skip` to page and compare with the total in the answer. The API's own default when no `take` is sent is not
  documented (200 rows was observed on 24 December 2026).
* The document type list reports 50 types but hands out only 25 rows, however it is paged (observed). The tool returns
  both numbers (`total` and `apiReportedTotal`); a type that is missing there can still turn up as `type` on documents.
* Large codes have thousands of outline rows; use `titleContains` or `articlePrefix` and `limit`.

## Gotchas

* **Texts published before 1 June 2006 have no version history.** For them the Codex holds only the provisions that
  are still in force, and leaves out amending, transitional, repealed and temporary provisions; version history
  starts with texts published from 1 June 2006 ([FAQ](https://codex.vlaanderen.be/FAQ.aspx), question 1). For an
  older act, "the rule in 2003" may not be in the Codex at all. Say so instead of presenting today's text as the old one.
* Dates must be real calendar dates. The API silently ignores an impossible `gewijzigdSinds` or outline date (such as
  2026-02-30) and answers as if none was given, so the server refuses those dates.
* Article numbers in the Codex end with a dot (`2.1.4.0.1.`). `vlaamse_codex_find_article` adds it for you.
* A search result's `matchingArticleVersionIds` are article version ids: pass them to
  `vlaamse_codex_get_article_text` as `articleVersionId`.
* Newest documents may have `gazetteDate: null`: the Codex lists them before the Staatsblad date is filled in
  (observed). The Codex only takes in acts that are published in full in the Staatsblad, so check again later.
* An article version may have `validFrom: null` in brand-new amending acts that are not consolidated yet.
* `relationType` in `vlaamse_codex_list_document_relations` filters the page that was fetched. Check `total` and raise
  `take` when an act has many relations (the VCF has close to a hundred).
* The Codex is updated with a delay. Say "according to the Vlaamse Codex, updated until <date>" when it matters.
* This is not legal advice. For a decision with real stakes, point the user to the Staatsblad text or a professional.

## Good first questions

* "Wat is het tarief van de onroerende voorheffing in Vlaanderen, en wat was het in 2020?"
* "Welke decreten hebben de Vlaamse Codex Fiscaliteit in 2026 gewijzigd?"
* "Toon artikel 2.1.4.0.1 van de Vlaamse Codex Fiscaliteit zoals het gold op 1 januari 2018."
* "Wat is er sinds vorige maandag nieuw of gewijzigd in de Vlaamse Codex?"
* "Zijn er arresten van het Grondwettelijk Hof over de Vlaamse Codex Fiscaliteit?"
