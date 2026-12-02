# Robaws

## What it is

Belgian business software for contractors and installers: clients, quotes (offers), projects, work orders, planning
and invoicing. API docs and support are in Dutch and English
([Robaws support](https://support.robaws.com/nl/article/robaws-api-kue9an/)).

## Official docs

- API reference: [app.robaws.com/public/api-docs/robaws](https://app.robaws.com/public/api-docs/robaws)
- Integration guide: [support.robaws.com/nl/article/robaws-api-kue9an](https://support.robaws.com/nl/article/robaws-api-kue9an/)
  (also covers webhooks, idempotency, paging/filtering and the changelog).

## Auth

- **Custom integration** (one customer): HTTP Basic auth with the access key and secret of a dedicated API user. Create
  a user with "API only" (free of charge), give it a role limited to the modules you need, generate an access key on
  its profile page.
- **Marketplace integration** (all customers): OAuth 2.0 authorization code; request client ID and secret via Robaws'
  form.
Base URL `https://app.robaws.com/api/v2`. Free test tenants for 14 days, extendable.
All from the [integration guide](https://support.robaws.com/nl/article/robaws-api-kue9an/).

## MCP servers

None found (official or community).

## Data model in plain words

- **Client**: customer. A lead is not a separate object; it is a client with `status: "Lead"`.
- **Offer**: quote with lines; **project**; **work order**: a job planned for a team; **invoice**.
- **Extra fields**: customer-defined custom fields on most objects (`extraFields`).
Client and work order from the [integration guide](https://support.robaws.com/nl/article/robaws-api-kue9an/); the
others from the product description, exact resource names **unverified** (read the reference).

## Belgian specifics

- Targets Belgian construction and installation trades; expect 6 % renovation VAT on some offers and reverse-charge
  (medecontractant) lines (**unverified** how Robaws encodes them; see VAT in [belgium.md](belgium.md)).
- Clients carry enterprise/VAT numbers; validate them with KBO ([kbo.md](kbo.md)).

## Rate limits

Respect the rate-limit response headers; repeated HTTP 429s are monitored and Robaws may block the integration until
fixed. Exact numbers not published in the guide (**unverified**)
([integration guide](https://support.robaws.com/nl/article/robaws-api-kue9an/)).

## Gotchas

- `extraFields` are keyed by **label** by default; renaming a field in settings breaks the integration. Send header
  `x-robaws-extra-fields-mode: id` to key on stable IDs.
- Polling is discouraged for marketplace integrations; use webhooks.
- Support does not help build integrations, only with API errors or missing features.
All from the [integration guide](https://support.robaws.com/nl/article/robaws-api-kue9an/).

## Good first questions

- "Which quotes were sent more than 14 days ago without a decision?"
- "What work orders are planned for tomorrow, per team?"
- "Which finished projects are not invoiced yet?"
