# De Lijn MCP server

A read-only MCP server for the open data of De Lijn, the Flemish bus and tram operator. An agent can find stops and
lines, read real-time departures, timetables and single trips, and check detours, disruptions and traveller messages.

Typical uses for a Flemish business: tell visitors and new staff which bus or tram reaches the office, check whether
the stop in front of a shop or event venue is served today, or see whether a line is running late before a meeting.

It wraps two APIs from the De Lijn developer portal at [data.delijn.be](https://data.delijn.be), both behind the same
free subscription key:

* **Open Data V1 Core API** at `https://api.delijn.be/DLKernOpenData/api/v1` (stops, lines, timetables, real-time,
  detours, disruptions, messages, reference data)
* **Open Data V1 Search API** at `https://api.delijn.be/DLZoekOpenData/v1` (search stops and lines by text)

Every path, query parameter and response field used here comes from the OpenAPI definitions the portal publishes for
these two APIs (fetched on 15 December 2026, checked again on 24 December 2026). Both APIs only offer `GET`, so there
are no write tools and `DELIJN_ALLOW_WRITE` has no effect. The server cannot plan a route from A to B and cannot sell
tickets; those are not part of these APIs.

## Tools

| Tool | What it returns |
|---|---|
| `delijn_search_stops` | Stops matching a name or place, with entity number, stop number, municipality, coordinates and accessibility. Start here when the user names a stop. |
| `delijn_search_lines` | Line directions matching a public line number or description, with destination and colours. Start here when the user names a line. |
| `delijn_find_stops_nearby` | Stops within a radius (default 750 m) of a coordinate, with distance in metres. |
| `delijn_get_stop` | One stop and every line direction that serves it. |
| `delijn_get_stop_departures` | The next real-time passages at a stop: line, destination, scheduled and expected time, delay, minutes until, cancelled or not, and notes. Never cached. |
| `delijn_get_stop_timetable` | Scheduled passages at a stop on a day, filterable by line and time window. |
| `delijn_list_stop_disruptions` | Planned detours and unplanned disruptions that affect one stop on a day. |
| `delijn_get_line` | One line (vehicle type, service type, transport region, validity) and its directions. |
| `delijn_list_line_stops` | The stops of one line in one direction. |
| `delijn_get_line_timetable` | Planned trips of one line direction on a day, optionally with the time at every stop or at one stop. |
| `delijn_get_line_realtime` | Trips running now on one line direction, with expected times, delays and vehicle numbers. Never cached. |
| `delijn_get_trip` | One trip with every stop passage, scheduled and (when known) expected. |
| `delijn_list_line_disruptions` | Detours and disruptions on one line direction on a day. |
| `delijn_list_detours` | Every detour across the network for a period of at most one month, filterable by text or public line number. |
| `delijn_list_messages` | Traveller messages per language code for the whole network, one stop or one line direction. |
| `delijn_list_lines` | Lines of the whole network, of one entity or of one municipality, filterable by text and vehicle type. |
| `delijn_list_entities` | De Lijn's entities (regional units). The entity number is part of every stop and line key. |
| `delijn_list_municipalities` | Municipalities with De Lijn's own municipality number. |
| `delijn_list_municipality_stops` | Stops in one municipality, optionally only those marked accessible for reduced mobility. |
| `delijn_list_transport_regions` | The Flemish transport regions (vervoerregio's) with code and name. |

## Get API access

Access is free and self-service. The product does not need approval by De Lijn (the portal lists it with
`approvalRequired: false`).

1. Go to [data.delijn.be](https://data.delijn.be) and choose **Sign up** ([data.delijn.be/signup](https://data.delijn.be/signup)).
   Confirm your e-mail address with the link De Lijn sends you.
2. Sign in and open **Products** ([data.delijn.be/products](https://data.delijn.be/products)).
3. Open the product **Open Data Free Subscribe Here**. It contains the Open Data V1 Core API and the Open Data V1 Search
   API that this server uses. Give the subscription a name and choose **Subscribe**.
4. Open your **Profile** ([data.delijn.be/profile](https://data.delijn.be/profile)). Under your subscription, show and
   copy the **primary key**.
5. Put that key in `DELIJN_SUBSCRIPTION_KEY`. The server sends it in the `Ocp-Apim-Subscription-Key` header, which is
   the header name the OpenAPI definitions declare.

The portal allows one subscription to this product per account (`subscriptionsLimit: 1` in the portal's product data).

De Lijn says on the product page that it applies limits to its open data and can raise them per subscription on request.
The exact limits for this product are **unverified**: a secondary source quoted 864,000 calls per day and 6,000 per
minute, but the product page gives no numbers.

The licence attached to the product is the **Free Open Data Licence Flanders v1.0** (the `terms` of the product on the
portal, checked 24 December 2026). It allows re-use for any legitimate purpose, including commercial use, free of
charge, on condition that you attribute the source. Where full attribution is not practical, the licence suggests the
line "Contains public sector information obtained under the Free Open Data Licence Flanders v. 1.0". You may not give
the impression that your re-use is official or approved by De Lijn. The data comes as is, without a guarantee of
correctness or completeness.

## Configuration

| Variable | Meaning |
|---|---|
| `DELIJN_SUBSCRIPTION_KEY` | Primary or secondary key of your subscription. Required. |
| `DELIJN_CACHE_SECONDS` | How long answers that are not real-time (stops, lines, timetables, reference data) are reused. Default 300, 0 turns it off. Real-time, trip, detour, disruption and message answers are never cached. |
| `DELIJN_CORE_BASE_URL`, `DELIJN_SEARCH_BASE_URL` | Optional overrides of the two base URLs. |
| `MCP_ACCESS_KEY` | HTTP mode only: shared secret of at least 16 characters. |
| `PORT` | HTTP mode only: port, default 3000. |

## Run it locally

```bash
cd packages/delijn
npm install
npm run build
npm test          # offline, uses the samples from De Lijn's OpenAPI definitions and synthetic data, no network
```

### Claude Desktop

In `claude_desktop_config.json` (Settings > Developer > Edit Config):

```json
{
  "mcpServers": {
    "delijn": {
      "command": "node",
      "args": ["/ABSOLUTE/PATH/belgian-mcp/packages/delijn/dist/stdio.js"],
      "env": { "DELIJN_SUBSCRIPTION_KEY": "your-subscription-key" }
    }
  }
}
```

Once the package is published to npm you can use `"command": "npx", "args": ["-y", "@belgian-mcp/delijn"]` instead.

### Claude Code

```bash
claude mcp add delijn \
  -e DELIJN_SUBSCRIPTION_KEY=your-subscription-key \
  -- node /ABSOLUTE/PATH/belgian-mcp/packages/delijn/dist/stdio.js
```

## Run it remote

HTTP mode serves streamable HTTP (stateless, JSON responses) at:

* `POST /mcp` with `Authorization: Bearer <MCP_ACCESS_KEY>`, or
* `POST /mcp/<MCP_ACCESS_KEY>` for clients that only accept a URL (for example a claude.ai custom connector).

It refuses to start without `MCP_ACCESS_KEY`. `GET /health` reports whether the De Lijn key and the access key are
configured, without revealing them.

### Any Node host (Railway, Fly.io, Render, a VM, Docker)

```bash
npm install && npm run build
DELIJN_SUBSCRIPTION_KEY=... MCP_ACCESS_KEY=$(openssl rand -hex 32) PORT=3000 npm start
```

Put it behind HTTPS. Then add `https://your-host/mcp/<MCP_ACCESS_KEY>` as a custom connector in Claude.

### Vercel

`vercel.json` and `api/index.js` are included: Vercel runs `npm run build` and serves the Express app from
`dist/http.js` as one function (region `fra1`, close to Belgium).

1. Import the repository in Vercel and set **Root Directory** to `packages/delijn`.
2. Add the environment variables `DELIJN_SUBSCRIPTION_KEY` and `MCP_ACCESS_KEY`.
3. Deploy, then open `https://<project>.vercel.app/health`: `delijn_configured` and `mcp_access_key_configured` should
   both be `true`.
4. Connector URL: `https://<project>.vercel.app/mcp/<MCP_ACCESS_KEY>`.

On Vercel the server cannot refuse to boot, so without `MCP_ACCESS_KEY` every `/mcp` request answers 401.

## Hosted on mcp.vandam.ai

Use `https://mcp.vandam.ai/delijn/mcp` without any setup: it runs on VANDAM's free De Lijn key. To use your own call quota, send your key as the header `X-Delijn-Subscription-Key`. Hosted routes are read-only (De Lijn's API is GET-only anyway) and keep nothing between requests.

## What is unverified

These points are not confirmed on a primary source. The code handles them carefully, but check them against a live key:

* **Timestamp format.** The OpenAPI definitions describe `dienstregelingTijdstip`, `doorkomstTijdstip` and the detour
  period fields as times, but their examples only show a date (`2016-09-13`). The server assumes Belgian local time as
  `YYYY-MM-DDTHH:mm:ss` without an offset, and also accepts timestamps with an offset. Delay, "minutes until" and the
  `fromTime`/`toTime` filters depend on this. When a time carries no time of day, `delayMinutes` and `minutesUntil`
  are `null`, and the time filters keep that row and add a `warning` instead of dropping it.
* **List or single value.** Some documented samples show one string where the schema says list (for example
  `predictionStatussen`, `vias`, `halteToegankelijkheden`), and `geoCoordinaat` appears both as an object and as a
  `"lat,lng"` string. The server accepts both shapes.
* **Entity number in nearby stops.** The nearby-stops answer (`punten`) has `id`, `naam`, `afstand`, `geoCoordinaat`
  and `links`, but no entity number field. The server reads the entity from a `/haltes/<entity>/<stop>` link when one
  is present; otherwise `entity` is `null`.
* **Rate limits**, see "Get API access" above.
* **Stop number on the sign.** Whether `haltenummer` is the number printed on the physical stop sign.

## Security notes

* The subscription key is only sent as a header to De Lijn. It never appears in tool output, in error messages or in
  `/health`; tests check this for `/health`.
* Every path segment built from user input is URL-encoded.
* Anyone with the MCP URL can spend your De Lijn quota. Keep `MCP_ACCESS_KEY` secret; you can regenerate the De Lijn
  key on your portal profile at any time.

## Sources

* Developer portal and products: [data.delijn.be](https://data.delijn.be), [products](https://data.delijn.be/products)
* Product data with the licence text and approval flag:
  `https://data.delijn.be/developer/products/5978abf6e8b4390cc83196ad?api-version=2022-04-01-preview`
* OpenAPI definitions, as exported by the portal:
  `https://data.delijn.be/developer/apis/KernOpenDataServicesV1?export=true&format=openapi%2Bjson&api-version=2022-04-01-preview`
  and `https://data.delijn.be/developer/apis/ZoekOpenDataServicesV1?export=true&format=openapi%2Bjson&api-version=2022-04-01-preview`
