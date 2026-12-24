# @belgian-mcp/kiyoh

MCP server for [Kiyoh](https://www.kiyoh.com) and its sister platform [Klantenvertellen](https://www.klantenvertellen.nl),
the review platforms (part of eKomi) that many Belgian and Dutch webshops use to collect and show customer reviews. It
lets an AI agent answer questions like "what is our Kiyoh score this year", "what did unhappy customers write last
month" or "which reviews were removed", straight from Kiyoh.

* **Read-only by default.** Without extra settings the server only exposes lookup tools, and `src/client.ts` refuses
  every request that is not a GET before it leaves the process.
* **One write tool is opt-in** with `KIYOH_ALLOW_WRITE=1`: scheduling a review invite e-mail. Its description starts
  with "Writes:".
* Two transports: stdio (Claude Desktop, Claude Code, Cursor) and streamable HTTP at `/mcp` (remote connectors).
* Not supported: the XML feed (`/v1/review/feed.xml`), the Product Reviews API (catalogue sync and product reviews),
  the SmartSurvey questionnaire API, moderation (respond, abuse, change requests), the partner-only "reviews by domain"
  call (role `PUBLICATION_API_PARTNER_PLUS`), the invite-by-URL and XML invite variants.

There is no official Kiyoh MCP server (searched 24 December 2026 on the web and on Kiyoh's own pages). Third-party
connector platforms such as Pipedream list Kiyoh actions; this server is open source, runs locally with your own
token and is read-only unless you turn writes on.

See [AGENTS.md](AGENTS.md) for what an agent should know about Kiyoh's data before using these tools.

Everything was built from Kiyoh's own API documents, published on its knowledge base under
[API Documentation](https://ekomi01.atlassian.net/wiki/spaces/KB/pages/3130097707/API+Documentation):

* "Review Publishing API: reviews en statistieken ophalen" (Kiyoh, November 2026), the PDF attached to
  [KV & Kiyoh Publishing API](https://ekomi01.atlassian.net/wiki/spaces/KB/pages/3130327053/KV+Kiyoh+Publishing+API);
* "Review invite interface, Version 2.2", the PDF attached to
  [KV & Kiyoh Invite API](https://ekomi01.atlassian.net/wiki/spaces/KB/pages/3131146248/KV+Kiyoh+Invite+API).

Both were first read on 24 December 2026 and checked again endpoint by endpoint the same day. Nothing was run against a
live account; see [Unverified](#unverified).

## Tools

### Read tools (always available)

| Tool | What comes back | Call |
| --- | --- | --- |
| `kiyoh_get_location_statistics` | Average score, number of reviews, recommendation %, last 12 months, review page URLs, per-question averages | `GET /v1/publication/review/external/location/statistics` |
| `kiyoh_list_reviews` | Location statistics plus one page of reviews (score, answers, shop reply, language, reference code, dates) | `GET /v1/publication/review/external` |
| `kiyoh_list_updated_locations` | Locations with new or updated reviews since a moment, with ids, address and score figures | `GET /v1/publication/review/locations/latest` |
| `kiyoh_list_removed_reviews` | Reviews removed since a moment | `GET /v1/publication/review/removed/latest` |
| `kiyoh_get_group_statistics` | Score figures for one or all location groups of the token | `GET /v1/publication/review/external/group/statistics` |
| `kiyoh_list_group_reviews` | Group statistics plus one page of reviews across its locations | `GET /v1/publication/review/external/group` |

### Write tools (only with `KIYOH_ALLOW_WRITE=1`)

| Tool | What it does | Call |
| --- | --- | --- |
| `kiyoh_send_review_invite` | Writes: schedules a real review invite e-mail to one customer, now or after a delay in days | `POST /v1/invite/external` |

## Get API access

1. Have a Kiyoh (or Klantenvertellen) account for your shop. The invite document says API access exists "only for
   products with this API feature, and for certain roles"; ask Kiyoh if you do not see the token.
2. In the Kiyoh dashboard, open **Invite > Extra options** and copy the API token. The same token serves the Invite,
   Publishing, Moderation and Questionnaire APIs (Review Publishing API document, November 2026).
3. Put it in `KIYOH_API_TOKEN`, and your location id in `KIYOH_LOCATION_ID` (or pass `location_id` per call).
4. If the account lives on Klantenvertellen, set `KIYOH_PLATFORM=klantenvertellen`.

There is no sandbox. Kiyoh's contact for API questions in the document is xeno@kiyoh.com.

## Environment

All variables are listed in [.env.example](.env.example).

| Variable | Needed | Meaning |
| --- | --- | --- |
| `KIYOH_API_TOKEN` | yes | API token from Invite > Extra options |
| `KIYOH_LOCATION_ID` | no | Default location id for tools that take `location_id` |
| `KIYOH_PLATFORM` | no | `kiyoh` (default, `https://www.kiyoh.com`) or `klantenvertellen` (`https://www.klantenvertellen.nl`). No other host is possible. |
| `KIYOH_ALLOW_WRITE` | no | `1` adds the invite tool. Default off. |
| `MCP_ACCESS_KEY` | HTTP only | Shared secret, min 16 characters (`openssl rand -hex 32`) |
| `PORT` | HTTP only | Default 3000 |

## Run it locally

```bash
cd packages/kiyoh
npm install
npm run build
npm test          # offline, documented sample responses, no network
```

### Claude Desktop

In `claude_desktop_config.json` (Settings > Developer > Edit Config):

```json
{
  "mcpServers": {
    "kiyoh": {
      "command": "node",
      "args": ["/ABSOLUTE/PATH/belgian-mcp/packages/kiyoh/dist/stdio.js"],
      "env": { "KIYOH_API_TOKEN": "your-api-token", "KIYOH_LOCATION_ID": "your-location-id" }
    }
  }
}
```

### Claude Code

```bash
claude mcp add kiyoh \
  -e KIYOH_API_TOKEN=your-api-token -e KIYOH_LOCATION_ID=your-location-id \
  -- node /ABSOLUTE/PATH/belgian-mcp/packages/kiyoh/dist/stdio.js
```

## Run it remote

HTTP mode serves streamable HTTP (stateless, JSON responses) at `POST /mcp` with
`Authorization: Bearer <MCP_ACCESS_KEY>`, or `POST /mcp/<MCP_ACCESS_KEY>` for clients that only accept a URL. It
refuses to start without `MCP_ACCESS_KEY`. `GET /health` reports what is configured without revealing any secret.

```bash
npm install && npm run build
KIYOH_API_TOKEN=... MCP_ACCESS_KEY=$(openssl rand -hex 32) PORT=3000 npm start
```

Put it behind HTTPS, then add `https://your-host/mcp/<MCP_ACCESS_KEY>` as a custom connector in Claude.

## Hosted on mcp.vandam.ai

URL: `https://mcp.vandam.ai/kiyoh/mcp`. Send your own credentials as headers on every request: `X-Kiyoh-Api-Token`
(required), `X-Kiyoh-Location-Id` and `X-Kiyoh-Platform` (optional). Nothing is stored. Hosted routes are read-only:
the invite tool is never offered there.

## Errors

When Kiyoh answers with an error, the tool returns it as is: the HTTP status, Kiyoh's `errorCode` and every
`detailedError` code and message, with a hint for 401 (token, platform, location or group) and for date errors. There
is no cached, empty or partial answer in place of an error.

## Security notes

* The token is sent only in the `X-Publication-Api-Token` header, never in a URL, a tool result or `/health`. Tests
  check this. (Kiyoh also documents an invite-by-URL call with the token as `hash=` in the query string; this server
  does not use it.)
* Anyone with the MCP URL can read the account's reviews, including non-public ones when the token allows it. Keep
  `MCP_ACCESS_KEY` secret and rotate it if it leaks.
* Turn on `KIYOH_ALLOW_WRITE` only where a person confirms each invite: it sends a real e-mail to a customer.

## Unverified

* No request in this package was run against a live account. Requests and response fields follow Kiyoh's documents.
* Which Kiyoh plans include the API token is not documented; the invite document only says "products with this API
  feature, and for certain roles".
* Kiyoh's own document leaves open whether `start` and `limit` are required on `locations/latest` (this server always
  sends both), whether a server-side date limiter is active in production (400 `DATE_OUT_OF_RANGE`), and whether
  `email` is filled on reviews in publication calls.
* The response shape of a successful `POST /v1/invite/external` is not documented beyond "200 OK"; the tool returns
  whatever body comes back.
* Accepted values for the invite `language` other than `nl` are not listed; the tool accepts any lower-case two-letter
  code and Kiyoh decides.
* The star count fields are documented as "fiveStars … oneStars"; the names in between are not written out.
* No numeric rate limit is documented.
