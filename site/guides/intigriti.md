# Intigriti

## What it is

Bug bounty and vulnerability disclosure platform from Antwerp (Klokstraat 16, 2600 Antwerpen, on its
[contact page](https://www.intigriti.com/contact)). A company runs one or more programs, security
researchers send in vulnerability reports (submissions), the company triages them and pays bounties. The company API
covers programs and submissions on the Core Platform and reward requests and payouts in the Reward System
([API introduction](https://intigriti.readme.io/reference/introduction)).

## Why this is a guide and not a server

Intigriti runs its own MCP server on top of the same company API, with the same integration and the same scopes
([MCP introduction](https://intigriti.readme.io/reference/mcp-introduction)). This library wraps software that has no
MCP server, so it does not duplicate it. Use the official server. Its docs say the Reward System scopes are not available over MCP (see
[MCP server](#mcp-server)), and they do not publish a list of its tools; for the Reward System, or for an endpoint the
server does not expose, call the REST API directly as described below.

## Official docs

- API documentation (v2.1): [intigriti.readme.io/reference/introduction](https://intigriti.readme.io/reference/introduction)
- Index of every doc page in Markdown: [intigriti.readme.io/llms.txt](https://intigriti.readme.io/llms.txt)
- Swagger UI with the OpenAPI specs for v2.0 and v2.1:
  [api.intigriti.com/external/company/swagger/index.html](https://api.intigriti.com/external/company/swagger/index.html)
  (spec files: [v2.0](https://api.intigriti.com/external/company/swagger/v2.0/swagger.json),
  [v2.1](https://api.intigriti.com/external/company/swagger/v2.1/swagger.json))
- Knowledge base article on the API: [kb.intigriti.com/en/articles/6117846-intigriti-api](https://kb.intigriti.com/en/articles/6117846-intigriti-api)
- MCP: [intigriti.readme.io/reference/mcp-introduction](https://intigriti.readme.io/reference/mcp-introduction)
- Service status: [status.intigriti.com](https://status.intigriti.com/)

## Auth

OAuth 2.0 authorization code flow against Intigriti's OpenID Connect login. There is no static API key
([authorization code](https://intigriti.readme.io/reference/authorization-code)).

1. A **company admin** goes to Admin > Integrations > Intigriti API / MCP > Open overview > Add connection, picks the
   scopes, the token lifetime and up to 10 redirect URLs, and clicks Activate (the older API configuration page names
   the menu "Intigriti external API > Open connection"). The Client secret is shown only once; the Client ID can be
   looked up later on the integration detail page (MCP troubleshooting) ([API configuration](https://intigriti.readme.io/reference/api-configuration),
   [MCP configuration](https://intigriti.readme.io/reference/mcp-configuration),
   [redirect URL](https://intigriti.readme.io/reference/redirect-url),
   [client credentials](https://intigriti.readme.io/reference/client-credentials)). A company can have at most 10 active
   connections (API configuration page). The knowledge base lists the API for the Starter, Core, Premium and Enterprise
   subscriptions ([KB article](https://kb.intigriti.com/en/articles/6117846-intigriti-api)).
2. A user signs in at `https://login.intigriti.com/connect/authorize` and the code is exchanged at
   `https://login.intigriti.com/connect/token` with `grant_type=authorization_code`, `client_id`, `client_secret`,
   `code`, `redirect_uri` and `scope`. Later exchanges use `grant_type=refresh_token`
   ([token endpoint](https://intigriti.readme.io/reference/token-endpoint),
   [MCP authentication](https://intigriti.readme.io/reference/mcp-authentication)). The Postman guide sends the client
   credentials in the request body ([Postman](https://intigriti.readme.io/reference/postman)).
3. The API gets the same rights as the user who signed in has on the platform. Intigriti recommends a dedicated
   integration user ([authorization code](https://intigriti.readme.io/reference/authorization-code)).

Scopes ([token scopes](https://intigriti.readme.io/reference/api-token-scopes)): `company_external_api` (required),
`offline_access` (refresh token), `core_platform:read` (all GET core endpoints), `core_platform:write` (PUT, POST,
DELETE core endpoints), `reward_system:read`, `reward_system:write`. The OpenAPI spec also lists
`attack_surface:read` and `attack_surface:write`
([v2.1 spec](https://api.intigriti.com/external/company/swagger/v2.1/swagger.json)).

Token lifetimes: access token 60 minutes, or non-expiring if the admin chose that when creating the connection;
refresh token 30 days in production, and the old refresh token stops working one hour after a new one is requested
([token expiration](https://intigriti.readme.io/reference/token-expiration),
[access tokens](https://intigriti.readme.io/reference/access-tokens),
[refresh tokens](https://intigriti.readme.io/reference/refresh-tokens)). A password, 2FA or email change on the user
invalidates the access token at once (access tokens page).

The access token is sent as `Authorization: Bearer <token>`: the token endpoint returns `token_type` "Bearer"
([token endpoint](https://intigriti.readme.io/reference/token-endpoint)); the exact header line is not spelled out on
the pages read (**unverified**). The Postman guide uses OAuth 2.0 with the token added to the request headers
([Postman](https://intigriti.readme.io/reference/postman)), and the OpenAPI specs declare an OAuth 2.0 authorization code
security scheme on every operation.

## MCP server

**Official**: `https://api.intigriti.com/external/company/mcp` (OAuth authorization code with PKCE; the test environment
uses `https://api.uat.intigriti.com/external/company/mcp`)
([MCP configuration](https://intigriti.readme.io/reference/mcp-configuration)). The Claude Code example on the client setup
page adds it as an `"type": "http"` server
([MCP client setup](https://intigriti.readme.io/reference/mcp-client-setup)); the docs do not name the transport further.

- The admin creates a connection with **Enable PKCE** on and registers the exact redirect URL of the client. For
  Claude on the web and desktop that is `https://claude.ai/api/mcp/auth_callback`; for Claude Code it is
  `http://localhost:<port>/callback` with the port you set as `callbackPort`
  ([MCP configuration](https://intigriti.readme.io/reference/mcp-configuration),
  [MCP client setup](https://intigriti.readme.io/reference/mcp-client-setup)).
- The client must be given the Client ID and Client secret of that connection. Dynamic client registration is not
  supported; in Claude choose "Use your own OAuth client"
  ([MCP client setup](https://intigriti.readme.io/reference/mcp-client-setup),
  [MCP troubleshooting](https://intigriti.readme.io/reference/mcp-troubleshooting)).
- It can read programs, submissions, users, groups and company assets, and with `core_platform:write` it can **write**:
  update submissions, post comments, manage program data. **Reward System scopes are not available over MCP**
  ([MCP configuration](https://intigriti.readme.io/reference/mcp-configuration)).
- Read-only use: create the connection with `core_platform:read` only. Write tools then return a permissions error
  ([MCP troubleshooting](https://intigriti.readme.io/reference/mcp-troubleshooting)). An external comment on a
  submission is sent to the researcher, so confirm with the user before any write.
- Each user signs in with their own Intigriti account and sees only what that account may see, within one company
  ([MCP troubleshooting](https://intigriti.readme.io/reference/mcp-troubleshooting)).

No community MCP server was looked for; with an official one it is not needed.

## Calling the REST API directly

Base URL `https://api.intigriti.com/external/company/{version}/{resource}`; the version is required in the path
([versioning](https://intigriti.readme.io/reference/versioning)). v2.0 is the stable version, v2.1 is marked beta and
may change ([introduction](https://intigriti.readme.io/reference/introduction),
[changes to v2.0](https://intigriti.readme.io/reference/changes-to-v2-endpoints)). The v2.0 paths are written `/v2/...`,
not `/v2.0/...` ([v2.0 spec](https://api.intigriti.com/external/company/swagger/v2.0/swagger.json)). Read endpoints in the
[v2.1 spec](https://api.intigriti.com/external/company/swagger/v2.1/swagger.json) include:

| Question | Endpoint |
|---|---|
| Which programs do we run | `GET /v2.1/programs`, `GET /v2.1/programs/{programId}` |
| Reports, optionally changed since a time | `GET /v2.1/submissions?UpdatedSince=<unix>`, `GET /v2.1/programs/{programId}/submissions` |
| One report in full | `GET /v2.1/submissions/{submissionCode}` |
| History of a report | `GET /v2.1/submissions/{submissionCode}/events?CreatedSince=<unix>` |
| Bounties and bonuses | `GET /v2.1/payouts`, `GET /v2.1/programs/{programId}/payouts`, `GET /v2.1/submissions/{submissionCode}/payouts` |
| Retests | `GET /v2.1/submissions/{submissionCode}/retests` |
| Groups of related reports | `GET /v2.1/groups`, `GET /v2.1/groups/{groupId}/submissions` |
| Assets in scope | `GET /v2.1/company-assets` |
| Researchers on a program | `GET /v2.1/programs/{programId}/researchers` |
| Program announcements | `GET /v2.1/programs/updates`, `GET /v2.1/programs/{programId}/updates` |
| Reward System budget and requests | `GET /v2.1/reward-system/budget`, `GET /v2.1/reward-system/reward-requests` |
| Discovered domains | `GET /v2.1/attack-surface/domain-nodes` |

Write endpoints exist for submission state, severity, assignee, comments (internal and external), tags, bonuses,
custom bounties, program updates and reward requests (same spec). Bonuses, custom bounties and reward requests move
money to researchers.

## Data model in plain words

Field names from the [v2.1 spec](https://api.intigriti.com/external/company/swagger/v2.1/swagger.json).

- **Program**: one bug bounty or disclosure program of the company. The list item has `id` (GUID), `handle`, `name`,
  `status`, `confidentialityLevel` and `type`. The detail calls the id `programId`, has `state` instead of `status`,
  and adds scope, rules of engagement and the `bountyTable`.
- **Submission**: one vulnerability report, identified by a `code`. Has `title`, `severity`, `state` (a `status` and,
  when closed, a `closeReason`), `totalPayout`, `assignee`, `tags`, `submitter` (the researcher), `awaitingFeedback`,
  `internalReference` (your own ticket number and link, as `reference` and `url`) and `groupId`. The detail adds the
  `report` (with `personalData`, `impact`, `pocDescription` and more), `reward` instead of `totalPayout`, `customFields`,
  `attachmentCount` and `aiSummary`.
- **Submission event**: one line in a report's history, with `type`, `createdAt`, `visibility` and `user`.
- **Payout**: money for a researcher: `amount` (value and currency), `type`, `status`, `createdAt`, `paidAt`, and
  `originators` telling which program, submission, pentest, retest or reward request it came from.
- **Group**: a named set of related submissions, with `id`, `name` and `description`; a submission points to it with
  `groupId`.
- **Company asset**: a target of the company, with `id`, `name`, `status` and `type`.
- **Reward bucket** (Reward System): `budgetTotal`, `budgetSpent`, `budgetInValidation`, `budgetLeft`.
- Status, type and close reason fields are objects with an `id` and a `value`; read the `value`. Severity also has a
  `vector` and a `score`. Money fields have `value` and `currency`.

## Belgian specifics

- Intigriti reports are security findings and often contain personal data or exploit detail. Each submission
  report has a `personalData` field, set with `PUT /v2.1/submissions/{submissionCode}/personal-data` ([v2.1 spec](https://api.intigriti.com/external/company/swagger/v2.1/swagger.json)).
  Keep report text out of shared logs and chats.
- Payouts go to researchers through Intigriti; what your company books is Intigriti's invoice, not each bounty
  (**unverified**, check your contract).
- Nothing in the API is specific to Belgian VAT, KBO numbers or Peppol.

## Rate limits

Per 5 minutes, for all clients: 600 GET requests and 200 POST, PUT or DELETE requests. Every MCP request is a POST and
counts in the 200 bucket. Over the limit returns 429; access returns once the count drops
([rate limits](https://intigriti.readme.io/reference/rate-limits)). The errors page says 403 can also mean the rate
limit was exceeded ([errors](https://intigriti.readme.io/reference/errors)).

## Gotchas

- All timestamps are Unix timestamps (integers), including the `UpdatedSince` and `CreatedSince` filters
  ([v2.1 spec](https://api.intigriti.com/external/company/swagger/v2.1/swagger.json)). Whether they are seconds or
  milliseconds is not stated in the spec (**unverified**).
- The core platform list endpoints in the spec (programs, submissions, payouts, groups, assets, events) return plain
  arrays without paging parameters. A paged wrapper with `count`, `maxCount` and `records` comes back from
  `POST /v2.1/submissions/search` (beta), and from `GET /v2.1/reward-system/reward-requests` and
  `GET /v2.1/attack-surface/domain-nodes`, which take `Limit` and `Offset` (same spec). Filter with `UpdatedSince` or per
  program to keep answers small.
- The client secret is shown once. If it is lost, delete the connection and create a new one; that invalidates every
  token of the old one ([client credentials](https://intigriti.readme.io/reference/client-credentials),
  [MCP troubleshooting](https://intigriti.readme.io/reference/mcp-troubleshooting)).
- The PKCE setting of a connection is locked after its first successful login
  ([MCP configuration](https://intigriti.readme.io/reference/mcp-configuration)).
- Without `offline_access` there is no refresh token and the user must sign in again once the 60-minute access token
  expires ([token endpoint](https://intigriti.readme.io/reference/token-endpoint),
  [MCP authentication](https://intigriti.readme.io/reference/mcp-authentication)).
- A Reward System user is added by your Customer Success Manager, not in the admin screen; the test (UAT) environment
  is also arranged through them ([authorization code](https://intigriti.readme.io/reference/authorization-code),
  [introduction](https://intigriti.readme.io/reference/introduction)).
- 403 after a successful login means the user has no access to the API or is not a member of the company that owns
  the connection ([MCP troubleshooting](https://intigriti.readme.io/reference/mcp-troubleshooting)).

## Good first questions

- "Which programs do we run and what is their status?"
- "Which submissions are still open, by severity?"
- "What changed on our submissions since Monday?"
- "Which reports are waiting for our feedback, and who is assigned?"
- "How much did we pay out in bounties this quarter, per program?"
- "Summarise the history of submission <code>."
