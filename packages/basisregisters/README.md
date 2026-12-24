# @belgian-mcp/basisregisters

Read-only MCP server for the official Flemish address and building register (Basisregisters Vlaanderen,
"gebouwen- en adressenregister") and two Geopunt services of Digitaal Vlaanderen: Geolocation (autocomplete,
geocoding, reverse geocoding) and CaPaKey (cadastral parcels).

An agent can use it to check and clean customer or delivery addresses, find the official spelling and register ID of
an address, put an address on a map, find the address nearest to a point, and go from an address to its cadastral
parcel, building and building units.

Coverage: the register and CaPaKey cover the Flemish Region. Geolocation also covers Brussels (it uses UrbIS data
there). Wallonia is not in these sources.

All data is public. The read endpoints work without any account. Nothing can be changed through this server: the
register's own write endpoints ("acties") are for municipal address administrators with an OAuth scope such as
`dv_ar_adres_beheer` and are not wrapped, so there is no `BASISREGISTERS_ALLOW_WRITE` switch.

## Tools

| Tool | What comes back | Source |
|---|---|---|
| `basisregisters_match_address` | Up to 10 candidate addresses for a structured address, with a score (0-100), official spelling, IDs, status and position. | `GET /v2/adresmatch` |
| `basisregisters_search_addresses` | Free-text hits for addresses or street names, with their object ID. | `GET /v2/adressen/zoeken` |
| `basisregisters_suggest_addresses` | Autocomplete lines for a partial address. | Geolocation `GET v4/Suggestion` |
| `basisregisters_geocode_address` | Coordinates in WGS84, Lambert 72 and Lambert 2008, address parts and accuracy type for one address line. | Geolocation `GET v4/Location?q=` |
| `basisregisters_find_nearest_address` | The closest address to a point, within 1,000 m. | Geolocation `GET v4/Location?latlon=` or `?xy=` |
| `basisregisters_get_address` | One address by ID: full address, street, house and box number, postcode, NIS code, status, position. | `GET /v2/adressen/{id}` |
| `basisregisters_list_addresses` | Addresses that match exact filters (for example every box number at one house number), with paging. | `GET /v2/adressen` |
| `basisregisters_list_streets` | Official street names with street ID and status. | `GET /v2/straatnamen` |
| `basisregisters_get_municipality` | Names per language, official and facility languages, status. | `GET /v2/gemeenten/{nis}` |
| `basisregisters_list_municipalities` | NIS code, name and status, to resolve a name to a NIS code. | `GET /v2/gemeenten` |
| `basisregisters_get_postal_code` | Municipality, postal names, status and NUTS3 code of a postcode. | `GET /v2/postinfo/{postcode}` |
| `basisregisters_list_postal_codes` | Postcodes of a municipality or postal name. | `GET /v2/postinfo` |
| `basisregisters_get_parcel` | A parcel in the register by CaPaKey, with linked address IDs. | `GET /v2/percelen/{capakey}` |
| `basisregisters_list_parcels` | Parcels linked to an address ID. | `GET /v2/percelen?adresObjectId=` |
| `basisregisters_get_cadastral_parcel` | Municipality, cadastral department and section, parcel number parts, addresses, centre and bounding box (optionally the outline). | CaPaKey `GET v2/parcel/{part1}/{part2}` |
| `basisregisters_find_parcel_at_point` | The cadastral parcel that contains a coordinate. | CaPaKey `GET v2/parcel?x=&y=` |
| `basisregisters_get_building` | Status, measuring method, building units and parcels of a building (optionally the outline as GML). | `GET /v2/gebouwen/{id}` |
| `basisregisters_list_buildings` | Buildings on one parcel. | `GET /v2/gebouwen?caPaKey=` |
| `basisregisters_get_building_unit` | Status, function, position, building and linked addresses of a building unit. | `GET /v2/gebouweenheden/{id}` |
| `basisregisters_list_building_units` | Building units linked to an address or a building. | `GET /v2/gebouweenheden` |

All tools are read-only (`readOnlyHint: true`, `destructiveHint: false`, `openWorldHint: true`).

## Get API access

