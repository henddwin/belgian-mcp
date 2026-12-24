# @belgian-mcp/fluvius

Read-only MCP server for the [Fluvius open data portal](https://opendata.fluvius.be). Fluvius is the distribution
grid operator for electricity and gas (and more) in Flanders. Its portal publishes aggregated data about the grid:
which operator serves a postcode, how much electricity and gas each sector and each street uses, how many solar
panels, batteries and private EV charge points are connected, energy sharing, and how far the digital meter
roll-out has got.

With this server an AI agent can answer questions like "which grid operator is our new shop in 9000 on", "how much
electricity do households in Gent use compared to industry", "how many home batteries are there in our postcode" or
"what does an average connection on our street use per year".

* **No key needed.** The public datasets are open to anyone. An optional API key can be set.
* **Read-only.** The Explore API only supports `GET`, and `src/client.ts` holds an allowlist of the five catalogue
  and dataset paths this server may call. There are no write tools and no `FLUVIUS_ALLOW_WRITE` switch.
* **Aggregated data only.** The datasets are per municipality, postcode, street, sector or month. There is no data
  about a single customer, EAN or meter. For your own meter data use [Mijn Fluvius](https://mijn.fluvius.be); it is not
  part of this API.
* Two transports: stdio (Claude Desktop, Claude Code, Cursor) and streamable HTTP at `/mcp` (remote connectors).
* Identical calls are cached (default 5 minutes) to stay within the daily call quota.

See [AGENTS.md](AGENTS.md) for what an agent should know about the data before using these tools.

## Tools

| Tool | What comes back | Dataset |
| --- | --- | --- |
| `fluvius_list_datasets` | The datasets on the portal with ID, Dutch and English title, theme, record count, last change and licence. Full-text search. | catalogue |
| `fluvius_get_dataset` | One dataset's description, field names with type and meaning, facets, attachments and licence. | any |
| `fluvius_query_records` | Rows from any dataset with ODSQL `select`, `where`, `group_by`, `order_by`, `refine`, `exclude` and paging. | any |
| `fluvius_list_facet_values` | Distinct values with counts of one or more facet fields, to get exact spellings before filtering. | any |
| `fluvius_list_attachments` | Files attached to a dataset (legends, zipped consumption profiles) with download URLs. | any |
| `fluvius_get_grid_operator` | Electricity and gas grid operator (DNB) and both gas type fields (H or L) for a postcode or municipality, with a note when they disagree. | `1_23-dnb-per-gemeente-en-per-sector` |
| `fluvius_get_consumption_by_sector` | Yearly off-take and injection per NACE sector (and optionally subsector) in one municipality, latest year by default. | `1_01-verbruiksgegevens-op-nace-sectorniveau000` |
| `fluvius_get_street_consumption` | Yearly electricity and gas use in kWh per matching street, with kWh per access point. | `1_03-verbruiksgegevens-op-straatniveau` |
| `fluvius_get_local_production` | Local production installations and installed kVA per technology, for one municipality or the whole Fluvius area, latest monthly snapshot. A month without rows returns the snapshots that do exist. | `1_33-lp-open-data-fluvius` |
| `fluvius_summarize_production_installations` | Production installations in one postcode, grouped by type or by year of commissioning. | `1_20-lijst-van-decentrale-productie-installaties-gekoppeld-aan-het-distributiene` |
| `fluvius_summarize_ev_charge_points` | Registered private EV charge points in one postcode per year, with total kVA. | `1_21-aangemelde-oplaadpunten-voor-ev` |
| `fluvius_summarize_storage_systems` | Home batteries and larger batteries in one postcode: count, kWh capacity and kVA. | `1_22-energieopslagsystemen-gekoppeld-op-distributienet` |
| `fluvius_get_energy_sharing` | Active energy-sharing groups and participating access points per group type, latest month by default. | `energiedelen-in-vlaanderen-per-gemeente` |
| `fluvius_count_access_points` | Active access points per energy, market service and metering type in one postcode, with the digital meter share over all access points and over off-take access points only. | `1_17-aantal-actieve-toegangspunten` |

## Where the API facts come from

* The portal serves its own OpenAPI document: <https://opendata.fluvius.be/api/explore/v2.1/swagger.json>
  (Opendatasoft Explore API v2.1). Paths, parameter names, the `limit` and `offset` caps and the error shapes in this
  server come from it. The tests check every request against a copy of its operation list
  (`test/fixtures/openapi-operations.json`).
* The Explore API reference, including ODSQL and authentication:
  <https://help.opendatasoft.com/apis/ods-explore-v2/> (Opendatasoft now trades as Huwise; `help.huwise.com`
  redirects there).
* Dataset IDs, field names and field meanings come from the portal's catalogue endpoint
  (<https://opendata.fluvius.be/api/explore/v2.1/catalog/datasets>), read on 24 December 2026. The recorded
  responses in `test/fixtures/recorded.json` are public, aggregated open data from that day.

## Get access

You do not need an account or a key for the public datasets.

1. Open <https://opendata.fluvius.be> to browse the datasets in a browser, or call
   `https://opendata.fluvius.be/api/explore/v2.1/catalog/datasets` directly.
2. Run the server as below. Nothing has to be configured.

Optional API key. The Explore API docs say an authenticated user can get access to restricted datasets and larger
call quotas, and that keys are managed on `https://<domain>/account/` under **My API keys**. On this portal that is
<https://opendata.fluvius.be/account/>. Whether Fluvius lets the public create accounts there, and whether a key
raises the quota on this portal, is **unverified**. If you have a key, set it in `FLUVIUS_API_KEY`; the server sends it
as `Authorization: Apikey <key>`, the header form the docs recommend.

Licence. Every dataset's metadata points to the "Open data license - FLUVIUS" at
<https://opendata.fluvius.be/p/licentieopendatafluvius> (read on 24 December 2026). It grants a free, non-exclusive,
worldwide right of unlimited duration to copy, publish, redistribute, adapt and commercially reuse the datasets. In
return every reuse must name the source (at least the name Fluvius) and the date of the last update, for example with
a link to the dataset; it may not suggest that Fluvius endorses the reuse. The data comes without warranty and the
licence falls under Belgian law. Read the page itself before you republish the data.

## Environment

All variables are listed in [.env.example](.env.example). None is required for stdio.

| Variable | Needed | Meaning |
| --- | --- | --- |
| `FLUVIUS_API_KEY` | no | Opendatasoft API key, sent as `Authorization: Apikey <key>` |
| `FLUVIUS_BASE_URL` | no | Override of `https://opendata.fluvius.be/api/explore/v2.1` |
| `FLUVIUS_CACHE_SECONDS` | no | Cache identical calls (default 300, 0 = off) |
| `MCP_ACCESS_KEY` | HTTP only | Shared secret, min 16 characters (`openssl rand -hex 32`) |
| `PORT` | HTTP only | Default 3000 |

## Run it locally

```bash
cd packages/fluvius
npm install
npm run build
npm test          # offline, recorded responses, no network
```

### Claude Desktop

In `claude_desktop_config.json` (Settings > Developer > Edit Config):

```json
{
  "mcpServers": {
    "fluvius": {
      "command": "node",
      "args": ["/ABSOLUTE/PATH/belgian-mcp/packages/fluvius/dist/stdio.js"]
    }
  }
}
```

Once the package is published to npm you can use `"command": "npx", "args": ["-y", "@belgian-mcp/fluvius"]` instead.

### Claude Code

```bash
claude mcp add fluvius -- node /ABSOLUTE/PATH/belgian-mcp/packages/fluvius/dist/stdio.js
```

## Run it remote

HTTP mode serves streamable HTTP (stateless, JSON responses) at:

* `POST /mcp` with `Authorization: Bearer <MCP_ACCESS_KEY>`, or
* `POST /mcp/<MCP_ACCESS_KEY>` for clients that only accept a URL (for example a claude.ai custom connector).

It refuses to start without `MCP_ACCESS_KEY`, even though the data is public: an open endpoint would let anyone spend
the shared daily quota. `GET /health` reports whether an API key and the access key are configured, without revealing
them.

```bash
npm install && npm run build
MCP_ACCESS_KEY=$(openssl rand -hex 32) PORT=3000 npm start
```

Put it behind HTTPS on any Node host (Railway, Fly.io, Render, a VM, Docker). Then add
`https://your-host/mcp/<MCP_ACCESS_KEY>` as a custom connector in Claude.

## Hosted on mcp.vandam.ai

A hosted copy runs at `https://mcp.vandam.ai/fluvius/mcp`. Fluvius open data is public, so no headers are needed. To use your own Opendatasoft key and quota instead of the shared one, send it as `X-Fluvius-Api-Key: <key>`. Hosted routes are read-only.

## Limits and errors

* Without `group_by` the API returns at most 100 rows per call and `offset + limit` may not exceed 10,000 (the
  OpenAPI document says "less than"; the live API accepted exactly 10,000 and rejected 10,001 on 24 December 2026). With
  `group_by` the cap is 20,000 (this server caps grouped calls at 1,000 rows to keep answers small). Larger extracts
  need the API's `/exports` endpoints, which this server does not wrap.
* On 24 December 2026 anonymous responses carried `x-ratelimit-limit: 5000` with a reset at midnight UTC. The OpenAPI
  document only shows an example quota (10,000 calls per day), so treat the exact number as observed, not promised.
* Upstream errors come back with the HTTP status, the Opendatasoft error code and the vendor's message, for example
  `Fluvius open data API 404 NotFoundResource: The requested dataset doesnotexist does not exist.` A 429 also shows the
  call limit and reset time.

## Unverified

* Whether the public can create an account and API key on this portal, and what a key changes.
* The unit of `afname` and `injectie` in the per-sector dataset (`1_01`); the dataset does not state it. The street
  dataset (`1_03`) names its fields `afname_kwh` and `injectie_kwh`.
* Whether streets or sectors with very few connections are left out for privacy.
* The exact meaning of the direction value `Gecombineerd` in the consumption datasets.
* Whether the per-sector totals in `1_01` include yearly-read meters. The field descriptions of `afname` and
  `injectie` say the values are measured only for continuous and digital access points.
* What the two gas type fields in `1_23` (`gastype` and `gastype_fluvius`) each mean. They have the same description
  but differ for some postcodes (for example 2800 on 24 December 2026; then 406 rows had `L` against `H`, and
  `gastype_fluvius` also holds the value `Niet Fluvius`). The tool returns both and adds a note when they
  differ.
* Treating `S_PUROFFT` and `S_COMPENS` as the off-take access points in `1_17` is this server's reading of the
  `marktservice_code` field description; the dataset does not define a "connection".
* In `1_22` (batteries) some rows share the same `unieke_order_id` (200,570 rows, 198,588 distinct IDs on
  24 December 2026). The tool counts rows; whether a shared order ID means one system or several is not documented.
