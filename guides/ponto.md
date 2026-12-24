# Ponto (Isabel Group)

A server exists for this software: [packages/ponto](../packages/ponto/README.md). This guide summarises the facts behind
it.

## What it is

Belgian open-banking service from Isabel Group. It connects business bank accounts (account information, AIS) and can
initiate payments (payment initiation, PIS). Isabel NV is authorised by the National Bank of Belgium as a payment
institution (AISP and PISP) under number 0455.530.509 ([Ponto company page](https://myponto.com/en/company/)).
For an agent it is a clean way to read the bank balances and transactions of a Belgian SME.

## Official docs

- Custom integrations guide: [documentation.myponto.com/developers/custom-integrations](https://documentation.myponto.com/developers/custom-integrations)
- API reference for custom integrations: [documentation.myponto.com/api](https://documentation.myponto.com/api)
- Ponto Connect API (for software vendors): [documentation.isabel.eu/ponto-connect/api](https://documentation.isabel.eu/ponto-connect/api)

All three pages are rendered by JavaScript. For this guide their text and examples were read from the scripts the sites
publish (December 2026).

## Auth

- **Custom integration** (one organisation reading its own accounts): add a custom integration on the Integrations page
  of the Ponto dashboard, choose the scope (AIS only, or AIS and PIS) and the bank accounts. You receive OAuth2 client
  credentials. `POST https://api.myponto.com/oauth2/token` with `grant_type=client_credentials` and
  `Authorization: Basic base64(client_id:client_secret)` returns a bearer access token with a life span of 30 minutes
  and a `scope` such as `ai pi`. There is no refresh token: request a new access token when it expires. No client
  certificate is used. Sandbox and live use the same API address; the credentials decide which one you reach
  ([custom integrations](https://documentation.myponto.com/developers/custom-integrations),
  [API reference](https://documentation.myponto.com/api)).
- **Ponto Connect** (software vendors serving many organisations): an application in the Isabel Developer Portal,
  mutual TLS with a client certificate, HTTP request signatures, and an OAuth2 authorization code flow with PKCE per
  customer. Refresh tokens can be used only once; a new one comes back with each access token
  ([Ponto Connect API](https://documentation.isabel.eu/ponto-connect/api)).

## MCP servers

No official one found. This repository has [packages/ponto](../packages/ponto/README.md) (custom integrations).
Third-party hosted: [Peliqan Ponto MCP](https://peliqan.io/academy/how-to-connect-ponto-to-claude/).
Community CLI with agent skill: [ponto-cli](https://pkg.go.dev/github.com/dedene/ponto-cli/internal/api). Not reviewed.

## Data model in plain words

Paths are those of the custom integrations API ([API reference](https://documentation.myponto.com/api)).

- **Financial institution** (`/financial-institutions`): a bank, with flags such as `paymentsEnabled`,
  `bulkPaymentsEnabled`, `futureDatedPaymentsAllowed` and maintenance information.
- **Account** (`/accounts`): one bank account (`reference`, normally the IBAN) with current and available balance,
  authorization dates and the latest synchronization.
- **Transaction** (`/accounts/{id}/transactions`): a booked bank line (amount, counterpart name and account,
  remittance information). **Pending transactions** (`/accounts/{id}/pending-transactions`) are not yet processed by
  the bank, are informative only, and change id when they are booked.
- **Synchronization** (`/synchronizations`): a refresh job that pulls fresh data from the bank, for `accountDetails`
  or `accountTransactions`.
- **Payment** and **bulk payment** (`/accounts/{id}/payments`, `/accounts/{id}/bulk-payments`): outgoing SEPA credit
  transfers, status `unsigned` until a person signs them with the bank in Ponto. A bulk payment holds up to 1000
  payments, all in EUR.
- **Payment request** (`/accounts/{id}/payment-requests`): a link (`signingUri`) that someone else opens to pay into
  one of the organisation's accounts. Live use requires the payment request service to be granted to the organisation.

## Belgian specifics

- Ponto addresses businesses; whether a VAT or enterprise number is required is **unverified** on Ponto's own site.
- Belgian bank lines often carry a **structured communication** (`+++123/4567/89002+++`, mod-97 check) that identifies
  the invoice; match on it first ([python-stdnum ogm_vcs](https://sources.debian.org/src/python-stdnum/2.2-1/stdnum/be/ogm_vcs.py)).
- Payment initiation in live only works after Isabel has verified the organisation's details with official sources
  ([custom integrations](https://documentation.myponto.com/developers/custom-integrations)).

## Rate limits and paging

- No request rate limit is documented; the list of status codes has no 429 (**unverified** whether one exists)
  ([API reference](https://documentation.myponto.com/api)).
- Lists are cursor based: `page[limit]` (1 to 100), `page[after]`, `page[before]`, with `links.next`.
- A manual synchronization is refused when one of the same subtype was created recently for the account: 30 minutes
  for most banks per the API reference, 5 minutes per the custom integrations guide, 10 seconds in the sandbox.

## Gotchas

- Data is as fresh as the last synchronization. Ponto synchronizes all accounts four times per day; manual
  synchronizations must be started while the user is present and carry that user's real IP address
  (`customerIpAddress`), or the integration can be blocked
  ([custom integrations](https://documentation.myponto.com/developers/custom-integrations)).
- Bank consent expires and must be renewed by the user; each account shows `authorizationExpirationExpectedAt`. The
  length of the interval is **unverified**.
- Errors come as HTTP 4xx or 5xx with `{ "errors": [{ "code", "detail" }] }`
  ([API reference](https://documentation.myponto.com/api)).
- Payments always need a person to sign them with the bank; an agent can prepare, not execute.

## Good first questions

- "What is the balance across all our accounts today?"
- "Which incoming payments this week have no matching open invoice?"
- "List outgoing payments above €5,000 last month."
