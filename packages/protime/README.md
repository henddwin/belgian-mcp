# @belgian-mcp/protime

MCP server for the [Protime API](https://documentation.myprotime.eu/protimeapi/). Protime is time registration,
absence and planning software from Mechelen, part of the SD Worx group, used by employers to record clockings and
leave and to hand worked hours to payroll. The server lets an AI agent answer questions like "who clocked in late
this week", "what is each person's flextime balance" or "which overtime still waits for approval", straight from
myProtime.

* **Read-only.** The server has no write tools, and `src/client.ts` refuses every API request that is not a GET before
  it leaves the process unless `PROTIME_ALLOW_WRITE=1`. Even with that set, no tool sends anything but GET. The only
  POST is the OAuth token request to Protime's authentication server, which changes no data.
* Two transports: stdio (Claude Desktop, Claude Code, Cursor) and streamable HTTP at `/mcp` (remote connectors).
* Personal data is trimmed: person answers leave out national register and social security number, passport, bank
  account, PIN code, badge number, birth date and place, sex, marital status, home address and hourly rate, and
  clockings leave out GPS coordinates.
* Not supported: creating or changing clockings, people, contracts, assignments or definitions; webhooks; delta
  synchronisation; access clockings, breaks, counters, activities, employers, jobs, sectors and the person history
  collections; external references in requests. The API offers them; this server leaves them out.

See [AGENTS.md](AGENTS.md) for what an agent should know about Protime data before using these tools.

Everything was built from the official [Protime API documentation](https://documentation.myprotime.eu/protimeapi/) and
its [OpenAPI document](https://documentation.myprotime.eu/protimeapi/swagger/swagger.json) ("Public Protime API v1"),
read on 24 December 2026 and checked again endpoint by endpoint the same day. It was not run against a live tenant;
see [Unverified](#unverified).

A third-party hosted MCP server for Protime exists (UsefulAPI, `protime.usefulapi.io`, listed in the
[official MCP registry](https://registry.modelcontextprotocol.io/v0/servers?search=protime)) without public code. This
one is open source, runs on your own machine or hosted read-only, and sends your credentials only to Protime's own
domains. Protime itself does not publish an MCP server that we could find.

## Tools

### Read tools (always available)

| Tool | What comes back | Protime call |
| --- | --- | --- |
| `protime_get_status` | Tenant, environment, granted scopes, token lifetime | `POST /tenants/{tenant}/connect/token` |
| `protime_list_people` | People with id, name, e-mail, employee number, in-service dates | `GET /people` |
| `protime_get_person` | One person by id | `GET /people/{id}` |
| `protime_list_departments` | All departments | `GET /departments` |
| `protime_list_clockings` | Clockings between two dates (max one year) | `GET /clockings` |
| `protime_list_absences` | Absence instances between two dates (max one year) | `GET /absences` |
| `protime_list_absence_definitions` | All absence codes | `GET /absence-definitions` |
| `protime_list_calculated_totals` | Daily totals and flextime balance (max one year) | `GET /calculated-totals` |
| `protime_list_assignments` | Planned assignments between two dates | `GET /assignments` |
| `protime_list_validation_requests` | Hours-to-validate requests (max one year) | `GET /hours-to-validate-requests` |
| `protime_list_contracts` | Contracts and addenda | `GET /contracts` |
| `protime_list_shift_definitions` | All shift definitions | `GET /shift-definitions` |

API paths are relative to `https://<tenant>.myprotime.eu/connector/protimeapi/api/v1`. Every list returns one page and
a `next_link`; pass it back to the same tool to read the next page.

### Write tools

None. `PROTIME_ALLOW_WRITE` exists only for the client lock.

## Get API access

There is no self-service sign-up page. From the documentation:

1. The [Protime API product page](https://www.protime.eu/en/solutions/data-integrations/protime-api) describes the API
   as a "subscription-based integration tool". Ask your Protime contact to add it to your subscription if it is not
   there yet (price and conditions: **unverified**).
2. Credentials are per tenant: "Each tenant has its own client_id and client_secret, issued by Protime during the
   onboarding process" ([Multi-tenancy](https://documentation.myprotime.eu/protimeapi/concepts/multi-tenancy/)). The
   default credentials each tenant receives are full-access
   ([Authentication](https://documentation.myprotime.eu/protimeapi/reference/authentication/)).
3. Put the tenant name (the `acme` in `https://acme.myprotime.eu`), the client id and the client secret in
   `PROTIME_TENANT`, `PROTIME_CLIENT_ID` and `PROTIME_CLIENT_SECRET`.
4. Scopes: full-access credentials must request a scope, so the server asks for `connector-protimeapi-all.read` (read
   access to every collection) by default. Credentials with a limited scope set cannot request that general scope; set
   `PROTIME_SCOPE` to the read scopes you were granted, for example
   `connector-protimeapi-clockings.read connector-protimeapi-people.read`. Better still, ask Protime for separate
   read-only credentials for this server.
5. A sandbox exists on `myprotimesandbox.eu`; set `PROTIME_ENVIRONMENT=sandbox` to use it.

## Environment

All variables are listed in [.env.example](.env.example).

| Variable | Needed | Meaning |
| --- | --- | --- |
| `PROTIME_TENANT` | yes | Tenant name, e.g. `acme` for `https://acme.myprotime.eu`. Letters, digits and hyphens only. |
| `PROTIME_CLIENT_ID` | yes | OAuth client id issued by Protime |
| `PROTIME_CLIENT_SECRET` | yes | OAuth client secret issued by Protime |
| `PROTIME_SCOPE` | no | Space-separated scopes. Default `connector-protimeapi-all.read`. |
| `PROTIME_ENVIRONMENT` | no | `production` (default, `myprotime.eu`) or `sandbox` (`myprotimesandbox.eu`) |
| `PROTIME_ALLOW_WRITE` | no | Only lifts the client lock; there are no write tools. Default off. |
| `MCP_ACCESS_KEY` | HTTP only | Shared secret, min 16 characters (`openssl rand -hex 32`) |
| `PORT` | HTTP only | Default 3000 |

No variable takes a URL. The server only ever calls `https://<tenant>.myprotime.eu`,
`https://authentication.myprotime.eu` or the same two on `myprotimesandbox.eu`.

## Run it locally

```bash
cd packages/protime
npm install
npm run build
npm test          # offline, documented sample responses, no network
```

### Claude Desktop

In `claude_desktop_config.json` (Settings > Developer > Edit Config):

```json
{
  "mcpServers": {
    "protime": {
      "command": "node",
      "args": ["/ABSOLUTE/PATH/belgian-mcp/packages/protime/dist/stdio.js"],
      "env": {
        "PROTIME_TENANT": "your-tenant",
        "PROTIME_CLIENT_ID": "your-client-id",
        "PROTIME_CLIENT_SECRET": "your-client-secret"
      }
    }
  }
}
```

### Claude Code

```bash
claude mcp add protime \
  -e PROTIME_TENANT=your-tenant \
  -e PROTIME_CLIENT_ID=your-client-id \
  -e PROTIME_CLIENT_SECRET=your-client-secret \
  -- node /ABSOLUTE/PATH/belgian-mcp/packages/protime/dist/stdio.js
```

## Run it remote

HTTP mode serves streamable HTTP (stateless, JSON responses) at `POST /mcp` with
`Authorization: Bearer <MCP_ACCESS_KEY>`, or `POST /mcp/<MCP_ACCESS_KEY>` for clients that only accept a URL. It
refuses to start without `MCP_ACCESS_KEY`. `GET /health` reports what is configured without revealing any secret.

```bash
npm install && npm run build
PROTIME_TENANT=... PROTIME_CLIENT_ID=... PROTIME_CLIENT_SECRET=... MCP_ACCESS_KEY=$(openssl rand -hex 32) PORT=3000 npm start
```

Put it behind HTTPS, then add `https://your-host/mcp/<MCP_ACCESS_KEY>` as a custom connector in Claude.

## Hosted on mcp.vandam.ai

URL: `https://mcp.vandam.ai/protime/mcp`. Send your own credentials as headers on every request: `X-Protime-Tenant`,
`X-Protime-Client-Id` and `X-Protime-Client-Secret` (required), `X-Protime-Scope` and `X-Protime-Environment`
(optional). Nothing is stored: each request gets a new token that is dropped when the request ends. Hosted routes are
read-only.

## Errors

When Protime answers with an error, the tool returns it as is: the HTTP status, Protime's `code`, `message` and any
`reasons` or `validationErrors`, and a hint for 401 and 403 (with the granted scopes; the collection pages say a 401 can also mean a missing scope), 409 and 429. A token refusal such
as `invalid_scope` is explained. A 401 from the API triggers one new token and one retry, then the error. A list answer
without a `value` list is reported as an error. There is no cached, empty or partial answer in place of an error.

## Security notes

* The client secret goes only into the form body of the token request, and the access token only into the
  `Authorization` header. Neither appears in a URL, a tool result or `/health`. Tests check this.
* The token is kept in memory only, never on disk.
* Anyone with the MCP URL can read the tenant. Keep `MCP_ACCESS_KEY` secret and rotate it if it leaks. Prefer
  credentials limited to the read scopes this server needs over the full-access default credentials.

## Unverified

* No request in this package was run against a live tenant. Requests and response fields follow the samples and
  schemas in the documentation and the OpenAPI document.
* How a customer adds the API to the subscription, and what it costs, is not documented publicly.
* The pagination parameter appears as `continuationToken` in the samples and as `$continuationToken` on the Responses
  page. The server never builds it: it follows the `nextLink` Protime returns, as the Fetch resources guide says.
* Some `nextLink` samples contain raw spaces and quotes; the server percent-encodes them (`%20`, `%27`) before sending,
  as the Filtering reference asks. Whether Protime returns encoded or raw links in practice is unverified.
* Assignments have no documented maximum date range; the server does not limit it. The other dated lists are limited
  to one year, as documented.
* The one-year check counts 366 days, so a leap year range is accepted; whether Protime counts the same way is
  unverified.
* `GET /people/{personReference}` also accepts an external reference (the value in the path plus an
  `externalReferences=(people,@employee-number)` query, as in the reference samples). The server only sends numeric
  ids and never asks for external references, so `externalReferences` does not appear in person answers.
* Application rate limiting is "not currently active"; infrastructure throttling may still answer 429. Throttling of
  "excessively broad requests" is mentioned without numbers.
