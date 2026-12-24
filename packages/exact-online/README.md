# @belgian-mcp/exact-online

An MCP server for [Exact Online](https://www.exact.com/be), the cloud accounting and ERP package that many Belgian
SMEs and their accountants use. Your AI assistant (Claude, Cursor, ChatGPT connectors and others) can look up
relations, see who still has to pay and what you still have to pay, read sales invoices and ledger entries, build a
trial balance per PCMN class, and check bank entries, items, VAT codes and journals.

It is **read-only by default**. The two write tools (create a relation, create an open sales invoice) only appear when
you set `EXACT_ONLINE_ALLOW_WRITE=1`.

It talks to the Belgian environment `https://start.exactonline.be` unless you set another host.

> **Official MCP server?** As of December 2026 we found no MCP server published by Exact. Commercial and hosted
> connectors exist (CData, Apideck, Zapier); we have not reviewed them. This server runs on your machine with your own
> app registration and reads through the documented REST API.

## Tools

| Tool | What it returns | Writes |
| --- | --- | --- |
| `exact_online_get_current_user` | Who is logged in, and which division (company) is current. Use to check the connection. |  |
| `exact_online_list_divisions` | The divisions (companies) the logged-in user can reach, with number, name, VAT number and status. |  |
| `exact_online_search_accounts` | Find relations (customers and suppliers) by name, VAT number, code or email. |  |
| `exact_online_get_account` | One relation with all details, optionally with its open receivables and payables. |  |
| `exact_online_list_receivables` | Open customer items (unpaid sales invoices) with days overdue, totals and ageing buckets. |  |
| `exact_online_list_payables` | Open supplier items (unpaid purchase invoices) with days overdue, totals and ageing buckets. |  |
| `exact_online_get_aging` | Outstanding amounts per customer or per supplier, split over Exact's four age groups. |  |
| `exact_online_get_outstanding_overview` | Totals of outstanding and overdue invoices, to receive and to pay, in one call. |  |
| `exact_online_list_sales_invoices` | Sales invoices from the invoicing module by date, status, customer or number. |  |
| `exact_online_get_sales_invoice` | One sales invoice with its lines (items, quantities, prices, VAT). |  |
| `exact_online_list_sales_entries` | Sales invoices and credit notes as booked in the ledger, by date, customer or status. |  |
| `exact_online_list_purchase_entries` | Purchase invoices and credit notes as booked in the ledger, by date, supplier or status. |  |
| `exact_online_get_entry` | One sales or purchase entry with its ledger lines (G/L account, amount, VAT code). |  |
| `exact_online_list_gl_accounts` | The chart of accounts (G/L accounts) with code, name, type and VAT code. |  |
| `exact_online_list_transaction_lines` | Ledger lines (all journals) by date or period, G/L account, relation, journal or entry number. |  |
| `exact_online_get_trial_balance` | Debit, credit and balance per G/L account and per PCMN class for a reporting year. |  |
| `exact_online_get_profit_loss_overview` | Revenue, costs and result for the current period and year against the previous year. |  |
| `exact_online_list_bank_entries` | Bank statements booked in Exact: journal, period, opening and closing balance, status. |  |
| `exact_online_list_bank_entry_lines` | Bank statement lines: date, amount, description, linked relation and G/L account. |  |
| `exact_online_search_items` | Find items (products and services) by code or description, with prices, VAT code and stock. |  |
| `exact_online_list_vat_codes` | The VAT codes of the division with description, type and usage flags. |  |
| `exact_online_list_journals` | The journals (sales, purchase, bank, cash, general) with code, type and bank account. |  |
| `exact_online_list_financial_periods` | The financial periods with start and end date, so you know how the fiscal year is cut. |  |
| `exact_online_create_account` | Create a relation (customer and/or supplier). | yes |
| `exact_online_create_sales_invoice` | Create an open sales invoice with item lines for a customer (not printed, sent or booked). | yes |

Nothing here deletes or changes existing data, processes or sends invoices, books entries or makes payments.

## Get API access (one time)

Exact Online uses OAuth 2.0 with the authorization code grant. You register an app once and log in with it once.

1. Log in to Exact Online as a user who may manage app registrations. In the menu of your company go to
   **Company name > Import/Export > Other: App registrations > New**. Exact describes this route for a customer who
   wants an integration for their own environment in the FAQ on its
   [developer page](https://www.exact.com/benl/app-store/developer). Software vendors who connect several customers to
   one app register it in the App Store instead and need Exact's review
   ([Step 1. Get Client ID and Client Secret](https://support.exactonline.com/community/s/article/All-All-DNO-Content-oauth-eol-oauth-devstep1)).
2. Give the app a name and a redirect URI. Exact requires a **public https URL; localhost is not accepted** (same
   page). Use an https address you control, for example `https://<your-domain>/exact/callback`. The page behind it
   does not need to exist: you only copy the address you land on. If you run the HTTP server below, use
   `https://<host>/oauth/callback`.
3. Exact shows the client ID and the client secret. Copy them into `.env`:

   ```sh
   cp .env.example .env
   # fill EXACT_ONLINE_CLIENT_ID and EXACT_ONLINE_CLIENT_SECRET
   # set EXACT_ONLINE_REDIRECT_URI to exactly the redirect URI you registered
   ```

4. Log in once:

   ```sh
   npm install
   npm run auth
   ```

   Open the printed link, log in to Exact Online and approve (you can also choose which divisions the app may reach).
   Your browser then goes to your redirect URI with `?code=...`. The code is valid for three minutes and works once.
   Copy the full URL from the address bar and run:

   ```sh
   npm run auth -- --code "<that URL>"
   ```

   The tokens are saved in `TOKEN_DIR` (default `~/.belgian-mcp/exact-online/exact-online-tokens.json`, mode 0600).

The user who logs in decides what the server can see: it reaches the divisions that user has access to and allowed
for the app, and the data that user's role allows.

Exact's token rules ([Step 3](https://support.exactonline.com/community/s/article/All-All-DNO-Content-oauth-eol-oauth-devstep3),
[Step 4](https://support.exactonline.com/community/s/article/All-All-DNO-Content-oauth-eol-oauth-devstep4)): an
access token lives 600 seconds; a new one can only be requested 570 seconds after the previous one; every refresh
returns a new refresh token and the old one stops working; a refresh token expires after 30 days without use. The
server therefore refreshes only after 570 seconds, writes the token file atomically and locks it during a refresh, so
a stdio server and an HTTP server can share one `TOKEN_DIR`. Do not copy the token file to a second machine that also
refreshes. If you see "refresh token rejected", run `npm run auth` again.

## Run it locally (stdio)

```sh
npm install
npm run build
```

Claude Code:

```sh
claude mcp add exact-online -e EXACT_ONLINE_CLIENT_ID=... -e EXACT_ONLINE_CLIENT_SECRET=... -- node /path/to/belgian-mcp/packages/exact-online/dist/cli.js
```

Claude Desktop or Cursor (`claude_desktop_config.json` / `.cursor/mcp.json`):

```json
{
  "mcpServers": {
    "exact-online": {
      "command": "node",
      "args": ["/path/to/belgian-mcp/packages/exact-online/dist/cli.js"],
      "env": {
        "EXACT_ONLINE_CLIENT_ID": "...",
        "EXACT_ONLINE_CLIENT_SECRET": "...",
        "EXACT_ONLINE_DIVISION": "",
        "EXACT_ONLINE_ALLOW_WRITE": "0"
      }
    }
  }
}
```

Once published to npm, `npx -y @belgian-mcp/exact-online` replaces the `node .../dist/cli.js` path
(`belgian-mcp-exact-online auth` for the login).

## Run it remote (streamable HTTP)

```sh
export MCP_ACCESS_KEY=$(openssl rand -hex 32)   # required, the server refuses to start without it
export PUBLIC_URL=https://exact-mcp.example.com
npm run build && npm run start:http             # or: belgian-mcp-exact-online http
```

- MCP endpoint: `POST /mcp` with `Authorization: Bearer <MCP_ACCESS_KEY>`, or `POST /mcp/<MCP_ACCESS_KEY>` for clients
  that only take a URL.
- First login on the server (`PUBLIC_URL` must be https): register `https://<host>/oauth/callback` as redirect URI on your app, then open
  `https://<host>/auth/<MCP_ACCESS_KEY>` in a browser (needs `PUBLIC_URL`). Or run `npm run auth` elsewhere and seed
  the server with `EXACT_ONLINE_REFRESH_TOKEN` (used once, when no token file exists).
- Put `TOKEN_DIR` on a persistent volume: the refresh token rotates and must survive restarts.
- `GET /health` reports liveness.

## Hosted on mcp.vandam.ai

`https://mcp.vandam.ai/exact-online/mcp`, with your own Exact account sent as headers on every request (nothing is stored):

- `X-Exact-Online-Access-Token`: a current OAuth access token (required; Exact tokens live 10 minutes and are not
  refreshed here)
- `X-Exact-Online-Base-Url` (optional, e.g. `https://start.exactonline.nl`; only Exact hosts are accepted) and
  `X-Exact-Online-Division` (optional)

VANDAM client links connect once in the browser and keep the rotating refresh token in VANDAM's encrypted token
database. Hosted routes are always read-only: the write tools are never registered there.

## Environment

See [`.env.example`](.env.example). Secrets only come from the environment, never from files in the repo.

## What was checked against Exact's documentation, and what was not

Checked on 24 December 2026 against the official REST reference
(<https://start.exactonline.be/docs/HlpRestAPIResources.aspx> and the detail page of each resource): every resource
path and HTTP method, every property name the tools select, filter on or send, the function parameter `accountId` of
`ReceivablesListByAccount` and `PayablesListByAccount`, the status and type codes quoted in tool descriptions, the
mandatory fields of the two write tools, the 18-character padding of account codes, the fields that may be filtered
on where Exact restricts filtering (relations, items, transaction lines, sales invoices and their lines), the rule
that `FinancialYear` and `FinancialPeriod` filter only together, `/api/v1/current/Me`, and the OData literal forms
`guid'...'` and `datetime'...'` used in the reference's own examples.

Checked against Exact's developer articles on support.exactonline.com:
[OAuth steps 1 to 4](https://support.exactonline.com/community/s/article/All-All-DNO-Content-oauth-eol-oauth-devstep2)
(the parameters `client_id`, `redirect_uri`, `response_type=code`, `code`, `grant_type`, `refresh_token`,
`client_secret`, form-encoded POST to `/api/oauth2/token`, the https-only redirect URI, the 600-second lifetime, the
570-second rule, rotation and the 30-day expiry);
[API limits](https://support.exactonline.com/community/s/article/All-All-DNO-Simulation-gen-apilimits) (60 per
minute, 5,000 per day, HTTP 429, the headers `X-RateLimit-Minutely-Remaining` and `X-RateLimit-Remaining`, the
error limit, mandatory filtering);
[Restrictions](https://support.exactonline.com/community/s/article/All-All-DNO-Content-rest-restrictions) (60 rows
per page with a `__next` link, no parallel calls, no retries on functional errors);
[Response codes](https://support.exactonline.com/community/s/article/All-All-DNO-Content-respcodeserrorhandling)
(500 is mostly a validation error, 503 means try later, an empty list when the user lacks rights, the
"access_token not expired" answer); and [Exact Online sites](https://support.exactonline.com/community/s/article/All-All-DNO-Content-exactonline-sites)
(one host per country, `https://start.exactonline.be` for Belgium, maintenance from 4:00 to 4:30 CET).

**Unverified** (not found on a primary source; these follow OData and OAuth 2.0 conventions):

- The `state` parameter on the authorization request. Exact's example does not show it; the HTTP login flow sends it
  and checks it on return.
- The JSON envelope `{ "d": { "results": [...], "__next": "..." } }` and `/Date(ms)/` date values. Exact's OData
  article shows `d`, `results` and `__next`; the date format is OData's JSON convention.
- The error body `{ "error": { "message": { "value": "..." } } }`. When Exact answers differently the client shows the
  raw body.
- `substringof('text',Field) eq true`, used for searching by part of a name or description.
- `$select` on the `read/financial/...` resources.
- Whether amounts on payables and credit lines are negative or positive. Tools return amounts with the sign Exact gives.

If one of these turns out different on your account, the tool returns Exact's HTTP status and message; it does not
fall back to another path.

## Development

```sh
npm test        # offline: vitest with a fake Exact Online API, no network
npm run build
```

See [AGENTS.md](AGENTS.md) for what an AI agent should know about Exact Online's data.

## Licence

MIT. Not affiliated with or endorsed by Exact.
