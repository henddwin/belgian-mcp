# Exact Online (Belgium)

A working server for Exact Online lives in [packages/exact-online](../packages/exact-online). This guide is the short
version for calling the API directly.

## What it is

Cloud accounting and ERP from Exact (Netherlands), widely used by Belgian SMEs and their accountants. Each country
runs on its own site; Belgium is `https://start.exactonline.be`, the Netherlands `https://start.exactonline.nl`
([Exact Online sites](https://support.exactonline.com/community/s/article/All-All-DNO-Content-exactonline-sites)).
Use the host of the country where the customer's Exact Online account lives.

## Official docs

- REST resource reference (Belgian host): [start.exactonline.be/docs/HlpRestAPIResources.aspx](https://start.exactonline.be/docs/HlpRestAPIResources.aspx)
- Developer articles (OAuth, API limits, restrictions, error codes) on Exact's support portal, for example
  [API limits](https://support.exactonline.com/community/s/article/All-All-DNO-Simulation-gen-apilimits) and
  [REST API restrictions](https://support.exactonline.com/community/s/article/All-All-DNO-Content-rest-restrictions).
  The portal needs JavaScript in a browser.

## Auth

OAuth 2.0. The authorization code flow starts at `GET ../api/oauth2/auth` with `client_id`, `redirect_uri` and
`response_type=code`; the code is valid for three minutes and is exchanged with a form-encoded `POST ../api/oauth2/token`
([Step 2](https://support.exactonline.com/community/s/article/All-All-DNO-Content-oauth-eol-oauth-devstep2),
[Step 3](https://support.exactonline.com/community/s/article/All-All-DNO-Content-oauth-eol-oauth-devstep3)).
The redirect URI must be a public https URL; localhost is not accepted
([Step 1](https://support.exactonline.com/community/s/article/All-All-DNO-Content-oauth-eol-oauth-devstep1)).
Access tokens live 600 seconds and a new one can only be requested 570 seconds after the previous one; every refresh
returns a new refresh token and the old one stops working; refresh tokens expire after 30 days
([Step 3](https://support.exactonline.com/community/s/article/All-All-DNO-Content-oauth-eol-oauth-devstep3),
[Step 4](https://support.exactonline.com/community/s/article/All-All-DNO-Content-oauth-eol-oauth-devstep4)).
On the consent screen the user chooses which divisions the app may reach
([Implementation overview](https://support.exactonline.com/community/s/article/All-All-DNO-Content-oauth-eol-oauth-dev-impleovervw)).
An app can be used for your own account straight away; other customers can only connect after Exact reviews it
([Step 1](https://support.exactonline.com/community/s/article/All-All-DNO-Content-oauth-eol-oauth-devstep1)).

## MCP servers

No MCP server published by Exact found (December 2026). Third-party, not reviewed:
- [CData Connect AI for Exact Online](https://www.cdata.com/drivers/exact/mcp/) (hosted MCP endpoint; commercial, free trial).
- [Apideck MCP](https://www.apideck.com/mcp-server/exact-online) (hosted, unified accounting API).
- [Zapier MCP](https://zapier.com/mcp/exact-online).

## Data model in plain words

- **Division**: one company (administratie) inside an Exact account. Almost every URL is
  `/api/v1/{division}/...`; get the current one from `/api/v1/current/Me`
  ([REST reference](https://start.exactonline.be/docs/HlpRestAPIResources.aspx)).
- **Accounts** (`crm/Accounts`): customers and suppliers in one table.
- **GL accounts** (`financial/GLAccounts`): the chart of accounts, Belgian PCMN numbering in Belgian divisions.
- **Transactions** (`financialtransaction/TransactionLines`, `BankEntries`, `BankEntryLines`): ledger lines and bank entries.
- **Sales invoices** (`salesinvoice/SalesInvoices`), sales and purchase entries, items, projects.
- **Receivables and payables**: `read/financial/ReceivablesList`, `PayablesList`, the `Aging...` lists and
  `OutstandingInvoicesOverview`. The resource list, and which resources support webhooks, is in the
  [REST reference](https://start.exactonline.be/docs/HlpRestAPIResources.aspx).

## Belgian specifics

- Use the Belgian host for a Belgian account (see "What it is").
- VAT codes are per division and map to the Belgian return grids; read them, do not assume ([belgium.md](belgium.md)).
- VAT codes carry an `ExcludeVATListing` flag, described as used in Belgian legislation to exclude entries from the
  VAT listing ([VATCodes reference](https://start.exactonline.be/docs/HlpRestAPIResourcesDetails.aspx?name=VATVATCodes)).

## Rate limits

60 calls per minute and 5,000 per day, per app per division; up to 30,000 per day with a Premium licence; HTTP 429
when exceeded. Responses carry `X-RateLimit-Minutely-Limit`, `X-RateLimit-Minutely-Remaining`, `X-RateLimit-Limit`,
`X-RateLimit-Remaining` and `X-RateLimit-Reset` (UTC epoch milliseconds). Calls without a division, such as
`/api/v1/current/Me`, do not count towards the daily limit. More than 10 errors (400, 401, 403, 404) per hour per
endpoint, user and division block the key for an hour
([API limits](https://support.exactonline.com/community/s/article/All-All-DNO-Simulation-gen-apilimits)).

## Gotchas

- Single-record endpoints return 60 rows per request with a `__next` link; bulk and sync endpoints return up to 1,000.
  Use sync endpoints for full pulls. Parallel calls are not allowed
  ([Restrictions](https://support.exactonline.com/community/s/article/All-All-DNO-Content-rest-restrictions)).
- Some endpoints require a `$filter` on one of the fields marked in the reference's Filter column; without it the call
  fails with HTTP 400. Exact asks you to apply a filter and `$select` on each request
  ([API limits](https://support.exactonline.com/community/s/article/All-All-DNO-Simulation-gen-apilimits)).
- A division the user cannot reach gives "Wrong division"; a division the user did not allow for the app gives "User
  division not within division scope". A read without rights returns 200 with an empty list
  ([Response codes](https://support.exactonline.com/community/s/article/All-All-DNO-Content-respcodeserrorhandling)).
- Some endpoints live under `/api/v1/beta/{division}/...` and are marked BETA in the
  [REST reference](https://start.exactonline.be/docs/HlpRestAPIResources.aspx).
- Exact Online and its API are unavailable every day from 4:00 to 4:30 CET
  ([Exact Online sites](https://support.exactonline.com/community/s/article/All-All-DNO-Content-exactonline-sites)).

## Good first questions

- "Which customer invoices are open more than 60 days?"
- "What is the VAT payable for last quarter, by VAT code?"
- "Show the trial balance per PCMN class for this year."
- "Which bank lines are not yet matched?"
