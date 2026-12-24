# @belgian-mcp/shiftbase

MCP server for [Shiftbase](https://www.shiftbase.com), staff scheduling, time tracking and absence software for
shift-based businesses such as hospitality and retail, made by the Dutch company Shiftbase B.V. It lets an AI agent
answer questions like "who works on Saturday", "who is clocked in right now" or "which leave requests are still
pending", straight from Shiftbase.

* **Read-only.** The server has no write tools, and `src/client.ts` refuses every request that is not a GET before it
  leaves the process unless `SHIFTBASE_ALLOW_WRITE=1`. Even with that set, no tool sends anything but GET.
* Two transports: stdio (Claude Desktop, Claude Code, Cursor) and streamable HTTP at `/mcp` (remote connectors).
* Personal data is trimmed: employee answers leave out birth date, social security number, bank account, passport
  number, home address and nationality, and timesheets leave out clock-in GPS coordinates and IP addresses.
* Not supported: creating or editing shifts, timesheets or absences, approving anything, clocking in or out, reports,
  payroll exports, time-off balances, skills, availability and the `USER` login token. The API offers them; this server
  leaves them out.

See [AGENTS.md](AGENTS.md) for what an agent should know about Shiftbase data before using these tools.

Everything was built from the official [Shiftbase API reference](https://developer.shiftbase.com) (the OpenAPI
document `openapi/reference/shiftbase-core.json` behind it), read on 24 December 2026 and checked again endpoint by
endpoint the same day. It was not run against a live account; see [Unverified](#unverified).

Other MCP servers for Shiftbase exist from third parties (UsefulAPI at `shiftbase.usefulapi.io` and cotlet.dev, both
listed in the [official MCP registry](https://registry.modelcontextprotocol.io/v0/servers?search=shiftbase)). They are
hosted services without public code, and some can approve hours and leave. This one is open source, runs on your own
machine or hosted read-only, and sends your key only to `api.shiftbase.com`. Shiftbase itself does not publish an MCP
server that we could find.

## Tools

### Read tools (always available)

| Tool | What comes back | Shiftbase call |
| --- | --- | --- |
| `shiftbase_get_account` | Company, country, locale, time zone, day start and end | `GET /accounts` |
| `shiftbase_list_departments` | Departments with id, name, address and timesheet settings | `GET /departments` |
| `shiftbase_list_employees` | Employees with id, number, name, e-mail, dates, departments and teams | `GET /users` |
| `shiftbase_get_employee` | One employee by user id or e-mail address | `GET /users/{identifier}` |
| `shiftbase_list_rosters` | Scheduled shifts between two dates | `GET /rosters` |
| `shiftbase_list_open_shifts` | Unfilled shifts between two dates, or those waiting for your approval | `GET /open_shifts` |
| `shiftbase_list_timesheets` | Worked hours with clock times, break, total and status | `GET /timesheets` |
| `shiftbase_list_clocked_in` | Who is clocked in right now | `GET /timesheets/clock` |
| `shiftbase_list_absences` | Absences between two dates with type, hours and status | `GET /absentees` |
| `shiftbase_list_absence_types` | Absence types and how they count | `GET /absentee_options` |
| `shiftbase_check_absence_request` | Shiftbase's pass or warning checks on one absence request | `GET /absentees/{id}/review` |
| `shiftbase_list_contracts` | Contracts with dates, hours per weekday and hourly wage | `GET /contracts` |

### Write tools

None. `SHIFTBASE_ALLOW_WRITE` exists only for the client lock.

## Get API access

From the [API home page](https://developer.shiftbase.com) and the `API` security scheme in the OpenAPI document:

1. You need a Shiftbase subscription with the **App Center Plus** add-on: "To make use of our open API you need to add
   the App Center Plus to your subscription."
2. In Shiftbase, go to **Settings > App center > Public API > Add** and create a key for this server only.
3. Put it in `SHIFTBASE_API_KEY`. The server sends it as `Authorization: API <key>`.

Some endpoints also need a minimum plan: absences, absence review and open shifts say "Basic" in the reference, the
others "free". A call above the account's plan returns HTTP 426. What the key may see also depends on the permissions
in Shiftbase, for example `View all timesheets` or `View salary` (each endpoint lists them). There is no sandbox.

## Environment

All variables are listed in [.env.example](.env.example).

| Variable | Needed | Meaning |
| --- | --- | --- |
| `SHIFTBASE_API_KEY` | yes | API key of type API from Settings > App center > Public API |
| `SHIFTBASE_ALLOW_WRITE` | no | Only lifts the client lock; there are no write tools. Default off. |
| `MCP_ACCESS_KEY` | HTTP only | Shared secret, min 16 characters (`openssl rand -hex 32`) |
| `PORT` | HTTP only | Default 3000 |

The API host is fixed at `https://api.shiftbase.com/api`; no variable can change it.

## Run it locally

```bash
cd packages/shiftbase
npm install
npm run build
npm test          # offline, documented sample responses, no network
```

### Claude Desktop

In `claude_desktop_config.json` (Settings > Developer > Edit Config):

```json
{
  "mcpServers": {
    "shiftbase": {
      "command": "node",
      "args": ["/ABSOLUTE/PATH/belgian-mcp/packages/shiftbase/dist/stdio.js"],
      "env": { "SHIFTBASE_API_KEY": "your-api-key" }
    }
  }
}
```

### Claude Code

```bash
claude mcp add shiftbase \
  -e SHIFTBASE_API_KEY=your-api-key \
  -- node /ABSOLUTE/PATH/belgian-mcp/packages/shiftbase/dist/stdio.js
```

## Run it remote

HTTP mode serves streamable HTTP (stateless, JSON responses) at `POST /mcp` with
`Authorization: Bearer <MCP_ACCESS_KEY>`, or `POST /mcp/<MCP_ACCESS_KEY>` for clients that only accept a URL. It
refuses to start without `MCP_ACCESS_KEY`. `GET /health` reports what is configured without revealing any secret.

```bash
npm install && npm run build
SHIFTBASE_API_KEY=... MCP_ACCESS_KEY=$(openssl rand -hex 32) PORT=3000 npm start
```

Put it behind HTTPS, then add `https://your-host/mcp/<MCP_ACCESS_KEY>` as a custom connector in Claude.

## Hosted on mcp.vandam.ai

URL: `https://mcp.vandam.ai/shiftbase/mcp`. Send your own key as the header `X-Shiftbase-Api-Key` on every request.
Nothing is stored. Hosted routes are read-only.

## Errors

When Shiftbase answers with an error, the tool returns it as is: the HTTP status, Shiftbase's `meta.status_message` and
`meta.feedback` messages, and a hint for 401, 403, 426 and 429 (with the `Retry-After` seconds). A 200 answer whose
`meta.status` is `error`, or a list answer without a `data` list, is also reported as an error. There is no cached,
empty or partial answer in place of an error.

## Security notes

* The API key is sent only in the `Authorization` header, never in a URL, a tool result or `/health`. Tests check this.
* Anyone with the MCP URL can read the account, including contract wages. Keep `MCP_ACCESS_KEY` secret and rotate it
  if it leaks. Give the Public API key only the permissions you want an agent to have.

## Unverified

* No request in this package was run against a live account. Requests and response fields follow the samples and
  schemas in the OpenAPI document.
* The OpenAPI server is `https://api.shiftbase.com/api`, but some samples carry `meta.self` links on
  `https://app.shiftbase.com/api`. This server uses the documented server URL.
* Booleans in query strings (`allow_deleted`, `allow_hidden`, `only_open_ended`, `active`) are documented as strings;
  the server sends `1` or `0`, which the `active` parameter documents ("1 fetch only active, 0 fetch only inactive").
  `only_open_ended` documents the default `"0"`, so `1` is the likely opposite; for `allow_deleted` and `allow_hidden`
  the value `1` is an assumption.
* How a date range selects absences (overlap or start date) is not described; the reference only calls the
  parameters "the minimum date" and "the maximum date".
* How `min_date` and `max_date` select contracts (overlap or start date) is not described; the reference says only
  "Start of the period to filter" and "End of the period to filter".
* `GET /absentees` has an `include` parameter (`AbsenteeDay`, `User`, `AbsenteeOption`) that this server does not send.
  The documented sample answer carries `AbsenteeDay` anyway, but whether it is always there without `include` is not
  stated.
* Use by Belgian companies is not stated on Shiftbase's own pages (checked on 24 December 2026: the site is in Dutch,
  French, German, Spanish and English, serves "all of Europe", and has an SD Worx payroll link without naming a
  country).
* No official Shiftbase MCP server was found on shiftbase.com or in the official MCP registry; the web search budget
  ran out before the Claude connector directory could be checked.
