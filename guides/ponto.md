# Ponto (Isabel Group)

## What it is

Belgian open-banking service from Isabel Group. It connects business bank accounts (AIS) and can initiate payments
(PIS). Isabel NV is licensed by the National Bank of Belgium as a payment institution (AISP and PISP) under PSD2
([Ponto](https://myponto.com/en/company/), [Peliqan summary](https://peliqan.io/academy/how-to-connect-ponto-to-claude/)).
For an agent it is the cleanest way to read bank balances and transactions of a Belgian SME.

## Official docs

- Developer documentation: [documentation.myponto.com](https://documentation.myponto.com/developers/custom-integrations)
- Ponto Connect API: [documentation.isabel.eu/ponto-connect/api](https://documentation.isabel.eu/ponto-connect/api)
Both are JavaScript-rendered and could not be fully read for this guide.

## Auth

**Custom integration** (one organisation, your own app): create the integration in the Ponto dashboard, get a client ID
and secret, request an access token with them; tokens live 30 minutes. A sandbox is available
([custom integrations](https://documentation.myponto.com/developers/custom-integrations)).
Whether a client certificate (mTLS) is also required: **unverified**.
SaaS providers serving many organisations use Ponto Connect with OAuth per user (**unverified**, see
[Ibanity campaign page](https://campaigns.ibanity.com/connect-bank-accounts-to-your-software-with-pontos-api-integrations-for-saas-providers)).

## MCP servers

No official one found. Third-party hosted: [Peliqan Ponto MCP](https://peliqan.io/academy/how-to-connect-ponto-to-claude/).
Community CLI with agent skill: [ponto-cli](https://pkg.go.dev/github.com/dedene/ponto-cli/internal/api). Not reviewed.

## Data model in plain words

- **Organisation**: the business that connected its banks.
- **Financial institution**: a bank.
- **Account**: one bank account (IBAN) with balances.
- **Transaction**: a booked bank line (amount, counterparty, IBAN, remittance info); also pending transactions.
- **Synchronization**: a refresh job that pulls fresh data from the bank.
- **Payment request / payment**: outgoing payments (PIS), need user signing at the bank.
Resources per third-party coverage lists ([Chift](https://docs.chift.eu/unified-apis/banking/coverage),
[ponto-cli](https://pkg.go.dev/github.com/dedene/ponto-cli/internal/api)); exact paths **unverified**.

## Belgian specifics

- Ponto is aimed at companies with a valid VAT or enterprise number
  ([Peliqan summary](https://peliqan.io/academy/how-to-connect-ponto-to-claude/), **unverified** on Ponto's site).
- Belgian bank lines often carry a **structured communication** (`+++123/4567/89012+++`, mod-97 check) that identifies
  the invoice; match on it first ([python-stdnum ogm_vcs](https://sources.debian.org/src/python-stdnum/2.2-1/stdnum/be/ogm_vcs.py)).

## Rate limits

Not found in readable docs (**unverified**).

## Gotchas

- Data is as fresh as the last synchronization. Ponto syncs automatically four times a day; manual syncs must be
  started while the user is present; poll the sync status before reading
  ([custom integrations](https://documentation.myponto.com/developers/custom-integrations)).
- Bank consent expires periodically under PSD2 and must be renewed by the user (**unverified** interval).
- Tokens last 30 minutes; refresh before long jobs.
- Payments always need a human to sign at the bank; an agent can prepare, not execute.

## Good first questions

- "What is the balance across all our accounts today?"
- "Which incoming payments this week have no matching open invoice?"
- "List outgoing payments above €5,000 last month."
