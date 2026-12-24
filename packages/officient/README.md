# @belgian-mcp/officient

An MCP server for [Officient](https://www.officient.io) (now Exact Officient), the Belgian HR platform for employee
data, time off, wages, contracts, assets and fleet. Your AI assistant (Claude, Cursor, ChatGPT connectors and others)
can look up employees, see who is off next week, check how much leave someone has left, and read wages, contracts,
company cars, expenses and Dimona declarations.

It is **read-only by default**. Write tools (add a person, set a role, add or delete a calendar event, request a
contract signature) only appear when you set `OFFICIENT_ALLOW_WRITE=1`.

HR data is personal data. National number, bank account, civil state and dependants are hidden unless the agent asks
for them explicitly, and the change log returns field names without values by default. Give the token only the scopes
you want an assistant to have.

> **Official MCP server?** As of December 2026 no official Officient MCP server was found. The API reference does
> describe two optional analytics headers for MCP callers, `X-Officient-Client-Type: mcp` and `X-Officient-Tool-Name`
> ([example](https://apidocs.officient.io/reference/your-account)); this server sends both. Other MCP options exist:
> the community [officient-mcp-server](https://github.com/bitterpanda63/officient-mcp-server) (MIT), and hosted
> connectors from [StackOne](https://www.stackone.com/connectors/officient/mcp/) and
> [Apideck](https://www.apideck.com/mcp-server/officient-io). If Exact releases an official server, prefer it.

## Tools

| Tool | What it returns | Writes |
| --- | --- | --- |
| `officient_get_account` | The connected account: company id, name, subdomain. Use it to check the connection. | |
| `officient_list_people` | All people with id, name, work email, role, archived flag and payroll link. | |
| `officient_search_people` | People by partial name, exact email or national number, with which field matched. | |
| `officient_get_person` | One profile: contact details, address, team, role, manager, employment dates, custom fields. Sensitive fields only on request. | |
| `officient_list_teams` | Teams (id and name). | |
| `officient_get_person_calendar` | One person's time off, sick days, overtime and public holidays for a year, month or day, with totals per event name. | |
| `officient_list_absences` | Who is off between two dates, across all active people or a chosen set. | |
| `officient_get_leave_balances` | Per leave type: the yearly limit, and the minutes already booked (approved and pending). | |
| `officient_list_leave_types` | The custom event types of a year (holiday, overtime, ...) with ids and payroll codes. | |
| `officient_list_leave_requests` | Calendar requests, pending or closed, with the requester. | |
| `officient_get_leave_request` | One request with its days, durations and outcome per day. | |
| `officient_get_wage` | Current wage, estimated employer cost and weekly schedule, or the full wage history. | |
| `officient_list_contracts` | Contract documents (id, name, person), optionally for one person. | |
| `officient_get_contract` | One contract with signatures and dates; optionally a PDF link that is valid for 30 seconds. | |
| `officient_list_assets` | Assets (laptops, phones, keycards) with owner, price, serial number. | |
| `officient_list_vehicles` | Fleet: cars, motorbikes and bicycles with owner and plate. | |
| `officient_get_vehicle` | One vehicle by id or plate: fuel, CO2, contract type, catalogue value, yearly cost, custom fields. | |
| `officient_list_documents` | Document metadata for a person, asset or vehicle. Never file contents. | |
| `officient_list_expenses` | Approved expenses of a year or month with totals per person and payout status. | |
| `officient_list_dimonas` | Belgium: the Dimona declarations of one person (IN, OUT, status, contract dates). | |
| `officient_list_people_changes` | Which personal data fields changed in the last 1 to 7 days, per person. | |
| `officient_add_person` | Create a person (name, emails, phone). No wage, contract or Dimona is created. | yes |
| `officient_set_person_role` | Set a person's role (function title) from a start date. | yes |
| `officient_add_calendar_event` | Add sick days, education days or custom events (holiday, overtime) to a calendar. | yes |
| `officient_delete_calendar_event` | Remove one event from a calendar. Cannot be undone through the API. | yes |
| `officient_request_contract_signature` | Send the signers an email invitation from Officient to sign an existing contract. | yes |

Nothing here edits wages, personal details, assets or vehicles, uploads or deletes documents, grants wage components,
unlocks a payroll month, or moves money. `officient_request_contract_signature` is the only tool that sends something
to a person outside the conversation, and it is write-gated.

## Get API access

All steps come from the official [authentication page](https://apidocs.officient.io/docs/getting-started).
You need an Officient admin login. There are two ways; the first is enough for your own company.

### Option A: temporary access token (your own account)

1. Log in to Officient as admin, click your avatar at the top right, then **Developers**
   (<https://app.officient.io/developer>).
2. Create a new client app if none exists.
3. Generate a temporary access token in that interface.
4. Put it in `.env` (copy `.env.example`) as `OFFICIENT_ACCESS_TOKEN`.

The docs do not say how long a temporary token lives (**unverified**). When it expires the server answers with a
clear 401 error that tells you to generate a new one. For a setup that keeps working, use option B.

### Option B: OAuth2 with your own client app

1. On <https://app.officient.io/developer>, create a client app and enter the OAuth callback URL
   `http://localhost:8765/callback` (for HTTP mode on a server: `https://<your-host>/oauth/callback`).
2. Select the [scopes](https://apidocs.officient.io/docs/scopes) the app may use. Read tools use `basics:read`,
   `personal.info:read`, `calendar:read`, `wages:read`, `contracts:read`, `documents` read, `expenses:read` and
   `legal:read`. Leave out what an assistant should not see (for example wages). Add `basics:write`,
   `calendar:write` and the contracts write scope only if you plan to enable write tools.
3. Copy the client id and client secret into `.env` as `OFFICIENT_CLIENT_ID` and `OFFICIENT_CLIENT_SECRET`.
4. Log in once:

   ```sh
   npm install
   npm run auth
   ```

   Open the printed link (`https://app.officient.io/authorize?client_id=...&state=...`), approve, and you land back
   on localhost. The tokens are saved in `TOKEN_DIR` (default `~/.belgian-mcp/officient/officient-tokens.json`,
   mode 0600). On a machine without a browser: open the link on your laptop, copy the URL you are redirected to, and
   run `npm run auth -- --code "<that URL>"`.

An unverified client app can only connect to your own account. To connect other companies' accounts, Officient has
to verify the app; contact them via chat or <support@officient.io>
([docs](https://apidocs.officient.io/docs/getting-started)).

### Sandbox

Officient recommends a sandbox account while developing. Request one at <OfficientProduct@exact.com>
([docs](https://apidocs.officient.io/docs/getting-started)).

## Run it locally (stdio)

```sh
npm install
npm run build
```

Claude Code:

```sh
claude mcp add officient -e OFFICIENT_ACCESS_TOKEN=... -- node /path/to/belgian-mcp/packages/officient/dist/cli.js
```

Claude Desktop or Cursor (`claude_desktop_config.json` / `.cursor/mcp.json`):

```json
{
  "mcpServers": {
    "officient": {
      "command": "node",
      "args": ["/path/to/belgian-mcp/packages/officient/dist/cli.js"],
      "env": {
        "OFFICIENT_CLIENT_ID": "...",
        "OFFICIENT_CLIENT_SECRET": "...",
        "OFFICIENT_ALLOW_WRITE": "0"
      }
    }
  }
}
```

Once published to npm, `npx -y @belgian-mcp/officient` replaces the `node .../dist/cli.js` path
(`belgian-mcp-officient auth` for the login).

## Run it remote (streamable HTTP)

```sh
export MCP_ACCESS_KEY=$(openssl rand -hex 32)   # required, the server refuses to start without it
npm run build && npm run start:http             # or: belgian-mcp-officient http
```

- MCP endpoint: `POST /mcp` with `Authorization: Bearer <MCP_ACCESS_KEY>`, or `POST /mcp/<MCP_ACCESS_KEY>` for clients
  that only take a URL.
- OAuth login on the server: set the callback URL of your client app to `https://<host>/oauth/callback`, then open
  `https://<host>/auth/<MCP_ACCESS_KEY>` in a browser. Or run `npm run auth` elsewhere and seed the server with
  `OFFICIENT_REFRESH_TOKEN` (used when no token file exists).
- Put `TOKEN_DIR` on a persistent volume so the login survives restarts.
- `GET /health` reports liveness.

Anyone with the access key can read HR data through this server. Treat the key like a password and serve it over HTTPS only.

## Hosted on mcp.vandam.ai

Use it without running anything: point your MCP client at `https://mcp.vandam.ai/officient/mcp` and send your own Officient access token on every request as header `X-Officient-Access-Token` (a temporary token from https://app.officient.io/developer). Nothing is stored. VANDAM client links connect once with OAuth instead; their tokens live in VANDAM's encrypted token database. Hosted routes are read-only: write tools are never registered there, whatever `OFFICIENT_ALLOW_WRITE` says.

## Errors and retries

Officient errors come back as tool errors with the HTTP status and Officient's message (`reason_phrase`, or the OAuth
`error` and `error_description`). An empty HTTP 429 is retried after one 5-second window. A 5xx or network error is
retried for read calls only: writes (adding a person or event, deleting an event, requesting a signature) are never
sent twice automatically, so after such an error check in Officient whether the change went through.

## Environment

See [`.env.example`](.env.example). Secrets only come from the environment, never from files in the repo.
When `OFFICIENT_ACCESS_TOKEN` is set it is used as is, and the OAuth token file is ignored.

## What is verified and what is not

Every path, parameter and response field used here was read from the official reference at
<https://apidocs.officient.io/reference> in December 2026 (each page publishes an OpenAPI definition). This server
was tested offline against those documented samples, not against a live account. These points are **unverified**:

- The lifetime of a temporary access token from the developer page. The docs do not state it.
- Whether the token endpoint returns a new refresh token on every refresh. The docs say refresh tokens "are
  long-lived and can be reused", so the server keeps the old one when no new one comes back, and stores a new one
  when it does.
- The refresh endpoint. The reference documents `POST /1.0/token` for both grant types; the authentication page
  mentions "/api/token" in one sentence. This server uses `/1.0/token`.
- Whether the authorize page returns the `state` value to the callback. The documented link carries `state`, and the
  login checks it. If your login fails on "wrong state", use `npm run auth -- --code "<redirected URL>"`.
- `officient_get_leave_balances` matches calendar events to limits by comparing the event's
  `custom_day_off_type_id` with the limit's `id`. The reference shows both as the event type id but does not state
  the link in words.
- The response shape of the calendar endpoints with `filter=days_with_events` is assumed to be the same as without
  the filter, as the parameter description suggests.
- The exact spelling of some scopes. The reference writes `documents.read` and `contracts.write` with a dot on some
  pages and a colon on others; pick the matching entry in the developer page.

## Development

```sh
npm test        # offline: vitest with a fake Officient API, no network
npm run build
```

See [AGENTS.md](AGENTS.md) for what an AI agent should know about Officient's data.

## Licence

MIT. Not affiliated with or endorsed by Officient or Exact.
