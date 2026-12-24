# @belgian-mcp/silverfin

An MCP server for [Silverfin](https://www.silverfin.com), the closing and reporting platform that many Belgian
accounting firms use for year-end work, reconciliations and working papers. Your AI assistant (Claude, Cursor, ChatGPT
connectors and others) can look up the firm's client companies, read periods and trial balances, see which
reconciliations are prepared and reviewed, follow workflow status, and read remarks, to-dos and documents.

Silverfin is a tool of the **accounting firm**. The connection is scoped to one firm, and a user of that firm has to
approve it. An SME that is a client of a firm cannot connect on its own.

It is **read-only by default**. Write tools (post a remark or a comment, mark a to-do done, book an adjustment) only
appear when you set `SILVERFIN_ALLOW_WRITE=1`.

> **Official MCP server?** As of December 2026 we found no MCP server published by Silverfin. Hosted third-party
> connectors exist (for example Zapier and Peliqan); we did not review them.

## Tools

| Tool | What it returns | Writes |
| --- | --- | --- |
| `silverfin_get_current_user` | The logged-in user and the firm the connection is scoped to. Use it to check the connection. | |
| `silverfin_search_companies` | Client companies by name, VAT number, registration number, file code, type, country or group. | |
| `silverfin_get_company` | One client company with all fields, including which bookkeeping package it syncs from. | |
| `silverfin_list_company_people` | Directors and shareholders of a client company as recorded in Silverfin. | |
| `silverfin_list_periods` | Periods of a company, newest first, with fiscal year, public flag and lock state. | |
| `silverfin_list_accounts` | Chart of accounts of a company: number, name, type, original number from the bookkeeping package. | |
| `silverfin_get_trial_balance` | Balance per account for one period, with totals per account type and per first digit of the account number. | |
| `silverfin_list_account_reviews` | Per account in a period: value, starred flag, who prepared and who reviewed it, counts per status. | |
| `silverfin_list_adjustments` | Adjustment entries the firm booked in Silverfin for a period, with their lines. | |
| `silverfin_list_workflows` | Workflows of a company in a period, each with its current status in English, Dutch and French. | |
| `silverfin_list_reconciliations` | Reconciliations (working papers) of a period with preparation and review status and counts per status. | |
| `silverfin_get_reconciliation_results` | The named results a reconciliation template calculated for a period. | |
| `silverfin_list_reports` | Reports available for a company in a period. | |
| `silverfin_get_report_results` | The named results of one report in a period. | |
| `silverfin_list_remarks` | Remarks and to-dos on a period, with filters for to-dos, open or done, owner and "since". | |
| `silverfin_list_remark_comments` | The replies under one remark. | |
| `silverfin_list_open_transactions` | Currently open payables and receivables of a company, as Silverfin returns them. | |
| `silverfin_list_documents` | Contents of one folder of a company's permanent documents, with expiring download links. | |
| `silverfin_list_client_meetings` | Completed client meetings of a company with title, summary and counts. | |
| `silverfin_list_users` | Active users of the firm, or the users with access to one company. | |
| `silverfin_list_firm_workflows` | The workflow templates the firm uses. | |
| `silverfin_create_remark` | Post a remark or to-do on a period. Followers of the file, which can include the client, can be notified. | yes |
| `silverfin_add_remark_comment` | Reply to a remark. Followers of the remark, which can include the client, can be notified. | yes |
| `silverfin_set_remark_done` | Mark a to-do remark as done, or reopen it. | yes |
| `silverfin_create_adjustment` | Book an adjustment entry in a period. This changes the closing figures of the client file. | yes |

Nothing here deletes data, creates or archives companies, manages users, uploads documents or transactions, changes
templates, or locks periods. Silverfin moves no money, so there are no payment tools.

## Get API access

Silverfin uses OAuth2 (authorization code). You need a `client_id` and `client_secret`, and a user of the firm who
approves the connection.

1. Ask Silverfin for API credentials. The [Authentication page](https://developer.silverfin.com/reference/authentication)
   says to request `client_id` and `client_secret` by mail to <api@getsilverfin.com>. The
   [Get started page](https://developer.silverfin.com/reference/get-started) describes the two routes: firms with a
   Silverfin account can explore the API from the [Integrations Hub](https://integrations.getsilverfin.com), and others
   ask Silverfin for credentials for the integration they want to build. There is no self-service page that creates an
   OAuth application, so expect a short mail exchange.
2. In that request, give the redirect URI `http://localhost:8765/callback` (or your own, then set
   `SILVERFIN_REDIRECT_URI` to the same value; for HTTP mode on a server also `https://<your-host>/oauth/callback`),
   and the scopes you need. Scopes are coupled to the application by Silverfin
   ([scopes page](https://developer.silverfin.com/reference/oauth-application-scopes)). The read tools use:
   `user:profile user:email administration:read financials:read financials:transactions:read workflows:read communication:read permanent_documents:read client_meetings:read`.
   The write tools also need `communication:write` and `financials:write`. If your application has fewer scopes, set
   `SILVERFIN_SCOPES` to the ones you have; tools that need a missing scope then answer with Silverfin's 403 message.
3. Copy the credentials into `.env` (copy `.env.example`):

   ```sh
   cp .env.example .env
   # fill SILVERFIN_CLIENT_ID and SILVERFIN_CLIENT_SECRET
   # optional: SILVERFIN_FIRM_ID (the number after /f/ in Silverfin URLs) to pre-select your firm at login
   ```

4. Log in once:

   ```sh
   npm install
   npm run auth
   ```

   Open the printed link, sign in (firms that moved to Visma Connect sign in there, with a passkey, 2FA or single
   sign-on), pick the firm and approve. The login and the token refresh go to `https://connect.getsilverfin.com`,
   which the reference recommends as the default since the move to Visma Connect. Set `SILVERFIN_AUTH_URL` to
   `https://live.getsilverfin.com` for a firm that has not moved and does not use SSO, or to
   `https://<subdomain>.getsilverfin.com` when users sign in with SSO on the firm's own subdomain
   ([Authentication](https://developer.silverfin.com/reference/authentication)). The API calls themselves always go to
   `https://live.getsilverfin.com` (`SILVERFIN_BASE_URL`). Silverfin redirects back with a `code` and an `authorized_firm_id`. The tokens
   and the firm id are saved in `TOKEN_DIR` (default `~/.belgian-mcp/silverfin/silverfin-tokens.json`, mode 0600).
   On a remote machine without a browser: open the link on your laptop, copy the full URL you are redirected to (the
   page will not load, that is fine), and run `npm run auth -- --code "<that URL>"`. The code is valid for 10 minutes.

Access tokens are valid for 2 hours and refresh tokens for 60 days. Refresh tokens are **single use**: every refresh
returns a new pair, and the old refresh token is revoked as soon as the new access token is first used. The server writes the token file atomically and locks it during a refresh, so a stdio server and an
HTTP server can share one `TOKEN_DIR`. Do not copy the token file to a second machine that also refreshes. If the
server is not used for 60 days, or a refresh token is rejected, run `npm run auth` again.

One login covers one firm. To work with a second firm, run a second server with its own `TOKEN_DIR`.

## Run it locally (stdio)

```sh
npm install
npm run build
```

Claude Code:

```sh
claude mcp add silverfin -e SILVERFIN_CLIENT_ID=... -e SILVERFIN_CLIENT_SECRET=... -- node /path/to/belgian-mcp/packages/silverfin/dist/cli.js
```

Claude Desktop or Cursor (`claude_desktop_config.json` / `.cursor/mcp.json`):

```json
{
  "mcpServers": {
    "silverfin": {
      "command": "node",
      "args": ["/path/to/belgian-mcp/packages/silverfin/dist/cli.js"],
      "env": {
        "SILVERFIN_CLIENT_ID": "...",
        "SILVERFIN_CLIENT_SECRET": "...",
        "SILVERFIN_ALLOW_WRITE": "0"
      }
    }
  }
}
```

Once published to npm, `npx -y @belgian-mcp/silverfin` replaces the `node .../dist/cli.js` path
(`belgian-mcp-silverfin auth` for the login).

## Run it remote (streamable HTTP)

```sh
export MCP_ACCESS_KEY=$(openssl rand -hex 32)   # required, the server refuses to start without it
export PUBLIC_URL=https://silverfin-mcp.example.com
npm run build && npm run start:http             # or: belgian-mcp-silverfin http
```

- MCP endpoint: `POST /mcp` with `Authorization: Bearer <MCP_ACCESS_KEY>`, or `POST /mcp/<MCP_ACCESS_KEY>` for clients
  that only take a URL.
- First login on the server: open `https://<host>/auth/<MCP_ACCESS_KEY>` in a browser (needs `PUBLIC_URL` and the
  `/oauth/callback` redirect URI on your application), or run `npm run auth` elsewhere and seed the server with
  `SILVERFIN_REFRESH_TOKEN` plus `SILVERFIN_FIRM_ID` (used once, when no token file exists).
- Put `TOKEN_DIR` on a persistent volume: the refresh token rotates and must survive restarts.
- `GET /health` reports liveness.

## Hosted on mcp.vandam.ai

`https://mcp.vandam.ai/silverfin/mcp`, with your own Silverfin account sent as headers on every request (nothing is stored):

- `X-Silverfin-Access-Token`: a current OAuth access token (required; Silverfin tokens live 2 hours and are not
  refreshed here)
- `X-Silverfin-Firm-Id`: the firm id the token was granted for (required)
- `X-Silverfin-Language` (optional: nl, fr, en), `X-Silverfin-Base-Url` and `X-Silverfin-Auth-Url` (optional; only
  `*.getsilverfin.com` hosts are accepted)

VANDAM client links connect once in the browser and keep the single-use refresh token in VANDAM's encrypted token
database (Upstash), rotated under a lock. Hosted routes are always read-only: the write tools are never registered there.

## Environment

See [`.env.example`](.env.example). Secrets only come from the environment, never from files in the repo.

## What is verified and what is not

Every endpoint, parameter and response field used here was read from the official reference at
<https://developer.silverfin.com/reference> on 15 December 2026 and checked again against the reference on
24 December 2026 (the OAuth host was changed to `connect.getsilverfin.com` after that check). The server was tested offline only, against
synthetic fixtures shaped after the documented schemas; it has not been run against a live Silverfin firm.

**Unverified** (not stated on a primary source):

- The field names of the token response. The reference documents the request of `POST /f/{firm_id}/oauth/token` but
  not the response body. The client expects the standard OAuth2 fields `access_token` and `refresh_token`, and uses
  `expires_in` when present (otherwise the documented 2 hours).
- Whether the token endpoint accepts its parameters only in the query string. The reference lists them as query
  parameters, and the client sends them that way.
- The `state` parameter on the authorize URL. The reference lists `client_id`, `redirect_uri`, `response_type` and
  `scope`. The client adds a standard OAuth2 `state` and checks it on the way back.
- The maximum `per_page`. The reference gives only defaults (200 for most lists, 10 for users, people and client
  meetings). The client asks exactly the default size and reads more pages when needed.
- The response shape of open transactions (`silverfin_list_open_transactions`): the reference gives no schema, so the
  tool passes the rows through unchanged and assumes a JSON list.
- The sign convention of balances (which side is negative). The reference shows values as decimal strings without
  saying it. Read the signs from the data.
- Whether an adjustment must balance to zero. The reference does not say; Silverfin's answer is returned as is.
- Who gets notified about a new remark or comment. The reference documents followers but not notification rules.
- That the API itself (`/api/v4/...`) must stay on `live.getsilverfin.com` when the login uses `connect` or an SSO
  subdomain. The reference lists only `https://live.getsilverfin.com` as the API server and only moves the OAuth URLs.
- That `SILVERFIN_BASE_URL` can point at a sandbox host. The reference mentions a sandbox only in its Postman notes.

## Development

```sh
npm test        # offline: vitest with a fake Silverfin API, no network
npm run build
```

See [AGENTS.md](AGENTS.md) for what an AI agent should know about Silverfin's data.

## Licence

MIT. Not affiliated with or endorsed by Silverfin or Visma.
