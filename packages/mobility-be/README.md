# @belgian-mcp/mobility-be

Read-only MCP server for Belgian calendar and mobility reference data that small companies ask about every week:
which days are legal public holidays, when the schools are off in each community, how many working days lie between
two dates, where a shared bike or scooter is free right now, and how full the Ghent car parks are.

* **No keys.** Every source is public and keyless. You only set `MCP_ACCESS_KEY` when you run it as a remote server.
* **Read-only.** There are no write tools: nothing can be booked, reserved or changed. `src/client.ts` only sends GET
  requests, and only to the hosts of the sources below; any other host is refused before a request leaves the process.
* The `belgium` package in this repo also lists the ten legal holidays (`belgium_list_public_holidays`). This package
  adds the OpenHolidays cross-check, school holidays per community and working-day counts.
* **No overlap with [mcp-belgium](https://github.com/lacausecrypto/mcp-belgium).** That server already covers iRail
  (SNCB trains), STIB, Infrabel, Transitous trip planning across SNCB, STIB, De Lijn and TEC, KBO, BeST addresses,
  Statbel, IRCELINE air quality, KMI weather, data.gov.be and the Brussels and Wallonia open-data portals. Use it for
  those. This package adds what it lacks.
* Two transports: stdio (Claude Desktop, Claude Code, Cursor) and streamable HTTP at `/mcp` (remote connectors).

See [AGENTS.md](AGENTS.md) for what an agent should know before using these tools.

## Sources

| Source | What it gives | Docs |
| --- | --- | --- |
| OpenHolidays API | Belgian public holidays and school holidays per community (BE-NL, BE-FR, BE-DE) | [openholidaysapi.org](https://www.openholidaysapi.org), [OpenAPI definition](https://openholidaysapi.org/swagger/v1/swagger.json), data licence ODbL ([data repo](https://github.com/openpotato/openholidaysapi.data)) |
| FOD WASO (no API) | The list of the ten legal public holidays, used to compute holidays and working days locally | [werk.belgie.be: Feestdagen](https://werk.belgie.be/nl/themas/feestdagen-en-verloven/feestdagen) |
| GBFS feeds of the operators | Live stations, docks and free-floating vehicles of Blue-bike, Villo!, Velo Antwerpen, Li Bia Velo, nextbike, Donkey Republic, Dott, Lime, Bolt, Voi, Bird, Felyx and Getaround | [GBFS specification](https://gbfs.org/specification/) (versions [2.3](https://github.com/MobilityData/gbfs/blob/v2.3/gbfs.md) and [3.0](https://github.com/MobilityData/gbfs/blob/v3.0/gbfs.md)); feed list from the [MobilityData systems catalogue](https://github.com/MobilityData/gbfs/blob/master/systems.csv) |
| Stad Gent open data | Live occupancy of the city car parks and monitored bike parkings | [Real time bezetting parkeergarages Gent](https://data.stad.gent/explore/dataset/bezetting-parkeergarages-real-time/), [Real time bezettingen fietsenstallingen Gent](https://data.stad.gent/explore/dataset/real-time-bezettingen-fietsenstallingen-gent/), [Opendatasoft Explore API v2.1](https://help.opendatasoft.com/apis/ods-explore-v2/); licence Modellicentie Gratis Hergebruik |

## Tools

| Tool | What comes back | Source |
| --- | --- | --- |
| `mobility_be_list_public_holidays` | Public holidays in a year or range, each flagged `legalPaidHoliday` and with its weekday; lists any legal holiday the upstream data lacks. | OpenHolidays `/PublicHolidays` + local legal list |
| `mobility_be_list_school_holidays` | School holiday periods for the Flemish (BE-NL), French (BE-FR) and/or German-speaking (BE-DE) community. | OpenHolidays `/SchoolHolidays` |
| `mobility_be_check_date` | For one date: weekday, legal holiday or not, other listed holidays, communities with school holidays. | OpenHolidays + local legal list |
| `mobility_be_count_working_days` | Working days between two dates (Monday to Friday minus legal holidays), with weekend holidays listed apart. | Local computation, no network |
| `mobility_be_list_shared_mobility_systems` | The shared bike, scooter and car systems this server reads, with `system_id`, city and kind. | Built-in list, no network |
| `mobility_be_find_stations` | Stations of one bike-share system near a point or by name, with bikes per type, free docks and a staleness flag. | GBFS `station_information` + `station_status` (+ `vehicle_types`) |
| `mobility_be_get_station` | Live status of one station. | Same as above |
| `mobility_be_find_vehicles` | Rentable free-floating vehicles of one operator near a point, by type, with range and battery. | GBFS `free_bike_status` (2.x) or `vehicle_status` (3.0) |
| `mobility_be_list_ghent_car_parks` | Ghent car parks with free spaces, capacity, open now, temporarily closed, address, LEZ category. | data.stad.gent Explore v2.1 `records` |
| `mobility_be_list_ghent_bike_parkings` | Free and occupied places in the monitored Ghent bike parkings. | data.stad.gent Explore v2.1 `records` |

## Get access

There is nothing to sign up for. All three APIs answer without a key or account:

1. OpenHolidays: `GET https://openholidaysapi.org/PublicHolidays?countryIsoCode=BE&validFrom=...&validTo=...`. The
   parameters are those of the [OpenAPI definition](https://openholidaysapi.org/swagger/v1/swagger.json).
2. GBFS: each operator publishes an auto-discovery file (`gbfs.json`) that lists its other feeds. The URLs this server
   uses are in [src/systems.ts](src/systems.ts), taken from the MobilityData catalogue and checked on 24 December 2026.
3. Stad Gent: `GET https://data.stad.gent/api/explore/v2.1/catalog/datasets/<dataset>/records?limit=100` (and
   `&offset=100`, ... when `total_count` is larger).

## Environment

All variables are listed in [.env.example](.env.example).

| Variable | Needed | Meaning |
| --- | --- | --- |
| `MOBILITY_BE_CACHE_SECONDS` | no | Cache identical upstream answers for N seconds (default 60, 0 = off) |
| `MOBILITY_BE_TIMEOUT_MS` | no | Timeout per upstream request (default 20000) |
| `MCP_ACCESS_KEY` | HTTP only | Shared secret, min 16 characters (`openssl rand -hex 32`) |
| `PORT` | HTTP only | Default 3000 |

## Run it locally

```bash
cd packages/mobility-be
npm install
npm run build
npm test          # offline, synthetic fixtures in the documented shapes, no network
```

### Claude Desktop

In `claude_desktop_config.json` (Settings > Developer > Edit Config):

```json
{
  "mcpServers": {
    "mobility-be": {
      "command": "node",
      "args": ["/ABSOLUTE/PATH/belgian-mcp/packages/mobility-be/dist/stdio.js"]
    }
  }
}
```

Once the package is published to npm you can use `"command": "npx", "args": ["-y", "@belgian-mcp/mobility-be"]` instead.

### Claude Code

```bash
claude mcp add mobility-be -- node /ABSOLUTE/PATH/belgian-mcp/packages/mobility-be/dist/stdio.js
```

## Run it remote

HTTP mode serves streamable HTTP (stateless, JSON responses) at:

* `POST /mcp` with `Authorization: Bearer <MCP_ACCESS_KEY>`, or
* `POST /mcp/<MCP_ACCESS_KEY>` for clients that only accept a URL (for example a claude.ai custom connector).

It refuses to start without `MCP_ACCESS_KEY`. `GET /health` reports whether the key is configured, without revealing it.

```bash
MCP_ACCESS_KEY=$(openssl rand -hex 32) npm start
```

On Vercel, `vercel.json` builds the package and serves `dist/http.js` through `api/index.js`; set `MCP_ACCESS_KEY` in
the project's environment variables.

## Hosted on mcp.vandam.ai

Endpoint: `https://mcp.vandam.ai/mobility-be/mcp`. Every source is public and keyless, so no headers are needed. Hosted routes are read-only.

## Looked at and not wrapped

* **transportdata.be** (the Belgian National Access Point for transport data) showed a "Temporarily unavailable" page
  on 24 December 2026, so its catalogue API could not be read or confirmed.
* **TEC GTFS and GTFS-RT**: trip planning across TEC is already in mcp-belgium through Transitous. Direct TEC real-time
  access was not confirmed as keyless on a primary source.
* **Brussels Airport**: no public, documented flight API was found; the flight information is only on the website.
* **Sciensano**: its open data is public-health statistics, not something an SME operator asks for, and it is not
  mobility data.
* **Pony** scooters: the catalogue URL carries an embedded key without published terms, so it is left out.
* **Lime Antwerp** (HTTP 404) and **Felyx Antwerp** (HTTP 410) feeds were gone on 24 December 2026.

## Unverified

These points were not confirmed on a primary source. Check them before relying on them.

* **unverified**: the operators' terms of reuse for their GBFS feeds. They are published openly and listed in the
  MobilityData catalogue, but this package did not review each operator's licence.
* **unverified**: whether Blue-bike's live counts are current. On 24 December 2026 many Blue-bike stations reported a
  `last_reported` time months or years in the past, and `num_docks_available` equalled the capacity. The tools mark
  such stations `stale: true`.
* **unverified**: the exact school holiday dates per year. OpenHolidays is community-maintained; the authoritative
  calendars are published by each community's education department.
* **unverified**: OpenHolidays rate limits are not documented. The limit that `validTo` lies at most 1095 days after
  `validFrom` is what the live API answers ("The maximum date range is 1095 days."), not a documented limit.
* **unverified**: whether every listed feed is still in service. On 24 December 2026 the Lime Brussels and Bird Antwerp
  vehicle feeds answered HTTP 200 with zero vehicles (Bird with `last_updated` 0), and Donkey Republic Kortrijk &
  Leiedal listed no stations. The tools return `vehiclesInFeed` / `stationsInFeed` and a note when a feed is empty, so
  an empty feed is not read as "nothing nearby".
* **unverified**: how far ahead OpenHolidays carries each community's school calendar. On 24 December 2026 it had
  BE-NL dates up to the end of August 2029, BE-FR up to the start of summer 2027 and BE-DE only up to the end of August 2026.
  The tools return `communitiesWithoutData` / `communitiesWithoutSchoolData` when a community has no rows, instead of
  presenting that as "no holiday".

The Opendatasoft cap of 100 records per request (and `offset + limit` below 10000) is documented in the Explore v2.1
OpenAPI definition served at `https://data.stad.gent/api/explore/v2.1/swagger.json`; the client pages with `offset`.
