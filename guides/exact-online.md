# Exact Online (Belgium)

## What it is

Cloud accounting and ERP from Exact (Netherlands), widely used by Belgian SMEs and their accountants. Belgium has its
own environment at `start.exactonline.be`.

## Official docs

- REST resource reference (Belgian host): [start.exactonline.be/docs/HlpRestAPIResources.aspx](https://start.exactonline.be/docs/HlpRestAPIResources.aspx)
- App Center / developer portal: [developers.exactonline.com](https://developers.exactonline.com) (**unverified**, JS-only page)

## Auth

OAuth 2.0 authorization code flow with an app registered in the Exact App Center. The user that grants access
decides which divisions the app can see ([REST reference](https://start.exactonline.be/docs/HlpRestAPIResources.aspx)).
Access token lifetime of 10 minutes is reported by a third party ([Apideck](https://www.apideck.com/blog/guide-to-exact-online-api-integration)): **unverified**.

## MCP servers

No official one found. Third-party:
- [CData Exact Online MCP](https://www.cdata.com/drivers/exact/mcp/) (read-only free version; commercial).
- [Apideck MCP](https://www.apideck.com/mcp-server/exact-online) (hosted, unified accounting API).
- [Zapier MCP](https://zapier.com/mcp/exact-online).
Not reviewed.

## Data model in plain words

- **Division**: one company (administratie) inside an Exact account. Almost every URL is
  `/api/v1/{division}/...`; get the current one from `/api/v1/current/Me`
  ([REST reference](https://start.exactonline.be/docs/HlpRestAPIResources.aspx)).
- **Accounts** (`crm/Accounts`): customers and suppliers in one table.
- **GL accounts**: the chart of accounts, Belgian PCMN numbering in Belgian divisions.
- **Transactions** (`financialtransaction/...`): journal lines, bank entries.
- **Sales invoices** (`salesinvoice/SalesInvoices`), purchase entries, items, projects.
- Receivables/payables: outstanding items endpoints. Resource list and which ones support webhooks are in the
  [REST reference](https://start.exactonline.be/docs/HlpRestAPIResources.aspx).

## Belgian specifics

- Use the Belgian host. A customer on the Dutch environment is not reachable through the Belgian one
  ([Apideck](https://www.apideck.com/blog/guide-to-exact-online-api-integration)): host-per-country is **unverified** against Exact.
- VAT codes are per division and map to the Belgian return grids; read them, do not assume ([belgium.md](belgium.md)).

## Rate limits

Reported by integrators, not read on an Exact page (**unverified**): 60 calls per minute and 5,000 per day, per app per
division; higher daily cap on premium plans; HTTP 429 when exceeded
([Apideck](https://developers.apideck.com/apis/accounting/exact-online-nl/overview),
[Chift](https://www.chift.eu/blog/how-to-integrate-with-exact-online-api-in-2025),
[picqer client](https://packagist.org/packages/picqer/exact-php-client)).

## Gotchas

- Most endpoints return 60 rows per page; bulk and sync endpoints return 1,000. Use `sync` endpoints for full pulls
  ([REST reference](https://start.exactonline.be/docs/HlpRestAPIResources.aspx)).
- OData: always `$select` the fields you need; unselected calls are slow and count against the same quota.
- A wrong division ID gives a "Wrong division" error ([Apideck](https://www.apideck.com/blog/guide-to-exact-online-api-integration)).
- Some endpoints live under `/api/v1/beta/...` and can change.
- New apps can only connect to your own account until Exact reviews them (third party, **unverified**).

## Good first questions

- "Which customer invoices are open more than 60 days?"
- "What is the VAT payable for last quarter, by VAT code?"
- "Show the trial balance per PCMN class for this year."
- "Which bank lines are not yet matched?"
