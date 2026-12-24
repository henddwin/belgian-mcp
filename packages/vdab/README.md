# @belgian-mcp/vdab

Read-only MCP server for the open data APIs of [VDAB](https://www.vdab.be), the public employment and training
service of Flanders. It covers two API products from VDAB's
[open data developer portal](https://developer.vdab.be/opendata/):

* **Competent 2**: the standard language for occupations and competences in Belgium, maintained by VDAB. It holds
  occupational profiles (*beroepscompetentieprofielen*) and their building blocks: technical competences, skills,
  knowledge items, behavioural indicators, soft skills, alternative job titles, economic sectors, areas of interest,
  proofs of learning and regions. An agent can use it to write or check a job description, build a skills matrix, or
  follow what changed in a new release.
* **VDAB evenementen**: the upcoming VDAB events (job fairs, info sessions and similar) as published on vdab.be.

What this server does **not** include, and why: VDAB's vacancy API, training search API ("Vind een opleiding"),
profile API and reference API sit on a separate portal (`developer.vdab.be/openservices`) and may only be used after
VDAB approves a partnership and a cooperation agreement is signed. See [Not included](#not-included-vacancies-trainings-profiles).

* **Read-only.** Both open data APIs only offer GET, and the client can only send GET. There are no write tools;
  `VDAB_ALLOW_WRITE` has no effect.
* Two transports: stdio (Claude Desktop, Claude Code, Cursor) and streamable HTTP at `/mcp` (remote connectors).
* Identical calls are cached (default 5 minutes, at most 500 answers per process).

See [AGENTS.md](AGENTS.md) for what an agent should know about Competent data before using these tools.

## Tools

| Tool | What comes back | VDAB call |
| --- | --- | --- |
| `vdab_list_competent_releases` | The Competent release numbers. | `GET /releases` |
| `vdab_get_competent_release` | One release or `current`: number, description, date, previous and next release. Good first call to test the key. | `GET /releases/{releaseNumber}` |
| `vdab_search_competent` | Keyword search over occupations, alternative job titles, competences, skills and more: ID, type, code, title, highlight. | `GET /search` |
| `vdab_get_competent_by_ids` | Type, code and title for up to 50 IDs at once. | `GET /search/{ids}` |
| `vdab_list_competent_items` | One page of a list of occupational profiles, technical competences, skills, knowledge items, behavioural indicators, soft skills, alternative names, economic sectors, areas of interest, proofs of learning or regions. | `GET /releases/{releaseNumber}/{type}` |
| `vdab_get_competent_item` | One item by ID. A technical competence comes with its skill, knowledge items and behavioural indicators. | `GET /releases/{releaseNumber}/{type}/{id}` |
| `vdab_check_competent_usage` | Whether an item is used in at least one occupational profile (true or false). | `GET /releases/{releaseNumber}/{type}/{id}/occupationalprofiles/used` |
| `vdab_list_competent_changes` | Changes against the previous release: CREATE, UPDATE, DELETE, REPLACE, with the most likely replacement. | `GET /releases/{releaseNumber}/deltas` |
| `vdab_list_events` | Upcoming VDAB event sessions: title, category, target group, date, online or address, organiser, URL. Organiser filters go to VDAB; text, place, date and online filters are applied locally. | `GET /evenementen` |

Competent paths are relative to `https://api.vdab.be/services/opendata/competent/v2`, the events path to
`https://api.vdab.be/services/opendata/evenementen/v1`. Both base URLs, every path, query parameter and response field
were taken from the OpenAPI files VDAB publishes on the open data portal (Competent 2 API version 4.0.0, VDAB
evenementen API version 1.0.0, downloaded 24 December 2026 through "API-specificaties downloaden" on
[Competent 2](https://developer.vdab.be/opendata/product/467) and
[Evenementen](https://developer.vdab.be/opendata/product/469)). The tests check every request against the list of
documented paths and query parameters in `test/fixtures/openapi-operations.json`.

## Get API access (free, self-service)

VDAB states that Competent 2 data are open data without restrictions on use and that the Competent 2 API is freely
available to everyone ([Competent-data afnemen met Competent 2 API](https://extranet.vdab.be/api-center-excellence-coe/competent-data-ophalen-met-competent-api)).
Requests for open data APIs are processed automatically, so you can start right away
([onboarding page](https://extranet.vdab.be/api-center-excellence-coe/hoe-verloopt-de-voorbereiding-onboarding)).
The steps below follow VDAB's manual
[Toegang tot open data-api's van VDAB (January 2026, PDF)](https://extranet.vdab.be/system/files/media/bestanden/2026-01/Toegang%20tot%20open%20data-api%27s%20van%20VDAB_jan-2026.pdf).

1. Go to [developer.vdab.be/opendata](https://developer.vdab.be/opendata/) and click **Account aanmaken**
   (Create account). Use a personal e-mail address you can read as user name, and choose a password.
2. Open the confirmation e-mail (it comes from a no-reply address, so check your spam folder) and click the link.
   Then sign in.
3. Open **Apps** at the top and create an application. Only the title is required; description and OAuth redirect URL
   are not used and can stay empty.
4. Copy the **API key** shown after registration. An API secret is shown as well, only once; this server does not
   need it.
5. Open **API Producten**, choose **Competent 2**, pick the **Developer** plan and subscribe your application. Do the
   same for **Evenementen** if you want the events tool. The subscription is processed automatically.
6. Put the API key in `VDAB_API_KEY`. The server sends it in the `X-IBM-Client-Id` header, as the OpenAPI files and
   the manual prescribe.

Whether one application can hold both subscriptions with one key is **unverified** (it is how the IBM API Connect
portal normally works, but this was not tested with a real key). If the events tool answers 403 while Competent
works, subscribe the application to Evenementen as well.

VDAB has no separate test environment for Competent 2: you test on the live API
([Competent 2 page](https://extranet.vdab.be/api-center-excellence-coe/competent-data-ophalen-met-competent-api)).
Questions go to the API Center of Excellence at api.coe@vdab.be
([API CoE](https://extranet.vdab.be/api-center-excellence-coe)).

## Not included: vacancies, trainings, profiles

These APIs exist but cannot be opened by a user on their own, so this server does not wrap them:

* **Vacature API** (search and read VDAB vacancies): you may use it after VDAB has approved a partnership with you and
  after signing a cooperation agreement, for professional purposes only, and the exchange must add value for VDAB and
  your organisation. On 24 December 2026 the page also said that no new requests could be submitted for the time being
  ([Vacatures afnemen met de Vacature API](https://extranet.vdab.be/api-center-excellence-coe/vacatures-ophalen-met-de-vacatures-api)).
* **Opleiding API** ("Vind een opleiding"), **Profiel API** (only for Federgon members) and **Referentie API** (only
  as support for an API you already have an agreement for) are listed on the partner portal
  [developer.vdab.be/openservices](https://developer.vdab.be/openservices/), where an account is requested through the
  API Center of Excellence and access starts after approval. The request form is only for organisations, not for
  natural persons ([request form](https://extranet.vdab.be/aanvraagformulier-data-uitwisseling-met-vdab)).
* **Vacature Posting API** (publish your vacancies on vdab.be) needs a cooperation agreement and an onboarding with a
  test phase of ideally at most three months
  ([onboarding page](https://extranet.vdab.be/api-center-excellence-coe/hoe-verloopt-de-voorbereiding-onboarding)).

## Environment

All variables are listed in [.env.example](.env.example).

| Variable | Needed | Meaning |
| --- | --- | --- |
| `VDAB_API_KEY` | yes | API key of your application on the open data portal (sent as `X-IBM-Client-Id`) |
| `VDAB_COMPETENT_BASE_URL` | no | Override of the Competent 2 base URL |
| `VDAB_EVENTS_BASE_URL` | no | Override of the events base URL |
| `VDAB_CACHE_SECONDS` | no | Cache identical calls (default 300, 0 = off) |
| `MCP_ACCESS_KEY` | HTTP only | Shared secret, min 16 characters (`openssl rand -hex 32`) |
| `PORT` | HTTP only | Default 3000 |

## Hosted on mcp.vandam.ai

Use it without running anything: `https://mcp.vandam.ai/vdab/mcp`. It answers with VANDAM's own free VDAB open data key. To use your own key (your own call quota), send it as header `X-Vdab-Api-Key: <your VDAB_API_KEY>`. Hosted routes are read-only.

## Run it locally

```bash
cd packages/vdab
npm install
npm run build
npm test          # offline: VDAB's documented sample and synthetic fixtures, no network
```

### Claude Desktop

In `claude_desktop_config.json` (Settings > Developer > Edit Config):

```json
{
  "mcpServers": {
    "vdab": {
      "command": "node",
      "args": ["/ABSOLUTE/PATH/belgian-mcp/packages/vdab/dist/stdio.js"],
      "env": { "VDAB_API_KEY": "your-api-key" }
    }
  }
}
```

Once the package is published to npm you can use `"command": "npx", "args": ["-y", "@belgian-mcp/vdab"]` instead.

### Claude Code

```bash
claude mcp add vdab -e VDAB_API_KEY=your-api-key -- node /ABSOLUTE/PATH/belgian-mcp/packages/vdab/dist/stdio.js
```

## Run it remote

HTTP mode serves streamable HTTP (stateless, JSON responses) at:

* `POST /mcp` with `Authorization: Bearer <MCP_ACCESS_KEY>`, or
* `POST /mcp/<MCP_ACCESS_KEY>` for clients that only accept a URL (for example a claude.ai custom connector).

It refuses to start without `MCP_ACCESS_KEY`. `GET /health` reports whether the VDAB key and the access key are
configured, without revealing them.

### Any Node host (Railway, Fly.io, Render, a VM, Docker)

```bash
npm install && npm run build
VDAB_API_KEY=... MCP_ACCESS_KEY=$(openssl rand -hex 32) PORT=3000 npm start
```

Put it behind HTTPS. Then add `https://your-host/mcp/<MCP_ACCESS_KEY>` as a custom connector in Claude.

### Vercel

`vercel.json` and `api/index.js` are included: Vercel runs `npm run build` and serves the Express app from
`dist/http.js` as one function (region `fra1`).

1. Import the repository in Vercel and set **Root Directory** to `packages/vdab`.
2. Add the environment variables `VDAB_API_KEY` and `MCP_ACCESS_KEY`.
3. Deploy, then open `https://<project>.vercel.app/health`: `vdab_configured` and `mcp_access_key_configured`
   should both be `true`.
4. Connector URL: `https://<project>.vercel.app/mcp/<MCP_ACCESS_KEY>`.

On Vercel the server cannot refuse to boot, so without `MCP_ACCESS_KEY` every `/mcp` request answers 401.

## Limits and errors

* The Developer plan allows 2000 calls per minute per API (shown on the product pages of the open data portal).
* Errors carry VDAB's HTTP status and VDAB's own message. A request without a valid key gets
  `401 Unauthorized: Invalid client id or secret.` from the gateway (observed on 24 December 2026).

## What is unverified

* No call was made with a real API key while building this server. Request shapes follow the OpenAPI files and VDAB's
  published example; response handling follows the documented schemas. **Unverified** against live data.
* Which languages VDAB returns when `lang` is left out is not documented. **Unverified.**
* The names of the HAL links on an occupational profile (which lead to its building blocks) are not listed in the
  OpenAPI file; the server passes them through as they come. **Unverified.**
* Whether one application key covers both products (see above). **Unverified.**
* `/search` sort values: the OpenAPI file only names SCORE (default) and TITLE, in an error example. Other sort
  properties are **unverified**.
* The default of the `usedInOccupationalProfiles` list filter: the OpenAPI file gives `USED` as schema default but
  says in the parameter text that all items are returned when it is left out. **Unverified** which one holds; pass
  `ALL` or `USED` explicitly.
* VDAB documents no maximum page `size`; this server allows at most 100 per page.

## Security notes

* The API key never appears in tool output, in `/health` or in request URLs; tests check this.
* Path segments are URL-encoded and IDs and release numbers are validated before a request leaves the process.
* The data are public, but the `MCP_ACCESS_KEY` still protects your VDAB key's call budget. Keep it secret.
