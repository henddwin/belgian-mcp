# @belgian-mcp/e-procurement

Read-only MCP server for Belgian public procurement notices. It searches
[TED](https://ted.europa.eu) (Tenders Electronic Daily, the online Supplement to the Official Journal of the EU)
through the public [TED Search API v3](https://docs.ted.europa.eu/api/latest/search.html) and filters to Belgian buyers
by default. It lets an AI agent answer questions like "which cleaning tenders in Flanders are still open", "what did
our competitor win this year" or "what was published in our CPV codes this week", and it hands back the
publicprocurement.be links where the tender documents can be downloaded and a bid can be submitted.

* **No API key, no account.** The TED Developers' Corner states that "the TED search API can be accessed
  anonymously" ([source](https://ted.europa.eu/en/simap/developers-corner-for-reusers)).
* **Read-only.** There are no write tools and no `E_PROCUREMENT_ALLOW_WRITE` switch. The client only calls
  `POST /v3/notices/search`; the other TED API operations (submitting or stopping notices) need an eSender key and
  are not reachable from this code.
* **Coverage: EU-level notices only.** Belgian contracts above the EU thresholds must be published on TED
  ([TED: principles and legal bases](https://ted.europa.eu/en/simap/european-public-procurement)). Notices that a
  Belgian buyer publishes only nationally on the BOSA e-Procurement platform (publicprocurement.be), typically for
  contracts below the EU thresholds, are not in TED and therefore not in this server. See "Why not BOSA e-Procurement directly".
* Two transports: stdio (Claude Desktop, Claude Code, Cursor) and streamable HTTP at `/mcp` (remote connectors).
* Identical searches are cached for 60 seconds by default.

See [AGENTS.md](AGENTS.md) for what an agent should know about procurement data before using these tools.

## Tools

| Tool | What comes back | TED call |
| --- | --- | --- |
| `e_procurement_search_notices` | Notices from Belgian buyers filtered by keyword, CPV, buyer name, winner name, region (NUTS), form type, notice type, publication and deadline dates. One summary per notice. | `POST /v3/notices/search` |
| `e_procurement_list_open_tenders` | Calls for competition with a tender deadline today or later, soonest first, with the publicprocurement.be document and submission links. | same, `form-type=competition` and a deadline filter |
| `e_procurement_list_recent_notices` | Notices published in the last N days (default 7), newest first. | same, publication date range |
| `e_procurement_list_awards` | Award (result) notices: winners, awarded total value and currency, buyer, CPV. | same, `form-type=result` |
| `e_procurement_get_notice` | One notice by publication number: lots, lot values, all deadlines, buyer email, winners, winning tender values, TED page, PDF and XML links. | same, `publication-number=<id>` |
| `e_procurement_run_expert_query` | A raw TED expert query (any country), with chosen fields, or only a syntax check. | same, with `checkQuerySyntax` for the check |

Every summary has: `publicationNumber`, `title` (TED's title with country and CPV label in the chosen language),
`originalTitle`, `noticeType`, `formType`, `procedureType`, `contractNature`, `publicationDate`, `tenderDeadline`
(earliest lot deadline), `buyer`, `buyerCity`, `cpv`, `mainCpv`, `regions` (NUTS codes), `countries`,
`estimatedValue` and currency, `winners`, `awardedTotalValue` and currency, `documentsUrl`, `submissionUrl`, `tedUrl`.
List tools also return the generated expert `query`, `total`, `page`, `limit`, `returned` and `hasMore`.

## What the API offers (checked 24 December 2026)

All names below come from the official OpenAPI document at
[api.ted.europa.eu/api-v3.yaml](https://api.ted.europa.eu/api-v3.yaml) (Swagger UI:
[api.ted.europa.eu/swagger-ui](https://api.ted.europa.eu/swagger-ui/index.html#/Search/search)) and the
[TED expert search help](https://ted.europa.eu/en/help/search-browse).

* Endpoint: `POST https://api.ted.europa.eu/v3/notices/search`, JSON body, no authentication header.
* Request fields used: `query` (expert query), `fields` (required list of field names), `page`, `limit`, `scope`
  (`ALL`, `ACTIVE`, `LATEST`), `paginationMode` (`PAGE_NUMBER`), `checkQuerySyntax`.
* Response fields used: `notices`, `totalNoticeCount`, `iterationNextToken`, `timedOut`.
* Limits from the API description: at most 250 notices per page, at most 10,000 fields per page (notices times
  fields), and at most 15,000 notices reachable by paging one query. This server caps pages at 50 notices.
* Errors come back as HTTP 400. The OpenAPI file documents the error object (`type`, `location`, `fieldName`);
  live responses wrap it as `{ "message": ..., "error": { "type": ... } }`, and the client reads both shapes. Types
  include `QUERY_SYNTAX_ERROR`, `QUERY_UNKNOWN_FIELD` and `QUERY_UNSUPPORTED_FIELD_VALUE`. The server returns them as
  `TED Search API returned HTTP 400 <type>: <message>`.
* Fair use, from the [Developers' Corner](https://ted.europa.eu/en/simap/developers-corner-for-reusers):
  700 HTTP requests per minute, 600 visualisations or downloads per IP in 6 minutes.

**Unverified** (observed on live responses, not stated in the documentation):

* `form-type` values in search results (`competition`, `result`, `planning`, ...) match the eForms form types listed on
  the [notice-type code list](https://docs.ted.europa.eu/eforms/latest/reference/code-lists/notice-type.html); the API
  documentation does not list the values of this search field.
* Some fields the OpenAPI document types as numbers (`tender-value`) arrive as strings; the server parses both.
* Older notices published in the pre-eForms TED format may lack `form-type` and some other fields, so filters on
  `form-type` mostly return eForms notices.
* Name filters (`buyerName`, `winnerName`) search each word with `=`. The
  [expert search help](https://ted.europa.eu/en/help/search-browse) describes the buyer's official name as a
  multilingual free-text field and says `=` on multilingual fields is transliterated but not stemmed (only `~` and
  `IN` are stemmed); that a single word matches inside a longer name was observed on live data, not stated in the help.
* A parent CPV or NUTS code (`45000000`, `BE2`) also matches its sub-codes. The
  [Search API page](https://docs.ted.europa.eu/api/latest/search.html) says these fields are hierarchical; the
  matching itself was checked on live data.
* Whether `estimated-value-*`, `total-value` and `tender-value` include VAT is not documented.

## Get access

There is nothing to request.

1. Nothing to sign up for: the search API is anonymous
   ([Developers' Corner](https://ted.europa.eu/en/simap/developers-corner-for-reusers)).
2. Optional: try a query by hand on [TED Expert Search](https://ted.europa.eu/en/search/expert-search). It has a
   syntax check and the full field list; a query that works there works in `e_procurement_run_expert_query`.
3. To bid on a Belgian tender you find, you need an account on the BOSA e-Procurement platform
   ([bosa.belgium.be/en/applications/e-procurement](https://bosa.belgium.be/en/applications/e-procurement)). The
   `documentsUrl` and `submissionUrl` in the results point there. This server never logs in or submits anything.

## Why not BOSA e-Procurement directly

BOSA (the federal FPS Policy and Support) runs the Belgian e-Procurement platform at publicprocurement.be. We found no
public, documented API or open-data export for its notices on bosa.belgium.be or publicprocurement.be (searched
December 2026). The platform's own search pages are a web application for registered users, and wrapping undocumented
endpoints would break the rules of this repo. Belgian notices above the EU thresholds reach TED, which is why this
server uses TED. If BOSA publishes a documented notice API, it belongs in this package as extra tools.

## Environment

All variables are listed in [.env.example](.env.example). None is required for stdio.

| Variable | Needed | Meaning |
| --- | --- | --- |
| `E_PROCUREMENT_TED_BASE_URL` | no | Override the API host (default `https://api.ted.europa.eu`) |
| `E_PROCUREMENT_CACHE_SECONDS` | no | Cache identical searches (default 60, 0 = off) |
| `E_PROCUREMENT_TIMEOUT_MS` | no | Timeout per request (default 30000) |
| `MCP_ACCESS_KEY` | HTTP only | Shared secret, min 16 characters (`openssl rand -hex 32`) |
| `PORT` | HTTP only | Default 3000 |

## Run it locally

```bash
cd packages/e-procurement
npm install
npm run build
npm test          # offline, synthetic fixtures in TED's response shape, no network
```

### Claude Desktop

In `claude_desktop_config.json` (Settings > Developer > Edit Config):

```json
{
  "mcpServers": {
    "e-procurement": {
      "command": "node",
      "args": ["/ABSOLUTE/PATH/belgian-mcp/packages/e-procurement/dist/stdio.js"]
    }
  }
}
```

Once the package is published to npm you can use `"command": "npx", "args": ["-y", "@belgian-mcp/e-procurement"]`
instead.

### Claude Code

```bash
claude mcp add e-procurement -- node /ABSOLUTE/PATH/belgian-mcp/packages/e-procurement/dist/stdio.js
```

## Run it remote

HTTP mode serves streamable HTTP (stateless, JSON responses) at:

* `POST /mcp` with `Authorization: Bearer <MCP_ACCESS_KEY>`, or
* `POST /mcp/<MCP_ACCESS_KEY>` for clients that only accept a URL (for example a claude.ai custom connector).

It refuses to start without `MCP_ACCESS_KEY`, even though the data is public, so that a deployed instance cannot be
used by strangers to spend the operator's share of TED's fair-use budget. `GET /health` reports the API host and
whether the key is set, without revealing it.

```bash
MCP_ACCESS_KEY=$(openssl rand -hex 32) npm start
```

On Vercel, `vercel.json` and `api/index.js` serve the compiled app as one function; set `MCP_ACCESS_KEY` in the
project's environment variables.

## Hosted on mcp.vandam.ai

VANDAM hosts this server at `https://mcp.vandam.ai/e-procurement/mcp`. The TED Search API is public and anonymous,
so no credential headers are needed. Hosted routes are read-only (as is every tool in this package).

## Licence

MIT. TED data is published by the Publications Office of the European Union; see the
[TED legal notice](https://ted.europa.eu/en/legal-notice) for reuse terms.
