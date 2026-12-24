# @belgian-mcp/teamleader

An MCP server for [Teamleader Focus](https://www.teamleader.eu), the Belgian CRM, invoicing and project tool.
Your AI assistant (Claude, Cursor, ChatGPT connectors and others) can look up companies and people, read the sales pipeline,
see which invoices are open or overdue, and check quotations, projects and tracked time.

It is **read-only by default**. Write tools (create a contact, company or deal, add a note, schedule a call or meeting,
move a deal to another phase) only appear when you set `TEAMLEADER_ALLOW_WRITE=1`.

> **Official MCP server?** As of December 2026 Teamleader does not publish its own MCP server. Hosted connectors exist
> (for example Composio, Pipedream, Peliqan, StackOne) and several community packages on npm wrap the full API with
> 40 to 100+ tools. This one is smaller on purpose: about 20 read tools shaped around the questions a Belgian SME asks
> (pipeline per phase, overdue invoices with ageing, hours per project), runs on your machine with your own OAuth app,
> and never writes unless you switch that on. If Teamleader releases an official server, prefer it for breadth.

## Tools

| Tool | What it returns | Writes |
| --- | --- | --- |
| `teamleader_get_current_user` | The logged-in user and account. Use it to check the connection. | |
| `teamleader_search_companies` | Companies by name, VAT number, email, phone or tag, with KBO number, city, Peppol address. | |
| `teamleader_search_contacts` | People by name, email or phone, or all people of one company. | |
| `teamleader_get_contact` | One contact with all details and linked companies. | |
| `teamleader_get_company` | One company with its people, deals (with phase names) and invoices (with days overdue). | |
| `teamleader_list_deals` | Deals by status, phase, pipeline, owner, customer or expected closing date. | |
| `teamleader_get_deal` | One deal with phase history, quotations and lost reason. | |
| `teamleader_list_pipelines` | Pipelines and their phases in flow order (the ids you need for filters and moves). | |
| `teamleader_get_pipeline_summary` | Open deals per phase: count, total value, weighted value, past closing date. | |
| `teamleader_list_open_invoices` | Unpaid invoices, oldest due first, days overdue, totals and ageing buckets (1-30, 31-60, 61-90, 90+). | |
| `teamleader_list_invoices` | Invoices by status, customer, deal, project or date range. | |
| `teamleader_get_invoice` | One invoice with lines, VAT per rate, payments and structured payment reference. | |
| `teamleader_list_quotations` | Quotations with status and totals, optionally only those of one deal. | |
| `teamleader_get_quotation` | One quotation with text, lines and totals. | |
| `teamleader_list_projects` | Projects (new Projects module) with hours tracked vs budget, billed, unbilled, margin. | |
| `teamleader_get_project` | One project plus hours tracked on it per person. | |
| `teamleader_list_time_tracked` | Tracked time in a period with hours per user, per day, invoiceable vs not. | |
| `teamleader_list_users` | Your team members (id, name, email, function). | |
| `teamleader_list_events` | Calendar events in a period, per user or linked to a company, contact or deal. | |
| `teamleader_list_activity_types` | Activity types (meeting, call, ...) needed to create events. | |
| `teamleader_create_company` | Create a company. | yes |
| `teamleader_create_contact` | Create a contact, optionally linked to a company with a position. | yes |
| `teamleader_add_note` | Add a note to a company, contact, deal, invoice, quotation or project. | yes |
| `teamleader_schedule_call` | Schedule a call with a company or contact, optionally for a deal. | yes |
| `teamleader_create_event` | Create a calendar event linked to a company, contact or deal. | yes |
| `teamleader_create_deal` | Create a deal for a company or contact in a chosen phase. | yes |
| `teamleader_move_deal_phase` | Move a deal to another phase. | yes |

Nothing here deletes data, sends invoices or quotations, books invoices, or marks deals won or lost.

## Get API access (one time, about 5 minutes)

Teamleader uses OAuth2. You create your own private "integration" and log in with it once.

1. Log in to Teamleader Focus as an admin and open the Marketplace build page:
   <https://marketplace.focus.teamleader.eu/eu/en/build/integrations> (linked from the
   [authentication docs](https://developer.focus.teamleader.eu/docs/authentication)).
2. Create a new integration. Give it a name (for example "AI assistant").
3. Add the redirect URI `http://localhost:8765/callback` (or your own, then set `TEAMLEADER_REDIRECT_URI` to the same value).
   For HTTP mode on a server, add `https://<your-host>/oauth/callback` too.
4. Select the scopes you need: at least contacts, companies, deals, invoices, quotations, projects, time tracking, users,
   calendar/events. Add write scopes only if you plan to enable write tools.
5. Copy the client id and client secret into `.env` (copy `.env.example`):

   ```sh
   cp .env.example .env
   # fill TEAMLEADER_CLIENT_ID and TEAMLEADER_CLIENT_SECRET
   ```

6. Log in once:

   ```sh
   npm install
   npm run auth
   ```

   Open the printed link, approve, and you land back on localhost. The tokens are saved in `TOKEN_DIR`
   (default `~/.belgian-mcp/teamleader/teamleader-tokens.json`, mode 0600).
   On a remote machine without a browser: open the link on your laptop, copy the URL you are redirected to
   (the page will not load, that is fine), and run `npm run auth -- --code "<that URL>"`.

Teamleader refresh tokens are **single use**: every refresh returns a new one and the old one stops working.
The server writes the token file atomically and locks it during a refresh, so a stdio server and an HTTP server can
share one `TOKEN_DIR`. Do not copy the token file to a second machine that also refreshes, or one of them will be logged out.
If that happens, run `npm run auth` again.

## Run it locally (stdio)

```sh
npm install
npm run build
```

Claude Code:

```sh
claude mcp add teamleader -e TEAMLEADER_CLIENT_ID=... -e TEAMLEADER_CLIENT_SECRET=... -- node /path/to/belgian-mcp/packages/teamleader/dist/cli.js
```

Claude Desktop or Cursor (`claude_desktop_config.json` / `.cursor/mcp.json`):

```json
{
  "mcpServers": {
    "teamleader": {
      "command": "node",
      "args": ["/path/to/belgian-mcp/packages/teamleader/dist/cli.js"],
      "env": {
        "TEAMLEADER_CLIENT_ID": "...",
        "TEAMLEADER_CLIENT_SECRET": "...",
        "TEAMLEADER_ALLOW_WRITE": "0"
      }
    }
  }
}
```

Once published to npm, `npx -y @belgian-mcp/teamleader` replaces the `node .../dist/cli.js` path
(`belgian-mcp-teamleader auth` for the login).

## Run it remote (streamable HTTP)

```sh
export MCP_ACCESS_KEY=$(openssl rand -hex 32)   # required, the server refuses to start without it
export PUBLIC_URL=https://teamleader-mcp.example.com
npm run build && npm run start:http             # or: belgian-mcp-teamleader http
```

- MCP endpoint: `POST /mcp` with `Authorization: Bearer <MCP_ACCESS_KEY>`, or `POST /mcp/<MCP_ACCESS_KEY>` for clients
  that only take a URL.
- First login on the server: open `https://<host>/auth/<MCP_ACCESS_KEY>` in a browser (needs `PUBLIC_URL` and the
  `/oauth/callback` redirect URI on your integration), or run `npm run auth` elsewhere and seed the server with
  `TEAMLEADER_REFRESH_TOKEN` (used once, when no token file exists).
- Put `TOKEN_DIR` on a persistent volume: the refresh token rotates and must survive restarts.
- `GET /health` reports liveness.

## Hosted on mcp.vandam.ai

Endpoint: `https://mcp.vandam.ai/teamleader/mcp`. Send your own Teamleader access token on every request as the
header `X-Teamleader-Access-Token`. It is not stored and not refreshed, so send a fresh one when it expires (about an
hour). VANDAM client links log in once through the browser instead; their rotating refresh token is kept in VANDAM's
encrypted token database (Upstash Redis). Hosted routes are always read-only: write tools are never registered.

## Environment

See [`.env.example`](.env.example). Secrets only come from the environment, never from files in the repo.

## Development

```sh
npm test        # offline: vitest with a fake Teamleader API, no network
npm run build
```

Endpoints follow the official reference at <https://developer.focus.teamleader.eu/docs/api>.
See [AGENTS.md](AGENTS.md) for what an AI agent should know about Teamleader's data.

## Licence

MIT. Not affiliated with or endorsed by Teamleader.