Nothing is needed to start. Sources (read in December 2026):

* The register's read endpoints are anonymous. Anonymous use shares one limit of 25 requests per second across all
  anonymous users ([API keys](https://basisregisters.vlaanderen.be/apikey),
  [limits](https://basisregisters.vlaanderen.be/apikey/limieten)).
* The Geopunt CaPaKey service "is niet beveiligd" (has no security)
  ([CaPaKey REST Service](https://www.vlaanderen.be/digitaal-vlaanderen/onze-oplossingen/geografische-webdiensten/ons-api-aanbod/capakey-rest-service)).
* The Geopunt Geolocation pages do not mention a key
  ([service page](https://www.vlaanderen.be/digitaal-vlaanderen/onze-oplossingen/geografische-webdiensten/ons-api-aanbod/geolocation-service),
  [API help](https://geo.api.vlaanderen.be/geolocation/)). The calls answered without a key in December 2026.

For steady or heavier use of the register, request an API key. The documentation does not mention a price
(**unverified** whether it is free of charge):

1. Open [basisregisters.vlaanderen.be/apikey](https://basisregisters.vlaanderen.be/apikey) and follow
   "Vraag hier uw API key aan" to the request form of Digitaal Vlaanderen.
2. Fill in your details and submit. A new key gets the "Standaard" plan, 40 requests per second. Other plans are
   "Laag" (10) and "Hoog" (70); for unusual volumes, mail digitaal.vlaanderen@vlaanderen.be.
3. Put the key in `BASISREGISTERS_API_KEY`. The server sends it in the `x-api-key` header, and only to
   api.basisregisters.vlaanderen.be, never to the Geopunt host.

The address match endpoint has an extra limit shared by all keys, so it can answer HTTP 429 even when your own key is
below its limit ([API documentation](https://docs.basisregisters.vlaanderen.be/docs/api-documentation.html)).
On a 429 the server waits briefly and retries once, as the documentation advises, and then returns the error.

## Environment

| Variable | Required | Meaning |
|---|---|---|
| `BASISREGISTERS_API_KEY` | no | Register API key, for a higher rate limit. Empty = anonymous. |
| `BASISREGISTERS_BASE_URL` | no | Register base URL (https). Default `https://api.basisregisters.vlaanderen.be`. |
| `BASISREGISTERS_GEO_BASE_URL` | no | Geopunt host (https). Default `https://geo.api.vlaanderen.be`. |
| `MCP_ACCESS_KEY` | HTTP mode | Secret for `/mcp`, at least 16 characters. |
| `PORT` | no | HTTP port, default 3000. |

See [.env.example](.env.example).

## Run it locally

```bash
cd packages/basisregisters
npm install
npm run build
npm test          # offline, recorded public responses and documented samples, no network
```

### Claude Desktop

In `claude_desktop_config.json` (Settings > Developer > Edit Config):

```json
{
  "mcpServers": {
    "basisregisters": {
      "command": "node",
      "args": ["/ABSOLUTE/PATH/belgian-mcp/packages/basisregisters/dist/stdio.js"],
      "env": { "BASISREGISTERS_API_KEY": "" }
    }
  }
}
```

Once the package is published to npm you can use `"command": "npx", "args": ["-y", "@belgian-mcp/basisregisters"]`
instead.

### Claude Code

```bash
claude mcp add basisregisters -- node /ABSOLUTE/PATH/belgian-mcp/packages/basisregisters/dist/stdio.js
```

Add `-e BASISREGISTERS_API_KEY=your-key` before `--` if you have a key.

## Run it remote

HTTP mode serves streamable HTTP (stateless, JSON responses) at:

* `POST /mcp` with `Authorization: Bearer <MCP_ACCESS_KEY>`, or
* `POST /mcp/<MCP_ACCESS_KEY>` for clients that only accept a URL (for example a claude.ai custom connector).

It refuses to start without `MCP_ACCESS_KEY`, even though the data is public, so that nobody else spends your rate
limit. `GET /health` reports the hosts and whether a register key and the access key are set, without revealing them.

### Any Node host (Railway, Fly.io, Render, a VM, Docker)

```bash
npm install && npm run build
MCP_ACCESS_KEY=$(openssl rand -hex 32) PORT=3000 npm start
```

Put it behind HTTPS. Then add `https://your-host/mcp/<MCP_ACCESS_KEY>` as a custom connector in Claude.

### Vercel

`vercel.json` and `api/index.js` are included: Vercel runs `npm run build` and serves the Express app from
`dist/http.js` as one function (region `fra1`).

1. Import the repository in Vercel and set **Root Directory** to `packages/basisregisters`.
2. Add `MCP_ACCESS_KEY` (and `BASISREGISTERS_API_KEY` if you have one).
3. Deploy, then open `https://<project>.vercel.app/health`: `mcp_access_key_configured` should be `true`.
4. Connector URL: `https://<project>.vercel.app/mcp/<MCP_ACCESS_KEY>`.

On Vercel the server cannot refuse to boot, so without `MCP_ACCESS_KEY` every `/mcp` request answers 401.

## Hosted on mcp.vandam.ai

Endpoint: `https://mcp.vandam.ai/basisregisters/mcp`. This is public data, so no headers are needed; the host uses VANDAM's own register API key. To use your own key (and your own rate limit), send it as header `X-Basisregisters-Api-Key`. Hosted routes are read-only, and the base URL overrides are not honoured there.

## What is confirmed and what is not

Every endpoint, parameter and response field above comes from these primary sources, read on 24 December 2026:

* Register: the OpenAPI document behind the official API documentation,
  [docs.basisregisters.vlaanderen.be/docs/v2/docs.json](https://docs.basisregisters.vlaanderen.be/docs/v2/docs.json)
  (version 2026-11-23).
* Geolocation v4: [Location](https://geo.api.vlaanderen.be/geolocation/Help/Api/GET-v4-Location_q_latlon_xy_type_c)
  and [Suggestion](https://geo.api.vlaanderen.be/geolocation/Help/Api/GET-v4-Suggestion_q_c).
* CaPaKey v2: [help page](https://geo.api.vlaanderen.be/capakey/v2/Help) and its parcel pages.

Points the documentation leaves open, checked against the live service only:

* **unverified in the docs**: the CaPaKey help calls the two path parts of `parcel/{parcelCode1}/{parcelCode2}`
  "perceelnummer". The server sends the full CaPaKey split at the `/` (for example `44803C0298` and `00B000`),
  which is the form that answered correctly in December 2026. The bare perceelnummer form (`0298/00B000`) answered
  HTTP 500 in the same check, so the docs' wording cannot be taken literally.
* **unverified in the docs**: the register endpoint `/v2/adressen/zoeken` answers HTTP 406 when the request asks for
  `application/ld+json`, so the server always sends `Accept: application/json`.
* **unverified in the docs**: that Geolocation needs no key (the pages are silent; it answered without one).
* **unverified in the docs**: the Geolocation `ID` is documented only as "the id of the most distinctive address
  component". For house-number hits it equalled the register address object ID in live checks (Korenmarkt 10, Gent:
  602422), so the server presents it that way.
* **unverified in the docs**: the server accepts `_` as the exponent letter of a CaPaKey; no primary source confirms it.
* The Geolocation v4 documentation caps `c` at 5 (Location) and 25 (Suggestion), and the server enforces those caps.
* The CaPaKey documentation says that for WGS84 (`srs=4326`) `x` is the latitude and `y` the longitude. The server
  follows that, and the live service agreed.

## Errors

Upstream failures come back as tool errors with the HTTP status and the vendor's own message: RFC 7807 problem
documents from the register (title, detail and validation errors), plain text or `{"Message": ...}` from Geopunt.
A CaPaKey answer with HTTP 200 but `result.succes: false` (a field in the documented response) is also returned as an
error with its `errorMessage`. There is no fallback data and no mock mode.

## Security notes

* The register key goes only to api.basisregisters.vlaanderen.be and never appears in tool output or `/health`.
* Anyone with the MCP URL can use your rate limit. Keep `MCP_ACCESS_KEY` secret and rotate it if it leaks.
