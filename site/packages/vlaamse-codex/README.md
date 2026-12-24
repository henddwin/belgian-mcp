# @belgian-mcp/vlaamse-codex

Read-only MCP server for the [Vlaamse Codex](https://codex.vlaanderen.be), the Flemish government's unofficial
consolidation of Flemish legislation since 1959. It lets an AI agent answer questions like "what was the rate of the onroerende
voorheffing in 2020", "which decrees changed the Vlaamse Codex Fiscaliteit this year" or "what is new in the Codex
since last week", with the article text as it was valid on the date that matters.

* **Public data, no key.** The [Vlaamse Codex Open Data API](https://codex.opendata.api.vlaanderen.be/docs/) needs no
  account and no API key.
* **Read-only.** The API has no data-changing operations, and this server has no write tools. `src/client.ts` only
  allows GET requests plus the one POST the API uses to carry an advanced search body.
* Texts are in Dutch. The server returns article text as plain text by default (the API stores it as HTML).
* Two transports: stdio (Claude Desktop, Claude Code, Cursor) and streamable HTTP at `/mcp` (remote connectors).
* Identical calls are cached for 5 minutes by default, to spare the public API.

See [AGENTS.md](AGENTS.md) for what an agent should know about the Codex data before using these tools.

This is a legal information source, not legal advice. The authentic text is the one published in the
[Belgisch Staatsblad](https://www.ejustice.just.fgov.be/).

## Tools

| Tool | What comes back | API call(s) |
| --- | --- | --- |
| `vlaamse_codex_search_legislation` | Full-text search, newest first: documents found, articles found, and per document the matching article version ids. | GET /api/WetgevingDocument/Zoeken |
| `vlaamse_codex_search_legislation_advanced` | Same shape, filtered by title words, text words, document type, signing and Staatsblad date ranges, keywords, only texts in force. | POST /api/WetgevingDocument/GeavanceerdZoeken |
| `vlaamse_codex_get_document` | One act by Codex id or numac: type, dates, Staatsblad date and page, entry into force and end, remarks, keywords. | GET /api/v2/WetgevingDocument/{id} or /numac/{numac}, GET /api/WetgevingDocument/{id}/Trefwoorden |
| `vlaamse_codex_get_document_outline` | Table of contents as valid on a date: chapters and articles with their ids, filterable by chapter title or article number. | GET /api/v2/WetgevingDocument/{id}/Structuur |
| `vlaamse_codex_find_article` | Article id and breadcrumb for "article X of the act with numac N" on a date. | GET /api/v2/WetgevingArtikel/artikelIdEnDocumentId |
| `vlaamse_codex_get_article_text` | Text of one article as valid on a date (plain text or HTML) with its validity period. | GET /api/WetgevingArtikel/{id}/Versies/{datum} or /api/WetgevingArtikelVersie/{id} |
| `vlaamse_codex_list_article_versions` | Every version of an article with its validity period. | GET /api/WetgevingArtikel/{id}/Versies |
| `vlaamse_codex_list_article_amendments` | Which articles of which acts changed one article version, plus document relations. | GET /api/WetgevingArtikelVersie/{id}/ArtikelversieRelaties and /DocumentRelaties |
| `vlaamse_codex_list_document_versions` | Every version of an act with its validity period. | GET /api/WetgevingDocument/{id}/Versies |
| `vlaamse_codex_list_document_relations` | Acts this act changes ("Wijzigt"), acts that changed it ("Gewijzigd bij"), "Zie ook". | GET /api/WetgevingDocument/{id}/DocumentRelaties |
| `vlaamse_codex_list_document_links` | External links (such as Grondwettelijk Hof rulings) and errata. | GET /api/WetgevingDocument/{id}/ExterneLinks and /Errata |
| `vlaamse_codex_list_documents_by_date` | Acts signed in a year, month or day, optionally only those changed since a date. | GET /api/WetgevingDocument/Datum/{jaar}[/{maand}[/{dag}]] |
| `vlaamse_codex_list_changed_documents` | Acts added or changed in the Codex since a date. | GET /api/WetgevingDocument?gewijzigdSinds= |
| `vlaamse_codex_list_document_types` | Document types (Decreet, Besluit van de Vlaamse Regering, Omzendbrief, ...) with ids. | GET /api/WetgevingDocumentType |
| `vlaamse_codex_list_documents_of_type` | Acts of one type, optionally only those changed since a date. | GET /api/WetgevingDocumentType/{id}/WetgevingDocumenten |
| `vlaamse_codex_search_keywords` | Keywords (trefwoorden) that contain or start with a word, with ids. | GET /api/Trefwoord/Bevat/{value} or /BegintMet/{value} |
| `vlaamse_codex_list_keyword_documents` | Acts tagged with one keyword. | GET /api/Trefwoord/{id}/WetgevingDocumenten |
| `vlaamse_codex_get_updated_until` | The date up to which the Codex is updated. Also a connection test. | GET /api/WetgevingDocument/BijgewerktTot |

## Get API access

There is nothing to request. The API is open data:

1. The interactive documentation is at <https://codex.opendata.api.vlaanderen.be/docs/>.
2. The machine-readable Swagger 2.0 description is at <https://codex.opendata.api.vlaanderen.be/swagger/docs/v1>.
3. Changes to the API are announced in the release notes at <https://codex.vlaanderen.be/apireleasenotes.aspx>.
4. Run the server; no environment variable is required.

The Swagger description names the Vlaamse Codex team (DAR) as contact. It does not state a licence or a rate
limit. The licence that applies to reuse of the data is **unverified**: Flemish open data is usually published under
the [Modellicentie gratis hergebruik](https://www.vlaanderen.be/digitaal-vlaanderen/onze-diensten-en-platformen/open-data/voorwaarden-voor-het-hergebruik-van-overheidsinformatie/modellicentie-gratis-hergebruik),
but we found no page that says so for the Codex API. Check before you republish the texts in bulk.

## Environment

All variables are optional. See [.env.example](.env.example).

| Variable | Default | Meaning |
| --- | --- | --- |
| `VLAAMSE_CODEX_BASE_URL` | `https://codex.opendata.api.vlaanderen.be` | API base URL. |
| `VLAAMSE_CODEX_CACHE_SECONDS` | `300` | Cache identical answers for N seconds; `0` turns the cache off. |
| `VLAAMSE_CODEX_TIMEOUT_MS` | `30000` | Timeout per API call. |
| `MCP_ACCESS_KEY` | (none) | HTTP mode only: shared secret, at least 16 characters. |
| `PORT` | `3000` | HTTP mode only. |

There is no `VLAAMSE_CODEX_ALLOW_WRITE`: the API has nothing to write.

## Run it locally

```bash
cd packages/vlaamse-codex
npm install && npm run build
npm test            # offline, synthetic fixtures
```

### Claude Desktop

Add to `claude_desktop_config.json`:

```json
{
  "mcpServers": {
    "vlaamse-codex": {
      "command": "node",
      "args": ["/absolute/path/to/belgian-mcp/packages/vlaamse-codex/dist/stdio.js"]
    }
  }
}
```

### Claude Code

```bash
claude mcp add vlaamse-codex -- node /absolute/path/to/belgian-mcp/packages/vlaamse-codex/dist/stdio.js
```

## Hosted on mcp.vandam.ai

VANDAM hosts this server at `https://mcp.vandam.ai/vlaamse-codex/mcp`. The Codex data is public, so no headers or
key are needed. Hosted routes are read-only (this server has no write tools anyway) and always call the official
Codex API; the base URL override is ignored there.

## Run it remote

HTTP mode serves streamable HTTP (stateless, JSON responses) at:

* `POST /mcp` with `Authorization: Bearer <MCP_ACCESS_KEY>`, or
* `POST /mcp/<MCP_ACCESS_KEY>` for clients that only accept a URL (for example a claude.ai custom connector).

It refuses to start without `MCP_ACCESS_KEY`, even though the data is public, so a deployment cannot be used by
strangers to load the Codex API through your host. `GET /health` reports whether the key is configured, without
revealing it.

### Any Node host (Railway, Fly.io, Render, a VM, Docker)

```bash
npm install && npm run build
MCP_ACCESS_KEY=$(openssl rand -hex 32) PORT=3000 npm start
```

Put it behind HTTPS. Then add `https://your-host/mcp/<MCP_ACCESS_KEY>` as a custom connector in Claude.

### Vercel

`vercel.json` and `api/index.js` are included: Vercel runs `npm run build` and serves the Express app from
`dist/http.js` as one function (region `fra1`, close to Belgium).

1. Import the repository in Vercel and set **Root Directory** to `packages/vlaamse-codex`.
2. Add the environment variable `MCP_ACCESS_KEY`.
3. Deploy, then open `https://<project>.vercel.app/health`: `mcp_access_key_configured` should be `true`.
4. Connector URL: `https://<project>.vercel.app/mcp/<MCP_ACCESS_KEY>`.

On Vercel the server cannot refuse to boot, so without `MCP_ACCESS_KEY` every `/mcp` request answers 401.

## What is verified and what is not

Verified against the Swagger description and the release notes (fetched 24 December 2026): every path, query
parameter, body field and response field this server uses. The tests check every request against the operation list
in `test/fixtures/swagger-operations.json`.

Observed on the live API on 24 December 2026, not stated in the documentation (**unverified** as a contract):

* Dates are accepted as `YYYY-MM-DD` in `datum`, `gewijzigdSinds` and the `/Versies/{datum}` path.
* Article numbers are stored with a trailing dot (`2.1.4.0.1.`); the article lookup only matches that form, so the
  server adds the dot.
* `Versies` in search results holds the ids of the matching article versions.
* `BijgewerktTot` answers a bare date string, although Swagger declares a structure object.
* The API's default page size when no `take` is sent is not documented; 200 rows came back in the samples checked.
  The tools always send `take` (default 25). The document type list returns at most 25 rows, however it is paged,
  while reporting a `TotaalAantal` of 50.
* An impossible date such as `2026-02-30` in `gewijzigdSinds` or the outline `datum` is silently ignored by the API
  (it answers as if no date was given). The server therefore refuses dates that do not exist.
* Unpublished dates come back as `0001-01-01`; the server turns them into `null`.
* Errors come back as a bare JSON string (404), as `{"Message": ...}` (400), or with an empty body.
* Search results come back newest first (by document date). The Swagger description does not state an order.
* In the outline (`/api/v2/WetgevingDocument/{id}/Structuur`) the live API adds `ArtikelType` to article rows and
  `StartDatum`, `EindDatum` and the date conditions to chapter versions, which Swagger does not list. Chapter version
  dates were `null` in every sample checked, so `validFrom` and `validUntil` on chapter rows are usually `null`.
* No rate limit is documented. None was hit during testing.
