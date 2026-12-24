# @belgian-mcp/cheqroom

MCP server for [Cheqroom](https://www.cheqroom.com), the equipment checkout and asset tracking software from Ghent,
used by schools, media teams, venues and rental desks to see where every camera, laptop or tool is and who has it. It
lets an AI agent answer questions like "which cameras are checked out", "what does Jan still have", "which
check-outs are overdue" or "what is reserved for next week", straight from Cheqroom.

* **Read-only by default.** Cheqroom does its searches with POST, so `src/client.ts` allows GET plus POST to exactly
  four documented search paths (`items/search`, `reservations/search`, `checkouts/search`, `customers/search`) and
  refuses every other request before it leaves the process unless `CHEQROOM_ALLOW_WRITE=1`.
* **One write tool is opt-in** with `CHEQROOM_ALLOW_WRITE=1`. Its description starts with "Writes:".
* Two transports: stdio (Claude Desktop, Claude Code, Cursor) and streamable HTTP at `/mcp` (remote connectors).
* Not supported: creating, archiving or updating items, kits, contacts or bookings; custody take/release; setting
  or clearing flags; barcodes and QR codes; geo updates; availability
  toggles; user roles; custom field definitions; webhooks. No community or official Cheqroom MCP server was found
  (official MCP registry and web search, 24 December 2026); Zapier offers Cheqroom actions through its own MCP, which is
  a different product.

See [AGENTS.md](AGENTS.md) for what an agent should know about Cheqroom's data before using these tools.

Everything was built from Cheqroom's official API documentation, a public Notion site linked from the Cheqroom help
centre, read on 24 December 2026 and checked again endpoint by endpoint the same day:

* [API Documentation index](https://cheqroom.notion.site/15ba28376bc980278cb3e90801cb0f2e)
* [Cheqroom API Set up](https://cheqroom.notion.site/Cheqroom-API-Set-up-163a28376bc980f59878dafc5bf12336)
* [Cheqroom API Basics Requests](https://cheqroom.notion.site/Cheqroom-API-Basics-Requests-170a28376bc9808dacbac66eb4d2b6b4)
* [Managing Items through API](https://cheqroom.notion.site/173a28376bc980aea910ee2a4334e532)
* [Managing Reservations & Check-outs through API](https://cheqroom.notion.site/27ba28376bc9806cb7b8ce47c2788861)
* [Managing Users through API](https://cheqroom.notion.site/253a28376bc980708d66f2294b86641a)
* Help centre: [How to: managing API keys](https://knowledge.cheqroom.com/helpcenter/how-to-managing-api-keys)

It was not run against a live account; see [Unverified](#unverified).

## Tools

All paths are under `https://api.cheqroom.com/api/latest/<CHEQROOM_USER_ID>/null/jwt/`.

### Read tools (always available)

| Tool | What comes back | Call |
| --- | --- | --- |
| `cheqroom_list_item_flags` | The workspace's item flags; also the connection check | `GET users/call/me?_fields=group.itemFlags` |
| `cheqroom_search_items` | Items by status, list name, text, custody holder or any field, with `count` and paging | `POST items/search` |
| `cheqroom_get_item` | One item with the fields you ask for | `GET items/<id>` |
| `cheqroom_search_reservations` | Reservations by list (`open`, `upcoming`, `overdue`, ...) or any field | `POST reservations/search` |
| `cheqroom_get_reservation` | One reservation | `GET reservations/<id>?_fields=fields,*` |
| `cheqroom_search_checkouts` | Check-outs by list (`open`, `overdue`, ...) or any field | `POST checkouts/search` |
| `cheqroom_get_checkout` | One check-out | `GET checkouts/<id>?_fields=fields,*` |
| `cheqroom_search_contacts` | Contacts (Cheqroom "customers") by text such as an email address | `POST customers/search` |
| `cheqroom_get_contact` | One contact | `GET customers/<id>?_fields=*,fields.*` |

Searches return `{count, returned, next_skip, docs}`; pass `next_skip` as `skip` to read the next page. `limit` is
capped at 100 by this server, because Cheqroom documents no maximum.

### Write tools (only with `CHEQROOM_ALLOW_WRITE=1`)

| Tool | What it does | Call |
| --- | --- | --- |
| `cheqroom_set_item_fields` | Writes: sets custom fields on one item | `POST items/<id>/call/setFields` |

## Get API access

API keys are self-service for a Cheqroom user, from the [help centre](https://knowledge.cheqroom.com/helpcenter/how-to-managing-api-keys)
and the [API Getting Started section](https://cheqroom.notion.site/15ba28376bc980278cb3e90801cb0f2e):

1. Ideally create a dedicated Cheqroom user for the integration (the help centre recommends it, so the key is not tied
   to a person's login), with only the permissions this server needs. A key "has exactly the same role and
   permissions as that user".
2. Sign in as that user, open Settings (bottom left) > Integrations > API and choose **Generate API Key**.
3. Give it a name and an optional description, then copy the key into `CHEQROOM_API_KEY`.
4. Put the id of that same user into `CHEQROOM_USER_ID`. The docs say to replace `[user-id]` with "the User ID
   associated with the API Key"; the key details show the linked user, but where the id itself is shown is not
   documented (see Unverified).

Keys do not expire. Only the user who created a key can reveal it; users allowed to manage integrations see all keys
and can regenerate one (a new key pair is made) or revoke it permanently (help centre; the API index says "the user
who generated them and other account owners"). No plan requirement is stated on these pages.

## Environment

All variables are listed in [.env.example](.env.example).

| Variable | Needed | Meaning |
| --- | --- | --- |
| `CHEQROOM_API_KEY` | yes | API key from Settings > Integrations > API |
| `CHEQROOM_USER_ID` | yes | Id of the user the key belongs to (letters, digits, `-`, `_`) |
| `CHEQROOM_ALLOW_WRITE` | no | `1` adds the write tool. Default off. |
| `MCP_ACCESS_KEY` | HTTP only | Shared secret, min 16 characters (`openssl rand -hex 32`) |
| `PORT` | HTTP only | Default 3000 |

There is no URL variable: the host is always `https://api.cheqroom.com`.

## Run it locally

```bash
cd packages/cheqroom
npm install
npm run build
npm test          # offline, documented sample responses, no network
```

### Claude Desktop

In `claude_desktop_config.json` (Settings > Developer > Edit Config):

```json
{
  "mcpServers": {
    "cheqroom": {
      "command": "node",
      "args": ["/ABSOLUTE/PATH/belgian-mcp/packages/cheqroom/dist/stdio.js"],
      "env": { "CHEQROOM_API_KEY": "your-api-key", "CHEQROOM_USER_ID": "your-user-id" }
    }
  }
}
```

### Claude Code

```bash
claude mcp add cheqroom \
  -e CHEQROOM_API_KEY=your-api-key -e CHEQROOM_USER_ID=your-user-id \
  -- node /ABSOLUTE/PATH/belgian-mcp/packages/cheqroom/dist/stdio.js
```

## Run it remote

HTTP mode serves streamable HTTP (stateless, JSON responses) at `POST /mcp` with
`Authorization: Bearer <MCP_ACCESS_KEY>`, or `POST /mcp/<MCP_ACCESS_KEY>` for clients that only accept a URL. It
refuses to start without `MCP_ACCESS_KEY`. `GET /health` reports what is configured without revealing any secret.

```bash
npm install && npm run build
CHEQROOM_API_KEY=... CHEQROOM_USER_ID=... MCP_ACCESS_KEY=$(openssl rand -hex 32) PORT=3000 npm start
```

Put it behind HTTPS, then add `https://your-host/mcp/<MCP_ACCESS_KEY>` as a custom connector in Claude.

## Hosted on mcp.vandam.ai

URL: `https://mcp.vandam.ai/cheqroom/mcp`. Send your own credentials as headers on every request:
`X-Cheqroom-Api-Key` and `X-Cheqroom-User-Id` (both required). Nothing is stored. Hosted routes are read-only: the
write tool is never offered there.

## Errors

Cheqroom documents errors as a status other than 200 with a body like
`{"status": "422 Unprocessable Entity", "message": "..."}`. The tool returns that as is, with a hint for 401, 403,
404, 422 and 429. No rate limits are documented; if Cheqroom answers 429 the error says so, with `Retry-After` when
present. A search answer without the documented `docs` array is reported as an error, never as an empty list. If
`users/call/me` has no `group.itemFlags`, `cheqroom_list_item_flags` returns `item_flags: null` with a note saying
so. There is no cached, empty or partial answer in place of an error.

## Security notes

* The API key is sent only in the `Authorization` header, never in a URL, a tool result or `/health`. Tests check this.
* `CHEQROOM_USER_ID` and every id in a path must match `^[A-Za-z0-9_-]{1,64}$`, so they cannot add path segments.
* Anyone with the MCP URL can read the workspace with the key user's rights. Keep `MCP_ACCESS_KEY` secret.
* Turn on `CHEQROOM_ALLOW_WRITE` only where a person confirms each write.

## Unverified

* No request in this package was run against a live Cheqroom account. Requests and response fields follow the
  documented examples.
* Where to read `CHEQROOM_USER_ID` in the Cheqroom app is not documented. The docs only say it is the id of the user
  associated with the key.
* The `/null/` path segment: the Basics Requests page says "This `null` parameter is not needed for external
  requests", yet every documented URL on every page contains it. This server keeps it exactly as documented.
* Two hosts and versions are documented: the newer Items, Bookings and Users pages use
  `https://api.cheqroom.com/api/latest/...`; the older Basics Requests page uses
  `https://app.cheqroom.com/api/v2_5/...` with form-encoded bodies. This server uses the newer one.
* Check-outs: the Bookings page says the booking type is `checkouts`; the older Basics page searches check-outs at
  `orders/search` and reads them at `orders/<id>`. This server uses `checkouts`.
* The list parameter name for bookings: the Basics page uses `_listName` in two examples and `_listname` in one; the
  newer Bookings page shows no list parameter. This server sends `_listName`. Items and contacts use `listName`
  (the JSON examples on the Users and Basics pages), although the Basics page's form-encoded contact search sends
  `_listName=active_or_blocked`.
* The booking sample responses on the Bookings page carry item attributes (brand, model, status `available`) and look
  copied from the item sample; the real booking fields may differ. The Bookings search example also filters on item
  statuses.
* The Items search example sends `"status": "active"`, which is not in the status list on the same page. The
  `status` argument here only accepts the listed values.
* Item `listName` values: only `active` (Basics page) and `in_custody` (Users page) appear in examples; no full list
  is documented.
* No maximum for `_limit` is documented; the cap of 100 is this server's choice.
* No rate limits are documented.
