# Silverfin

A working server exists: [packages/silverfin](../packages/silverfin) (read-only by default). This guide is for
calling the API directly.

## What it is

Cloud platform for accountants, used for closing, reconciliations, working papers and reporting. Data comes in from
the client's bookkeeping package; Odoo, for example, documents an integration that syncs its data into Silverfin
([Odoo integration docs](https://www.odoo.com/documentation/18.0/applications/finance/accounting/reporting/silverfin.html)).
An agent reaches Silverfin through the **accounting firm**: the OAuth consent grants access to one firm the user
belongs to, and the redirect returns that `authorized_firm_id`
([Authentication](https://developer.silverfin.com/reference/authentication)).

## Official docs

- API reference: [developer.silverfin.com/reference](https://developer.silverfin.com/reference)
- Get started: [developer.silverfin.com/reference/get-started](https://developer.silverfin.com/reference/get-started)
- Support article: [Getting started with the Silverfin API](https://support.silverfin.com/en/support/solutions/articles/101000562670-getting-started-with-the-silverfin-api)

## Auth

OAuth 2.0 authorization code with a `client_id` and `client_secret`, requested by mail to <api@getsilverfin.com>
([Authentication](https://developer.silverfin.com/reference/authentication)).

- Authorize: `GET /oauth/authorize`, or `GET /f/:firm_id/oauth/authorize` to pre-select a firm, with `client_id`,
  `redirect_uri`, `scope` (space separated) and `response_type=code`. The user may grant access to another firm than
  the one requested; the redirect carries `code` and `authorized_firm_id`.
- Token: `POST /f/:firm_id/oauth/token` (always with the firm id) within 10 minutes, with `client_id`,
  `client_secret`, `code`, `redirect_uri` and `grant_type=authorization_code`; refresh with `refresh_token` and
  `grant_type=refresh_token`.
- Host: since the move to Visma Connect the reference recommends `https://connect.getsilverfin.com` for the OAuth
  URLs by default, `https://live.getsilverfin.com` only for firms that have not moved and do not use SSO, and the
  firm's own `https://<subdomain>.getsilverfin.com` for SSO. The token request uses the same host as the authorize
  request. The API itself is served from `https://live.getsilverfin.com/api/v4/f/:firm_id/...`
  ([Authentication](https://developer.silverfin.com/reference/authentication),
  [Access Token & Refresh Token](https://developer.silverfin.com/reference/post_f-firm-id-oauth-token)).
- Lifetimes: access token 2 hours, refresh token 60 days. Each refresh token can be used once; the old one is revoked
  as soon as the new access token is first used.
- Scopes (for example `administration:read`, `financials:read`, `communication:read`, `workflows:read`) are coupled
  to the application by Silverfin ([OAuth application scopes](https://developer.silverfin.com/reference/oauth-application-scopes)).
- Firms with a Silverfin account can also get a token for the interactive docs via the Integrations Hub
  ([Get started](https://developer.silverfin.com/reference/get-started)).
- API version 4 is current; version 3 is deprecated ([Authentication](https://developer.silverfin.com/reference/authentication)).

## MCP servers

No official one found (December 2026). Third-party: [Zapier Silverfin](https://zapier.com/mcp/silverfin) and
[Peliqan Silverfin MCP](https://peliqan.io/model-context-protocol/silverfin-mcp/) (the Peliqan page refused our
automated request, so its description is **unverified**). Not reviewed. This repo has its own server in
[packages/silverfin](../packages/silverfin).

## Data model in plain words

All paths below `/api/v4/f/:firm_id` ([API reference](https://developer.silverfin.com/reference)).

- **Firm**: the accounting office. Every call is scoped to a firm id (`/user/firm`).
- **Company**: a client file of the firm (`/companies`, filters for name, exact VAT number, exact registration number,
  file code, type, country and group).
- **Period**: a closing date of a company inside a fiscal year (`/companies/:id/periods`), with `public` and `locked`.
- **Accounts and balances**: the chart of accounts (`/companies/:id/accounts`) and the value per account in a period
  (`/companies/:id/periods/:id/financials/balances`), with internal and external adjustment amounts.
- **Adjustments**: correction entries booked in Silverfin (`.../financials/adjustments`).
- **Workflows and reconciliations**: the firm's closing files and working papers, with workflow status, results and
  preparation and review status (`.../workflows`, `.../reconciliations`).
- **Remarks, documents, people**: review notes and to-dos (`.../remarks`), permanent documents
  (`/companies/:id/permanent_folders/:id`), directors and shareholders (`/companies/:id/all_people`).

## Belgian specifics

- Which Belgian deliverables (annual accounts for the NBB, corporate tax) Silverfin templates cover, and how deeply,
  is **unverified** here; workflow and reconciliation names are the firm's own. See [belgium.md](belgium.md) for PCMN
  classes and VAT numbers.
- A company has a `vat` field, and the company list filters on the exact `vat_number` and `registration_number`
  ([List all companies](https://developer.silverfin.com/reference/getcompanies)). Use them to match against KBO, in
  the exact format the firm stored.

## Rate limits

At most one call in progress per company id; calls for different companies may run at the same time. A call for a
company that already has one in progress is rejected with HTTP 429; send it again when the first one is done
([API usage limits](https://developer.silverfin.com/reference/api-limits)). Lists take `page` and `per_page`
(default 200, or 10 for users, people and client meetings).

## Gotchas

- You need the firm's consent; an SME alone cannot hand over Silverfin access.
- Refresh tokens are single use: store the new one every time or you lock yourself out.
- Use the right OAuth host (`connect`, `live` or the firm's SSO subdomain); the API host stays `live`.
- Errors come back as JSON `{ "error": "message" }` with the HTTP status
  ([Authentication](https://developer.silverfin.com/reference/authentication)).
- The interactive docs pre-fill a token for the last firm you used; do not mistake it for production config
  ([Get started](https://developer.silverfin.com/reference/get-started)).
- Balances are per period and only as fresh as the last sync from the bookkeeping package.

## Good first questions

- "Which reconciliations of company X for year-end 2026 are not reviewed yet?"
- "Show the trial balance of company X for Q3, grouped by PCMN class."
- "Which to-dos are still open on company X this period?"
