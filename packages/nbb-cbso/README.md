# @belgian-mcp/nbb-cbso

Read-only MCP server for the web services of the Central Balance Sheet Office (CBSO, *Balanscentrale*, *Centrale des
bilans*) of the National Bank of Belgium (NBB). Every Belgian company and most associations file their annual accounts
there, and the filings are public. With this server an AI agent can answer questions like "how did this customer's equity
and result evolve", "how many people does this supplier employ", "who are the directors of this company" or "which
companies in Gent published accounts yesterday", looked up by enterprise (KBO/BCE) number.

* **Read-only.** The NBB web services only have GET operations, and this server has no write tools.
* **Public data, your own free key.** The "Authentic Data" and "Extracts" products are free of charge. You need a signed
  subscription form and an approved key from the NBB developer portal (steps below).
* Two transports: stdio (Claude Desktop, Claude Code, Cursor) and streamable HTTP at `/mcp` (remote connectors).
* Answers are cached for an hour by default, because filed accounts rarely change.

See [AGENTS.md](AGENTS.md) for what an agent should know about the data before using these tools.

## Tools

| Tool | What comes back | NBB operation(s) |
| --- | --- | --- |
| `nbb_cbso_list_filings` | All filings of one enterprise number, newest exercise first, with the latest annual accounts flagged. Optional `year`. | `GET /authentic/legalEntity/{id}/references` |
| `nbb_cbso_get_filing` | Reference data of one filing: exercise dates, model, deposit type, name, address, legal form, general assembly date. | `GET /authentic/deposit/{ref}/reference` |
| `nbb_cbso_get_key_figures` | Headline figures for this and the previous year: total assets, fixed and current assets, trade receivables, cash, equity, debts, suppliers, turnover, gross margin, operating income and charges, remuneration, operating result, result before tax, income taxes, result, average staff in FTE. | references + `GET /authentic/deposit/{ref}/accountingData` (JSON-XBRL) |
| `nbb_cbso_get_figure_history` | The same headline figures for the last N exercises (default 5, max 10), one row per fiscal year. | references + one `accountingData` per year |
| `nbb_cbso_get_rubrics` | Raw rubric codes and values of one annual account, filterable by exact codes, code prefix and period (N or NM1). | `accountingData` (JSON-XBRL) |
| `nbb_cbso_get_company_profile` | Legal-entity data as filed: name, address, legal form, joint committees, number of rubrics, directors, shareholders and participations. | `accountingData` (JSON-XBRL) |
| `nbb_cbso_list_administrators` | Directors (natural and legal persons), mandate function and dates, representatives. | `accountingData` (JSON-XBRL) |
| `nbb_cbso_list_shareholders` | Reported shareholders with voting rights and percentages. | `accountingData` (JSON-XBRL) |
| `nbb_cbso_list_participations` | Participating interests in other companies, with percentages and that company's equity and net result. | `accountingData` (JSON-XBRL) |
| `nbb_cbso_get_filing_pdf` | The published annual account as an embedded PDF (max 10 MB). Works for filings since 1999. | `accountingData` (PDF) |
| `nbb_cbso_list_daily_filings` | Every filing published on one past date, filterable by postal code prefix, legal form and model. Needs the Extracts key. | `GET /extracts/batch/{date}/references` (zip of JSON) |
| `nbb_cbso_explain_code` | Offline: labels for legal form, model, mandate function and joint committee codes, and the headline rubric codes. | none |
| `nbb_cbso_check_enterprise_number` | Offline: mod-97 check and formatting of a Belgian enterprise or VAT number. | none |

Tools that take a filing accept either `reference` or `enterprise_number` (plus optional `year`). With an enterprise
number the server picks the filing that counts for that exercise: the last deposited initial filing or correction of the
annual accounts, skipping complementary deposits, "other documents" models and stand-alone social balance models. That choice is this server's rule, not an
NBB rule.

## Get API access

