# Silverfin

## What it is

Cloud platform that accounting firms use for year-end closing, reconciliations, working papers and reporting. Data
comes in from the client's bookkeeping package (Exact, Odoo, Yuki, …). An agent reaches Silverfin through the
**accounting firm**, not through the SME itself ([Odoo integration docs](https://www.odoo.com/documentation/18.0/applications/finance/accounting/reporting/silverfin.html)).

## Official docs

- API reference: [developer.silverfin.com/reference](https://developer.silverfin.com/reference)
- Get started: [developer.silverfin.com/reference/get-started](https://developer.silverfin.com/reference/get-started)
- Support article: [Getting started with the Silverfin API](https://support.silverfin.com/en/support/solutions/articles/101000562670-getting-started-with-the-silverfin-api)

## Auth

OAuth 2.0 authorization code with `client_id` and `client_secret`. OAuth endpoints are firm-specific:
`https://live.getsilverfin.com/f/:firm_id/oauth/authorize` and `.../oauth/token`; after that, call the regular API URLs.
Refresh tokens can be used once ([Authentication](https://developer.silverfin.com/reference/authentication)).
Credentials: firms with a Silverfin account get a token via the Integrations Hub; others ask Silverfin for
credentials ([Get started](https://developer.silverfin.com/reference/get-started)). Scopes are listed in the reference.
API version 4 is current; v3 is deprecated ([Authentication](https://developer.silverfin.com/reference/authentication)).

## MCP servers

No official one found. Third-party: [Zapier Silverfin MCP](https://zapier.com/mcp/silverfin),
[Peliqan Silverfin MCP](https://peliqan.io/model-context-protocol/silverfin-mcp/) (syncs to a cache first). Not reviewed.

## Data model in plain words

- **Firm**: the accounting office. Every call is scoped to a firm ID.
- **Company**: a client of the firm (one SME).
- **Period**: a bookkeeping period (month, quarter, year) of a company.
- **Accounts**: the trial balance per period, with PCMN numbers and balances.
- **Reconciliations / workflows**: the firm's working papers and checklists, with their status and results.
- **Documents/people/remarks**: supporting files, contacts, review notes.
Entity names follow the reference index; exact resource paths: **unverified** (read the reference).

## Belgian specifics

- Silverfin is built around the Belgian PCMN and Belgian deliverables (corporate tax, annual accounts for the NBB)
  ([belgium.md](belgium.md)); depth of Belgian templates: **unverified**.
- Enterprise numbers are stored per company; use them to match against KBO.

## Rate limits

A concurrency limit of one call at a time is reported by a third party
([Peliqan](https://peliqan.io/model-context-protocol/silverfin-mcp/)): **unverified**. Run calls sequentially.

## Gotchas

- You need the firm's consent; an SME alone cannot hand over Silverfin access.
- Refresh tokens are single-use: store the new one every time or you lock yourself out.
- The interactive docs pre-fill a token for the last firm you used; do not mistake it for production config
  ([Get started](https://developer.silverfin.com/reference/get-started)).
- Balances are per period and only as fresh as the last sync from the bookkeeping package.

## Good first questions

- "Which companies have open reconciliations for year-end 2026?"
- "Show the trial balance of company X for Q3, grouped by PCMN class."
- "Which clients' periods were not synced this month?"
