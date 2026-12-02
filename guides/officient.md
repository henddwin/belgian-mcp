# Officient (Exact Officient)

## What it is

Belgian HR platform (Ghent) for employee data, contracts, wages, time off, fleet and assessments. Acquired by Exact in
2020 and the basis of Exact Online HR ([Exact](https://www.exact.com/news/exact-acquires-hr-cloud-software-provider-officient),
[Dutch IT Channel](https://dutchitchannel.nl/658054/exact-neemt-leverancier-hr-cloudsoftware-officient-over.html)).
The docs now call it the "Exact Officient API" ([apidocs](https://apidocs.officient.io/)).

## Official docs

- [apidocs.officient.io](https://apidocs.officient.io/) (read and write access to objects)
- Auth: [getting-started](https://apidocs.officient.io/docs/getting-started.md)
- Scopes: [scopes](https://apidocs.officient.io/docs/scopes.md)
- Webhooks: [webhooks](https://apidocs.officient.io/docs/webhooks.md)

## Auth

OAuth 2.0 authorization code: create a client app in the developer section of Officient, send the user to
`https://app.officient.io/authorize?client_id=...`, exchange the code at `https://api.officient.io/1.0/token`, send
`Authorization: Bearer <token>`. For your own account you can create a temporary token in the developer interface
([getting-started](https://apidocs.officient.io/docs/getting-started.md)). The refresh section mentions a different
path (`/api/token`): **unverified** which is right. Base URL `https://api.officient.io/1.0/`: **unverified**.

## MCP servers

No official or community MCP server found. Unified APIs that wrap it: [Apideck](https://developers.apideck.com/apis/hris/officient-io),
[Merge](https://www.merge.dev/officient/), [Truto](https://truto.one/integrations/detail/officient/).

## Data model in plain words

- **Person**: an employee, the centre of everything ([person detail](https://apidocs.officient.io/reference/person-detail.md)).
- Around the person: contracts, wages, calendar (absences, holidays), assets (laptops, cars), documents. An employee is
  a graph of linked resources; you cannot get the whole employee in one call
  ([ClonePartner](https://clonepartner.com/blog/officient-to-hailey-hr-migration-a-technical-guide)).
- **Webhooks** notify you of changes ([webhooks](https://apidocs.officient.io/docs/webhooks.md)).
Resource names other than Person: **unverified**.

## Belgian specifics

- Officient holds HR data; payroll itself is run by a social secretariat ([belgium.md](belgium.md)). Wage data in
  Officient is the input, not the payslip.
- Expect Belgian concepts: joint committee (paritair comité), company car and fleet, meal vouchers, eco vouchers
  (**unverified** field names).
- Personal data under GDPR: keep agents read-only and minimal (scopes).

## Rate limits

30 calls per 5 seconds; over the limit you get an empty response with HTTP 429 and must retry yourself
([rate limiting](https://apidocs.officient.io/reference/rate-limiting)).

## Gotchas

- Many small calls per employee: cache person IDs and fetch details lazily, stay under 30/5 s.
- Use a sandbox account while developing ([getting-started](https://apidocs.officient.io/docs/getting-started.md)).
- Ask only for the scopes you need; sensitive data (wages, national register number) should not reach a general agent.

## Good first questions

- "Who is on leave next week?"
- "Which employees start or leave this month?"
- "Which company cars have a lease ending in the next 90 days?"
