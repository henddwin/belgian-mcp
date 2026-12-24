# Odoo

## What it is

Open-source ERP from Odoo S.A. (Belgium): accounting, invoicing, CRM, sales, stock, HR, projects in one database.
Runs as Odoo Online (SaaS), Odoo.sh or self-hosted.

## Official docs

- External JSON-2 API (Odoo 19): [odoo.com/documentation/19.0/developer/reference/external_api.html](https://www.odoo.com/documentation/19.0/developer/reference/external_api.html)

## Auth

API key sent as `Authorization: bearer <key>`. Keys are created under the user's Preferences (or
`res.users.apikeys.generate()`), max lifetime three months. The key acts with that user's access rights
([Odoo docs](https://www.odoo.com/documentation/19.0/developer/reference/external_api.html)).
Header `X-Odoo-Database` is needed when one server hosts several databases (same source).

**Plan gate:** API access is only on *Custom* pricing plans, not on *One App Free* or *Standard* (same source).

## MCP servers

No official one found. Community (not reviewed):
- [mcp-server-odoo](https://mcpservers.org/servers/ivnvxd/mcp-server-odoo)
- [odoo-mcp-19](https://github.com/AlanOgic/odoo-mcp-19) (JSON-2)
- Odoo App Store modules that add an `/mcp` endpoint inside Odoo, e.g. [muk_mcp](https://apps.odoo.com/apps/modules/19.0/muk_mcp).

## Data model in plain words

Everything is a **model** with records; you call methods on models:
`POST /json/2/<model>/<method>` with `ids`, `context` and named arguments
([Odoo docs](https://www.odoo.com/documentation/19.0/developer/reference/external_api.html)). Useful models:

- `res.partner`: companies and contacts (customers and suppliers are the same model).
- `account.move`: invoices, bills, credit notes and journal entries; `account.move.line`: their lines.
- `account.account`: chart of accounts; `account.tax`: VAT codes; `account.journal`: journals.
- `sale.order`, `purchase.order`, `product.product`, `stock.picking`, `hr.employee`.
Use `search_read` with a domain to read; `fields_get` to discover fields.
Model names come from Odoo's standard modules; check `fields_get` on the target database since modules vary.

## Belgian specifics

- Belgian localisation (`l10n_be`) installs the PCMN chart and Belgian VAT taxes and grids; whether it is installed
  depends on the database (**unverified** per customer).
- Odoo has built-in Peppol sending/receiving and Ponto/bank sync connectors
  ([Odoo Ponto docs](https://www.odoo.com/documentation/18.0/applications/finance/accounting/bank/bank_synchronization/ponto.html)).
- Many Belgian accountants pull Odoo data into Silverfin ([Odoo Silverfin docs](https://www.odoo.com/documentation/18.0/applications/finance/accounting/reporting/silverfin.html)).

## Rate limits

Not published for the external API (**unverified**). Self-hosted: limited by the server.

## Gotchas

- XML-RPC and JSON-RPC (`/xmlrpc`, `/xmlrpc/2`, `/jsonrpc`) are deprecated, removal planned in Odoo 22 (fall 2028) /
  Odoo Online 21.1 (winter 2027). Build on JSON-2 ([Odoo docs](https://www.odoo.com/documentation/19.0/developer/reference/external_api.html)).
- JSON-2 exists from Odoo 19; older versions only have XML-RPC/JSON-RPC.
- API keys expire (≤ 3 months). Plan for rotation.
- Every database differs: installed apps, custom fields (`x_...`), languages. Discover, don't assume.
- Amounts in `account.move` are signed differently per move type; use `amount_residual` for what is still open.

## Good first questions

- "Which posted customer invoices are unpaid, oldest first?"
- "Which quotes were sent this month but not confirmed?"
- "What is stock on hand for product X?"
- "List vendor bills waiting for approval."
