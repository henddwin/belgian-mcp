# @belgian-mcp/yesplan

MCP server for [Yesplan](https://www.yesplan.be), the Ghent-made planning software that theatres, concert halls,
cultural centres and conference venues use to plan events, rooms, staff, material, contacts, costs and revenue. It
lets an AI agent answer questions like "what is planned in the concert hall this week", "what is the expected
attendance of this show" or "what does this production cost", straight from the venue's own Yesplan installation.

* **Read-only by default.** Without extra settings the server only exposes lookup tools. `src/client.ts` refuses every
  PUT before it leaves the process, and refuses every POST except a dataview result request (see below).
* **Write tools are opt-in** with `YESPLAN_ALLOW_WRITE=1`. Their descriptions start with "Writes:".
* Two transports: stdio (Claude Desktop, Claude Code, Cursor) and streamable HTTP at `/mcp` (remote connectors).
* Not supported: the [Webhooks API](https://manual.yesplan.be/en/developers/webhook/), the
  [Generic Ticketing API](https://manual.yesplan.be/en/developers/generic-ticketing-api/), the per-client
  `attributes` that a PUT on an event, contact or contact link can set, and file attachments (the API can only attach
  links, per the manual).

There is no official Yesplan MCP server: nothing on the manual's [developers pages](https://manual.yesplan.be/en/developers/)
and no entry in the official MCP registry (`registry.modelcontextprotocol.io`, searched 24 December 2026).

See [AGENTS.md](AGENTS.md) for what an agent should know about Yesplan's data before using these tools.

Everything was built from the official Yesplan manual: the [REST API](https://manual.yesplan.be/en/developers/rest-api/)
and [Dataviews API](https://manual.yesplan.be/en/developers/dataviews/) chapters, the
[developers overview](https://manual.yesplan.be/en/developers/), [Managing API Keys](https://manual.yesplan.be/en/administration/integrations/#managing-api-keys)
and [Tips & Tricks for Integrations and API Keys](https://manual.yesplan.be/en/guides/create-api-key/), and the
[query language](https://manual.yesplan.be/en/use/query-language/search-queries/) pages, all read on 24 December 2026
and checked again endpoint by endpoint the same day. It was not run against a live installation; see
[Unverified](#unverified).

## Tools

### Read tools (always available)

| Tool | What comes back | Example call |
| --- | --- | --- |
| `yesplan_check_connection` | Locations on the first page, installation address, whether writes are on | `GET /api/locations` |
| `yesplan_search_events` | Events matching a Yesplan query, with times and locations, paged | `GET /api/events/date:#thisweek` |
| `yesplan_get_event` | One event in full, optionally with custom data fields | `GET /api/event/{id}?customdata_keywords=…` |
| `yesplan_search_entities` | Groups, contacts, resources, placeholders, locations or bookings matching a query, paged | `GET /api/contacts/name:doe` |
| `yesplan_get_entity` | One group, contact, resource, placeholder, location or booking | `GET /api/location/{id}` |
| `yesplan_get_custom_data` | Custom data fields of one object (all, by keyword, or values only) | `GET /api/event/{id}/customdata?valuesonly` |
| `yesplan_get_costings` | Costs and prices of an event or group, optionally summarized | `GET /api/event/{id}/costings?summarized` |
| `yesplan_request_dataview` | Starts or reuses a dataview result computation; result id and status | `POST /api/dataviewresult/{id}/json` |
| `yesplan_get_dataview_status` | running, success or failed; row count, page size, expiry | `GET /api/dataviewresult/{id}/json/{result}/status` |
| `yesplan_get_dataview_result` | Rows `from`..`to` of a ready result, max 750 per call | `GET /api/dataviewresult/{id}/json/{result}?from=1&to=500` |

`yesplan_request_dataview` is a POST, but the Dataviews API documents it as the way to *read* a dataview: it schedules
a computation and changes no planning data. The client allows exactly that path pattern while writes are off.

### Write tools (only with `YESPLAN_ALLOW_WRITE=1`)

| Tool | What it does | Example call |
| --- | --- | --- |
| `yesplan_update_custom_data` | Writes: overwrites custom data field values on an event, group, contact, location, resource, resource booking or placeholder | `PUT /api/event/{id}/customdata` |

## Get API access

A Yesplan administrator at the venue makes the key; the manual describes no partner programme or approval step by
Yesplan. The steps, from
[Tips & Tricks for Integrations and API Keys](https://manual.yesplan.be/en/guides/create-api-key/) and
[Managing API Keys](https://manual.yesplan.be/en/administration/integrations/#managing-api-keys):

1. As a Yesplan administrator, create a dedicated user for this server under System Settings > Users > Users >
   "Add user…". Do **not** make it an administrator.
2. Under System Settings > Users > Permission Templates, give that user only the permissions it needs (for this server:
   "View" on events, contacts and resources; "Edit" only if you turn writes on).
3. Optionally hide the resource that Yesplan creates automatically for the new user, so nobody books it.
4. Under System Settings > Integrations > API Keys, pick the user from the drop-down below the table and click "Add".
   The value in the "Key" column is the key. Leave "Client" at "None" (it is only for the Ticketmatic link).
5. Put the key in `YESPLAN_API_KEY` and your installation's address (`https://<organization>.yesplan.be`) in
   `YESPLAN_URL`. Each installation also has a Swagger UI at `/swagger` and a type reference at `/api/doc/`.

## Environment

All variables are listed in [.env.example](.env.example).

| Variable | Needed | Meaning |
| --- | --- | --- |
| `YESPLAN_URL` | yes | Your installation, e.g. `https://theater.yesplan.be`. Must be https on a subdomain of `yesplan.be`, without port or path. |
| `YESPLAN_API_KEY` | yes | Key from System Settings > Integrations > API Keys |
| `YESPLAN_ALLOW_WRITE` | no | `1` adds the write tool. Default off. |
| `MCP_ACCESS_KEY` | HTTP only | Shared secret, min 16 characters (`openssl rand -hex 32`) |
| `PORT` | HTTP only | Default 3000 |

## Run it locally

```bash
cd packages/yesplan
npm install
npm run build
npm test          # offline, documented sample responses, no network
```

### Claude Desktop

In `claude_desktop_config.json` (Settings > Developer > Edit Config):

```json
{
  "mcpServers": {
    "yesplan": {
      "command": "node",
      "args": ["/ABSOLUTE/PATH/belgian-mcp/packages/yesplan/dist/stdio.js"],
      "env": { "YESPLAN_URL": "https://yourorganization.yesplan.be", "YESPLAN_API_KEY": "your-api-key" }
    }
  }
}
```

### Claude Code

```bash
claude mcp add yesplan \
  -e YESPLAN_URL=https://yourorganization.yesplan.be \
  -e YESPLAN_API_KEY=your-api-key \
  -- node /ABSOLUTE/PATH/belgian-mcp/packages/yesplan/dist/stdio.js
```

## Run it remote

HTTP mode serves streamable HTTP (stateless, JSON responses) at `POST /mcp` with
`Authorization: Bearer <MCP_ACCESS_KEY>`, or `POST /mcp/<MCP_ACCESS_KEY>` for clients that only accept a URL. It
refuses to start without `MCP_ACCESS_KEY`. `GET /health` reports what is configured without revealing any secret.

```bash
npm install && npm run build
YESPLAN_URL=https://yourorganization.yesplan.be YESPLAN_API_KEY=... MCP_ACCESS_KEY=$(openssl rand -hex 32) PORT=3000 npm start
```

Put it behind HTTPS, then add `https://your-host/mcp/<MCP_ACCESS_KEY>` as a custom connector in Claude.

## Hosted on mcp.vandam.ai

URL: `https://mcp.vandam.ai/yesplan/mcp`. Send your own credentials as headers on every request: `X-Yesplan-Url` and
`X-Yesplan-Api-Key` (both required). Nothing is stored. Hosted routes are read-only: the write tool is never offered
there. `X-Yesplan-Url` must be https on `yesplan.be`; anything else is refused.

## Errors

When Yesplan answers with an error, the tool returns the HTTP status and the body text as it came (the manual warns
the body "may or may not be parseable as JSON"), shortened, with a hint for 401 (key), 403 (permissions of the key's
user), 404 (wrong id or query, or an expired dataview result) and 429 (the `Retry-After` wait). There is no cached,
empty or partial answer in place of an error.

## Security notes

* Yesplan only documents one way to authenticate: the key as an `api_key` query parameter. So the key is part of every
  request URL. The server redacts it (`***`) from every error message, every logged call, every `next_page` or result
  URL it hands back and every tool result, and never shows it in `/health`. Tests check this. Proxies or logs between
  this server and Yesplan may still record full URLs; prefer running the server close to the network you trust.
* `YESPLAN_URL` is limited to https on a single subdomain of `yesplan.be` (not `www`, `manual`, `learning` or
  `status`), so the key can never be sent to another host. A `next_page` URL is only followed on that same host.
* Anyone with the MCP URL can read the installation with the rights of the key's user. Keep `MCP_ACCESS_KEY` secret.
* Give the key's user only "View" permissions unless you turn writes on, and turn on `YESPLAN_ALLOW_WRITE` only where a
  person confirms each write.

## Unverified

* No request in this package was run against a live Yesplan installation. Requests and response fields follow the
  manual's samples; most samples are shortened in the manual itself.
* The per-installation type reference (`/api/doc/`) and Swagger UI (`/swagger`) were not read: they live on each
  customer's installation. Field lists beyond the manual's samples (for groups, contacts, resources, bookings and
  costings) are passed through as Yesplan returns them, not interpreted.
* How Yesplan decodes percent-encoded characters in the `{query}` path segment (spaces in `15-03-2013 TO 30-03-2013`,
  quotes, `#` in `#thisweek`) is not documented. The server keeps `:` as is and percent-encodes everything else.
* The exact shape of error bodies is not documented (the manual says they may or may not be JSON).
* The format of `pagination.next` is taken from the manual's example (`/api/events?page=2&book=…`); other collections
  are assumed to page the same way.
* Whether every collection (`groups`, `contactbookings`, …) accepts a query segment, and whether `customdata_keywords`
  works on every kind, follows the manual's general URL forms, not a per-endpoint example.
* `costings` responses: the manual names the resource and the `summarized` variation but shows no sample.
* The rows of a dataview result: the manual shows no sample; their shape depends on the dataview. The 750-row cap per
  call is this server's choice, based on the `maxpagesize` in the manual's example; the real limit varies per result.
* That a dataview result request (POST) is fully free of side effects beyond scheduling the computation and caching
  its result is taken from the Dataviews API chapter.
