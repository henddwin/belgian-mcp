# Officient (Exact Officient)

> This repo now has a server for Officient: [packages/officient](../packages/officient) (read-only by default). Read
> its [AGENTS.md](../packages/officient/AGENTS.md) for the data model in detail. This guide stays as the short
> reference.

## What it is

Belgian HR platform for personnel administration: contracts, wages, time off and absences, assessments, assets and
company cars. Exact announced that it acquired Officient in September 2020
([Dutch IT Channel, 24 Sep 2020](https://dutchitchannel.nl/658054/exact-neemt-leverancier-hr-cloudsoftware-officient-over.html),
[Consultancy.eu](https://www.consultancy.eu/news/5096/exact-acquires-belgian-hr-cloud-software-provider-officient)).
That Officient is based in Ghent and that it is the basis of Exact Online HR: **unverified**.
The docs now call it the "Exact Officient API" ([apidocs](https://apidocs.officient.io/docs/getting-started.md)).

## Official docs

- [apidocs.officient.io](https://apidocs.officient.io/) (read and write access to objects); every reference page
  publishes an OpenAPI 3.1 definition, and an index for agents is at [llms.txt](https://apidocs.officient.io/llms.txt).
- Auth: [getting-started](https://apidocs.officient.io/docs/getting-started.md)
- Scopes: [scopes](https://apidocs.officient.io/docs/scopes.md)
- Rate limiting: [rate-limiting](https://apidocs.officient.io/docs/rate-limiting.md)
- Webhooks: [webhooks](https://apidocs.officient.io/docs/webhooks.md)

## Auth

Two ways, both with `Authorization: Bearer <token>` on every request
([getting-started](https://apidocs.officient.io/docs/getting-started.md)):

- Your own account: create a client app on the developer page (`https://app.officient.io/developer`) and generate a
  temporary access token there. Its lifetime is not documented (**unverified**).
- OAuth 2.0 authorization code: enter the callback URL on the client app, send the user to
  `https://app.officient.io/authorize?client_id={client_id}&state=xyz`, then exchange the code with
  `POST https://api.officient.io/1.0/token` (JSON body: `grant_type` `authorization_code` or `refresh_token`,
  `client_id`, `client_secret`, `code` or `refresh_token`). The sample response has `expires_in: 3600` and a
  `refresh_token` ([get access token](https://apidocs.officient.io/reference/get-access-token.md)). Refresh tokens are
  "long-lived and can be reused". Connecting other companies' accounts needs a verified app (contact Officient).

The authentication page names the refresh path `/api/token` in one sentence, while the reference documents
`/1.0/token` for both grants; the server in this repo uses `/1.0/token`. API base: server `https://api.officient.io`
with paths under `/1.0/` ([OpenAPI on each reference page](https://apidocs.officient.io/reference/list-people.md)).

Scopes are per object and action, such as `basics:read`, `personal.info:read`, `calendar:read`, `calendar:write`,
`wages:read`, `contracts:read`, `expenses:read`, `legal:read` (listed per endpoint in the reference).

## MCP servers

- This repo: [packages/officient](../packages/officient), 21 read tools, 5 write tools behind `OFFICIENT_ALLOW_WRITE=1`.
- Official: none found (December 2026). The reference documents optional headers for MCP callers,
  `X-Officient-Client-Type: mcp` and `X-Officient-Tool-Name` ([your account](https://apidocs.officient.io/reference/your-account.md)).
- Community: [bitterpanda63/officient-mcp-server](https://github.com/bitterpanda63/officient-mcp-server) (MIT, self-hosted Node.js).
- Hosted connectors: [StackOne](https://www.stackone.com/connectors/officient/mcp/),
  [Apideck MCP](https://www.apideck.com/mcp-server/officient-io).
- Unified APIs that wrap it: [Apideck](https://developers.apideck.com/apis/hris/officient-io),
  [Merge](https://www.merge.dev/officient/), [Truto](https://truto.one/integrations/detail/officient/).

## Data model in plain words

- **Account**: one company; `GET /1.0/account` returns `company_id`, `company_name`, `subdomain`
  ([your account](https://apidocs.officient.io/reference/your-account.md)).
- **Person**: an employee, the centre of everything; integer ids valid only in the account
  ([list people](https://apidocs.officient.io/reference/list-people.md),
  [person detail](https://apidocs.officient.io/reference/person-detail.md)).
- Around the person, each in its own endpoint: the calendar per year, month or day with events and company days off
  ([yearly calendar](https://apidocs.officient.io/reference/yearly-calendar.md)), event types and yearly limits
  ([event type limits](https://apidocs.officient.io/reference/event-type-limits.md)), wages
  ([current wage](https://apidocs.officient.io/reference/wage-details.md)), contracts
  ([list contracts](https://apidocs.officient.io/reference/list-contracts.md)), assets
  ([list assets](https://apidocs.officient.io/reference/asset-list.md)), fleet
  ([list vehicles](https://apidocs.officient.io/reference/list-vehicles.md)), documents
  ([list documents](https://apidocs.officient.io/reference/list-documents.md)) and expenses
  ([expenses by month](https://apidocs.officient.io/reference/list-expenses-by-month.md)). There is no single call
  that returns the whole employee.
- **Webhooks** POST `{account, event_type, related_object_id}` to your URL and are retried on a non-200
  ([webhooks](https://apidocs.officient.io/docs/webhooks.md)).

## Belgian specifics

- Officient holds HR data; payroll itself is run by a social secretariat ([belgium.md](belgium.md)). Wage records in
  Officient carry an estimated monthly employer cost, not a payslip
  ([current wage](https://apidocs.officient.io/reference/wage-details.md)).
- Dimona declarations per person (types IN, OUT, EDIT, CANCEL), "relevant for Belgian payroll only"
  ([list dimonas](https://apidocs.officient.io/reference/list-dimonas-by-person.md)).
- Company cars: fuel, CO2 in g/km, catalogue value, date of first registration and contract type (`buy`, `hire`,
  `op_lease`, `fin_lease`) ([vehicle detail](https://apidocs.officient.io/reference/vehicle-detail.md),
  [edit vehicle](https://apidocs.officient.io/reference/edit-vehicle.md)).
- Meal vouchers and similar benefits: the wage cost has free-text `custom_components`; the exact names depend on the
  account (**unverified** that every account uses them for vouchers). Joint committee: no field found (**unverified**).
- Personal data under GDPR: the person detail includes the national number, bank account and dependants. Keep agents
  read-only and ask only for the scopes you need ([scopes](https://apidocs.officient.io/docs/scopes.md)).

## Rate limits

30 calls per 5 seconds; over the limit you get an empty response with HTTP 429 and must retry yourself
([rate limiting](https://apidocs.officient.io/docs/rate-limiting.md)). Lists are paged with `page` (zero-based, 30
per page) ([input parameters](https://apidocs.officient.io/docs/input-parameters.md)).

## Gotchas

- Many small calls per employee: cache person ids and fetch details lazily, stay under 30 per 5 s.
- Expenses are filed under their approval date when they have one, and the list includes deleted expenses unless
  `include_deleted=0` ([expenses by month](https://apidocs.officient.io/reference/list-expenses-by-month.md)).
- The people change history goes back one week at most
  ([change history](https://apidocs.officient.io/reference/personal-data-audit-log.md)).
- A contract PDF link is valid for 30 seconds ([contract PDF](https://apidocs.officient.io/reference/contract-pdf.md)).
- Calendars of months that payroll has processed are locked
  ([unlock calendar](https://apidocs.officient.io/reference/lockunlock-calendar.md)).
- Use a sandbox account while developing ([getting-started](https://apidocs.officient.io/docs/getting-started.md)).

## Good first questions

- "Who is on leave next week?"
- "Which employees start or leave this month?"
- "Which company cars have a lease ending in the next 90 days?" (lease end dates live in custom fields, if at all)
