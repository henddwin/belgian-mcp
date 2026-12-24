# Mollie

## What it is

Payment service provider (Amsterdam) used by many Belgian webshops and SaaS companies: Bancontact, cards, SEPA,
payment links, subscriptions, settlements.

## Official docs

- API reference: [docs.mollie.com/reference](https://docs.mollie.com/reference)
- MCP server: [docs.mollie.com/docs/mollie-mcp-server](https://docs.mollie.com/docs/mollie-mcp-server)
- Rate limiting: [docs.mollie.com/reference/rate-limiting](https://docs.mollie.com/reference/rate-limiting)

## Auth

API keys (test and live) or OAuth apps for platforms. API keys and OAuth apps acting for the same merchant share one
rate-limit bucket ([rate limiting](https://docs.mollie.com/reference/rate-limiting)). Key prefixes `test_`/`live_` and
organization access tokens: described in the [reference](https://docs.mollie.com/reference), not re-checked here (**unverified**).

## MCP server

**Official**: `https://mcp.mollie.com/mcp`. Sign-in through Mollie's own login (OAuth); for stdio-only clients use
`mcp-remote`. The connection never gets more rights than your Mollie role. It can read payments, customers,
subscriptions, mandates, balances, settlements, invoices, terminals and more, and it can **write** (create payments,
payment links, customers, subscriptions, sales invoices; capture; revoke mandates). It cannot issue refunds
([Mollie docs](https://docs.mollie.com/docs/mollie-mcp-server)).
Read-only use: turn on your client's permission prompts for write tools, as Mollie recommends (same source).

## Data model in plain words

- **Payment**: one attempt to collect money, with method (e.g. Bancontact), status and amount.
- **Refund / chargeback**: money going back, linked to a payment.
- **Customer, mandate, subscription**: recurring billing. A mandate is the permission to charge again.
- **Payment link**: a shareable pay page.
- **Balance and settlement**: what Mollie holds for you and what it paid out to your bank, with fees deducted.
- **Profile**: a website/brand under one organisation.
Concepts per the [MCP capability list](https://docs.mollie.com/docs/mollie-mcp-server) and [reference](https://docs.mollie.com/reference).

## Belgian specifics

- Bancontact is the dominant Belgian debit method; expect it in payment method breakdowns (**unverified** share).
- Settlements are net of fees; book gross revenue and fees separately in accounting (class 7 vs class 6, [belgium.md](belgium.md)).
- Mollie's own invoices to you (fees) are separate from the "sales invoices" you can create in Mollie.

## Rate limits

Dynamic per merchant, in requests per second, with separate read and write buckets; test mode may be lower. Headers
`RateLimit-Policy`, `RateLimit`, and `Retry-After` on 429. See your limits in Web App > Developers > Overview
([rate limiting](https://docs.mollie.com/reference/rate-limiting)).

## Gotchas

- Test and live are fully separate data sets; a test key never sees live payments.
- Respect `Retry-After` exactly; all your integrations share the same bucket.
- A settlement covers many payments, refunds and fees; reconcile per settlement, not per payment.

## Good first questions

- "What did we collect last week, by payment method?"
- "Which subscriptions failed to charge this month?"
- "Break down the last settlement: gross, refunds, fees, net."
- "Which payments are still open or expired today?"
