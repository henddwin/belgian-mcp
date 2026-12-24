# @belgian-mcp/trustpilot

MCP server for [Trustpilot](https://business.trustpilot.com), the review platform many Belgian and Dutch web shops show
on their site next to (or instead of) Kiyoh. It lets an AI agent answer questions like "what is this shop's
TrustScore", "which 1-star reviews have we not answered" and "which order is this review about", straight from the
Trustpilot Business API.

* **Read-only by default.** Without extra settings the server only exposes lookup tools, and `src/client.ts` refuses
  every request that is not a GET before it leaves the process (the client credentials token request is the one
  exception: it reads a token and changes nothing).
* **Write tools are opt-in** with `TRUSTPILOT_ALLOW_WRITE=1`. Their descriptions start with "Writes:".
* Two transports: stdio (Claude Desktop, Claude Code, Cursor) and streamable HTTP at `/mcp` (remote connectors).
* Not supported: product reviews, the Consumer, Locations, Resources, Business Signup and Data Solutions APIs, tags,
  Find Reviewer, deleting replies, deleting invitation data, the paginated `all-reviews` export and webhooks.

There is no official Trustpilot MCP server: Trustpilot's developer site lists none, and the servers found on
24 December 2026 (web search and the [official MCP registry](https://registry.modelcontextprotocol.io/v0/servers?search=trustpilot))
are third-party scrapers and data resellers (Apify, Bright Data, HasData and others) or Zapier actions, none published by
Trustpilot and none using your own application. This package uses only the official API with your own key.

See [AGENTS.md](AGENTS.md) for what an agent should know about Trustpilot's data before using these tools.

Everything was built from the official [Trustpilot developer documentation](https://developers.trustpilot.com), read
on 24 December 2026 and checked again endpoint by endpoint the same day. It was not run against a live account; see
[Unverified](#unverified).

## Tools

### Read tools (always available)

| Tool | What comes back | Call |
| --- | --- | --- |
| `trustpilot_get_status` | Whether the key works, whether the secret gets a token, which defaults are set | `GET /v1/business-units/{id}` or `/find`, token request |
| `trustpilot_find_business_unit` | Business unit for a domain: id, TrustScore, stars, review counts per star | `GET /v1/business-units/find?name=` |
| `trustpilot_search_business_units` | Business units matching a name, with ids and domains | `GET /v1/business-units/search` |
| `trustpilot_get_business_unit` | One business unit: TrustScore, stars, review counts, website, country | `GET /v1/business-units/{id}` |
| `trustpilot_get_business_unit_profile` | Company name, contact details, address, claimed and subscriber flags | `GET /v1/business-units/{id}/profileinfo` |
| `trustpilot_get_review_links` | Profile URL and review-writing URL in a locale | `GET /v1/business-units/{id}/web-links` |
| `trustpilot_list_reviews` | Public reviews by stars, language, reply state | `GET /v1/business-units/{id}/reviews` |
| `trustpilot_get_review` | One public review in full | `GET /v1/reviews/{reviewId}` |
| `trustpilot_list_private_reviews` | Reviews with status, reference id, customer e-mail, tags (needs the secret) | `GET /v1/private/business-units/{id}/reviews` |
| `trustpilot_get_private_review` | One review with private fields (needs the secret) | `GET /v1/private/reviews/{reviewId}` |
| `trustpilot_list_invitation_templates` | Invitation templates (needs the secret) | `GET invitations-api…/v1/private/business-units/{id}/templates` |

### Write tools (only with `TRUSTPILOT_ALLOW_WRITE=1`)

| Tool | What it does | Call |
| --- | --- | --- |
| `trustpilot_reply_to_review` | Writes: publishes the company's public reply under a review | `POST /v1/private/reviews/{reviewId}/reply` |
| `trustpilot_create_invitation_link` | Writes: creates a review invitation link for one customer | `POST invitations-api…/v1/private/business-units/{id}/invitation-links` |
| `trustpilot_send_email_invitation` | Writes: has Trustpilot e-mail one customer a service review invitation | `POST invitations-api…/v1/private/business-units/{id}/email-invitations` |

## Get API access

1. **The plan.** The API is not on every plan. Trustpilot's
   [API module overview](https://developers.trustpilot.com/api-module-overview) says the Enterprise plan includes API
   Module Tier 1, and that other Trustpilot for Business users can sign up to the API module add-on (Tier 1: 200,000
   calls a year, Tier 2: 1,000,000, Tier 3: unlimited). The Trustpilot help article
   [How to use Trustpilot APIs](https://help.trustpilot.com/s/article/How-to-use-Trustpilot-APIs?language=en_US) says
   Premium plans get it with the API Module add-on (**unverified**: the page did not render for us; see below).
2. **The application.** In Trustpilot Business, go to Integrations > Developers > APIs, create a new application and
   expand it under "Your applications" to see its API key and secret (same help article, **unverified**). The
   [authentication page](https://developers.trustpilot.com/authentication) confirms you create an application to get an
   API key (client id) and secret.
3. Put the key in `TRUSTPILOT_API_KEY`. That is enough for the public tools.
4. For private reviews, templates and writes, put the secret in `TRUSTPILOT_API_SECRET`. The server then uses the
   [client credentials grant](https://developers.trustpilot.com/grant-type-client-credentials/): no browser login, no
   refresh token.
5. Optional: `TRUSTPILOT_BUSINESS_UNIT_ID` (ask `trustpilot_find_business_unit` for your domain), and for e-mail
   invitations and replies `TRUSTPILOT_BUSINESS_USER_ID`, the User ID on an Admin's or Manager's Trustpilot Business
   profile page ([invitation API](https://developers.trustpilot.com/invitation-api)).

## Environment

All variables are listed in [.env.example](.env.example).

| Variable | Needed | Meaning |
| --- | --- | --- |
| `TRUSTPILOT_API_KEY` | yes | The application's API key |
| `TRUSTPILOT_API_SECRET` | for private tools and writes | The same application's API secret |
| `TRUSTPILOT_BUSINESS_UNIT_ID` | no | Default business unit, so tools can leave `business_unit_id` out |
| `TRUSTPILOT_BUSINESS_USER_ID` | for e-mail invitations, replies | User ID of an Admin or Manager |
| `TRUSTPILOT_ALLOW_WRITE` | no | `1` adds the write tools. Default off. |
| `MCP_ACCESS_KEY` | HTTP only | Shared secret, min 16 characters (`openssl rand -hex 32`) |
| `PORT` | HTTP only | Default 3000 |

The API hosts are fixed (`https://api.trustpilot.com`, `https://invitations-api.trustpilot.com`); there is no URL variable.

## Run it locally

```bash
cd packages/trustpilot
npm install
npm run build
npm test          # offline, documented sample responses, no network
```

### Claude Desktop

In `claude_desktop_config.json` (Settings > Developer > Edit Config):

```json
{
  "mcpServers": {
    "trustpilot": {
      "command": "node",
      "args": ["/ABSOLUTE/PATH/belgian-mcp/packages/trustpilot/dist/stdio.js"],
      "env": { "TRUSTPILOT_API_KEY": "your-api-key", "TRUSTPILOT_API_SECRET": "your-api-secret" }
    }
  }
}
```

### Claude Code

```bash
claude mcp add trustpilot \
  -e TRUSTPILOT_API_KEY=your-api-key \
  -e TRUSTPILOT_API_SECRET=your-api-secret \
  -- node /ABSOLUTE/PATH/belgian-mcp/packages/trustpilot/dist/stdio.js
```

## Run it remote

HTTP mode serves streamable HTTP (stateless, JSON responses) at `POST /mcp` with
`Authorization: Bearer <MCP_ACCESS_KEY>`, or `POST /mcp/<MCP_ACCESS_KEY>` for clients that only accept a URL. It
refuses to start without `MCP_ACCESS_KEY`. `GET /health` reports what is configured without revealing any secret.

```bash
npm install && npm run build
TRUSTPILOT_API_KEY=... TRUSTPILOT_API_SECRET=... MCP_ACCESS_KEY=$(openssl rand -hex 32) PORT=3000 npm start
```

Put it behind HTTPS, then add `https://your-host/mcp/<MCP_ACCESS_KEY>` as a custom connector in Claude.

## Hosted on mcp.vandam.ai

URL: `https://mcp.vandam.ai/trustpilot/mcp`. Send your own credentials as headers on every request:
`X-Trustpilot-Api-Key` (required), and optionally `X-Trustpilot-Api-Secret`, `X-Trustpilot-Business-Unit-Id` and
`X-Trustpilot-Business-User-Id`. Nothing is stored. Hosted routes are read-only: write tools are never offered there.
Because nothing is stored, each hosted request that uses a private tool asks Trustpilot for a fresh client credentials
token; locally the token is kept in memory until it expires.

## Errors

When Trustpilot answers with an error, the tool returns it as is: the HTTP status and the body Trustpilot sent (the
docs list [status codes](https://developers.trustpilot.com/common-error-messages) but no body shape), with a hint for
401, 403, 404 and 429. There is no cached, empty or partial answer in place of an error.

## Security notes

* The API key is sent only in the `apikey` header, the secret only in the Basic header of the token request, and the
  token only in the `Authorization` header: never in a URL, a tool result or `/health`. Tests check this.
* Private review tools return customers' e-mail addresses and order references. Anyone with the MCP URL can read them.
  Keep `MCP_ACCESS_KEY` secret and rotate it if it leaks; leave `TRUSTPILOT_API_SECRET` out if public data is enough.
* Turn on `TRUSTPILOT_ALLOW_WRITE` only where a person confirms each write: replies are public, invitations reach real
  customers.

## Unverified

* No request in this package was run against a live account. Requests and response fields follow the documentation's
  samples and field lists.
* The plan and setup steps from the help article (Premium + API Module add-on; Integrations > Developers > APIs; key and
  secret under "Your applications") come from search-result text of that article; the article itself only renders with
  JavaScript and did not load for us. The Enterprise plan and the add-on are confirmed on the developer site.
* That a client credentials token works for the private review endpoints and the reply endpoint. The grant page puts no
  restriction on it and says user-bound endpoints take the user id in a header or the body, but it does not list the
  endpoints.
* How `stars`, `language` and `orderBy`, documented as arrays, take more than one value. This server sends one value each.
* The default and maximum of `perPage` / `perpage`: not documented. This server sends 20 and caps at 100.
* The response bodies of reply and e-mail invitation: not documented; the tools return whatever comes back.
* The unit of `expires_in` is not stated; the sample (359999) matches the documented 100-hour lifetime in seconds.
* Whether requesting a new client credentials token on every hosted request is throttled. The docs only warn that
  refreshing too often gives 429.