Sources: the NBB [web services page](https://www.nbb.be/en/central-balance-sheet-office/consultation/web-services),
the [technical guide v0.94](https://www.nbb.be/doc/ba/cbso2022/cbso_webservices_technical%20guide_0.94.pdf) and the
[2026 subscription terms](https://www.nbb.be/doc/ba/cbso2022/cnd_n_abin_webservices_v2026_nl.pdf) (Dutch).

1. **Sign the subscription form.** Fill in the NBB's
   [subscription form](https://www.nbb.be/doc/ba/cbso2022/CBSO_Webservices_v2022_EN_subscription_form.docx) (or the online
   form linked from the web services page) and send it to the NBB by post or e-mail. Tick **Authentic Data** (query) and,
   if you want the daily list, **Authentic Data Daily Extract**. Both are free; the terms list "Query Authentic Data",
   "Extracts Authentic Data" and "Authentic Archive Data" as free, and "Improved" at 3,300 EUR per year.
2. **Receive your client number.** After the form is processed the NBB sends the subscriber a `CLIENT_ID` /
   `CLIENT_NUMBER`. Pass it to whoever sets up the server.
3. **Create a developer portal profile** at [developer.cbso.nbb.be](https://developer.cbso.nbb.be): sign up with e-mail,
   password, first and last name and the captcha, then confirm the activation mail (sent from
   `apimgmt-noreply@mail.windowsazure.com`).
4. **Subscribe to the products.** On the portal, open **Products** and apply for
   **NBB CBSO Web Services - Authentic Data** and, if wanted, **NBB CBSO Web Services - Extracts prod access**. Enter the
   client number in the `CLIENT_NUMBER` field.
5. **Wait for approval.** The NBB checks the client number and approves each product. For free products the terms say
   activation happens "in principle within the week". You receive a confirmation mail.
6. **Copy the keys.** In your portal profile each subscription shows a primary and a secondary key. Put the Authentic
   Data key in `NBB_CBSO_SUBSCRIPTION_KEY` and the Extracts key in `NBB_CBSO_EXTRACTS_SUBSCRIPTION_KEY`. Keys are per
   product and can be regenerated in the portal.
7. **Renew yearly.** The subscription runs until the end of the calendar year and is never renewed silently; the NBB
   asks you to send the form again.

To try things first, the test portal [developer.uat2.cbso.nbb.be](https://developer.uat2.cbso.nbb.be/) accepts any value
as client number. Test keys only work with `NBB_CBSO_ENV=uat` (host `ws.uat2.cbso.nbb.be`).

## Environment

All variables are listed in [.env.example](.env.example).

| Variable | Needed | Meaning |
| --- | --- | --- |
| `NBB_CBSO_SUBSCRIPTION_KEY` | yes | Key of the Authentic Data subscription, sent as `NBB-CBSO-Subscription-Key` |
| `NBB_CBSO_EXTRACTS_SUBSCRIPTION_KEY` | for the daily list | Key of the Extracts subscription |
| `NBB_CBSO_ENV` | no | `prod` (default, `ws.cbso.nbb.be`) or `uat` (`ws.uat2.cbso.nbb.be`) |
| `NBB_CBSO_BASE_URL` | no | Full override of the host |
| `NBB_CBSO_CACHE_SECONDS` | no | Cache identical answers (default 3600, 0 = off) |
| `MCP_ACCESS_KEY` | HTTP only | Shared secret, min 16 characters (`openssl rand -hex 32`) |
| `PORT` | HTTP only | Default 3000 |

## How the server calls the NBB

From the technical guide and the OpenAPI definitions published on the developer portal:

* URL: `https://<host>/<api>/<operation>`, with `api` = `authentic` or `extracts`.
* Headers on every request: `NBB-CBSO-Subscription-Key`, `X-Request-Id` (a fresh type-4 UUID per request, which helps the
  NBB helpdesk find your request) and `Accept` (`application/json` for references, `application/x.jsonxbrl` or
  `application/pdf` for accounting data, `application/x.zip+json` for the daily references).
* The NBB sets the request timeout at 120 seconds; the server uses the same.
* Errors come back as `application/problem+json` (`title`, `status`, `violations`), or from the API gateway as
  `{statusCode, message}`. The server returns the HTTP status and that message to the agent.

## Run it locally

```bash
cd packages/nbb-cbso
npm install
npm run build
npm test          # offline: documented sample and synthetic fixtures, no network
```

### Claude Desktop

```json
{
  "mcpServers": {
    "nbb-cbso": {
      "command": "node",
      "args": ["/ABSOLUTE/PATH/belgian-mcp/packages/nbb-cbso/dist/stdio.js"],
      "env": {
        "NBB_CBSO_SUBSCRIPTION_KEY": "your-authentic-data-key",
        "NBB_CBSO_EXTRACTS_SUBSCRIPTION_KEY": "your-extracts-key"
      }
    }
  }
}
```

Once the package is published to npm you can use `"command": "npx", "args": ["-y", "@belgian-mcp/nbb-cbso"]` instead.

### Claude Code

```bash
claude mcp add nbb-cbso \
  -e NBB_CBSO_SUBSCRIPTION_KEY=your-authentic-data-key \
  -- node /ABSOLUTE/PATH/belgian-mcp/packages/nbb-cbso/dist/stdio.js
```

## Hosted on mcp.vandam.ai

Use it without running anything: `https://mcp.vandam.ai/nbb-cbso/mcp`. Annual accounts are public data, so it answers with VANDAM's own subscription key and needs no headers. To use your own NBB quota, send `X-Nbb-Cbso-Subscription-Key` (and optionally `X-Nbb-Cbso-Extracts-Subscription-Key`, or `X-Nbb-Cbso-Env: uat` for a test-portal key); your key is used for that request only and never stored. Hosted routes are read-only.

## Run it remote

HTTP mode serves streamable HTTP (stateless, JSON responses) at:

* `POST /mcp` with `Authorization: Bearer <MCP_ACCESS_KEY>`, or
* `POST /mcp/<MCP_ACCESS_KEY>` for clients that only accept a URL (for example a claude.ai custom connector).

It refuses to start without `MCP_ACCESS_KEY`. `GET /health` reports whether the keys are configured, without revealing
them.

### Any Node host

```bash
npm install && npm run build
NBB_CBSO_SUBSCRIPTION_KEY=... MCP_ACCESS_KEY=$(openssl rand -hex 32) PORT=3000 npm start
```

Put it behind HTTPS, then add `https://your-host/mcp/<MCP_ACCESS_KEY>` as a custom connector.

### Vercel

`vercel.json` and `api/index.js` are included (region `fra1`).

1. Import the repository in Vercel and set **Root Directory** to `packages/nbb-cbso`.
2. Add `NBB_CBSO_SUBSCRIPTION_KEY`, optionally `NBB_CBSO_EXTRACTS_SUBSCRIPTION_KEY`, and `MCP_ACCESS_KEY`.
3. Deploy and open `https://<project>.vercel.app/health`: `nbb_cbso_configured` and `mcp_access_key_configured` should
   be `true`.
4. Connector URL: `https://<project>.vercel.app/mcp/<MCP_ACCESS_KEY>`.

On Vercel the server cannot refuse to boot, so without `MCP_ACCESS_KEY` every `/mcp` request answers 401.

## Unverified

These points were not confirmed on a primary NBB source. The server works around them where it can, and they are worth
checking with a real key:

* **unverified**: the exact text form of rubric codes in the JSON. The server matches the codes as printed in the NBB
  model forms (`10/15`, `20/58`, `70`, `9904`, `9087`, ...). If the JSON writes them differently, headline figures come back
  `null`; `nbb_cbso_get_rubrics` without filters shows the raw codes.
* **unverified**: average staff in the micro model. The micro and abbreviated social balance prints code `100` with
  columns 1 to 3. The server uses `9087` (notes, abbreviated and full models) and else `1003` (total FTE in the full social
  balance), assuming the JSON joins code and column as in the full model.
* **unverified**: whether code-list values in the JSON carry prefixes such as `lgf:m` (as in the NBB code-list workbook).
  The server looks codes up with and without the prefix and always returns the raw value.
* **unverified**: the content of the JSON files in the daily references zip. The server reads each `.json` file as one
  reference or a list of references with the same fields as the query API, and returns an error (not a partial list) when
  an item has no `ReferenceNumber`. The NBB terms say no file is made for a day without publications; which HTTP status
  the NBB then returns is not documented.
* **unverified**: the meaning of 401, 403 and 404. The OpenAPI only documents 400 and 500 (problem+json). The hints the
  server adds to a 401 (wrong key or environment), 403 (subscription not approved) and 404 (wrong number, or no document
  in that format, for example no JSON for a PDF filing) are its best reading of the API gateway, not NBB text; the NBB's
  own message is always passed on. Which status the NBB returns when a filing has no JSON is not documented.
* **unverified**: rate limits. The NBB publishes none. A 429 answer is passed on with its `Retry-After`.
* The Reference schema spells `ExerciseDates.StartDate`/`EndDate`, the technical guide's sample `startDate`/`endDate`;
  the server reads both.

## Not covered

* **Improved Data** and **Improved Archive Data** (paid, and the NBB stops offering them on 1 January 2027).
* **Authentic Archive Data** (bulk zips over three years) and the daily zips of XBRL, PDF and JSON documents. These are
  bulk downloads for databases, not for an agent conversation.
* Raw XBRL (`application/x.xbrl`). The JSON holds the same figures in an easier shape.

## Security notes

* The subscription keys never appear in tool output, error messages or `/health`; tests check this.
* Enterprise numbers are checked (mod 97) and reference numbers pattern-checked before they go into a URL.
* Anyone with the MCP URL can use your NBB keys. Keep `MCP_ACCESS_KEY` secret, and regenerate the NBB key in the portal if
  it leaks.
