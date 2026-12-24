# Billit

## What it is

Belgian invoicing software and a Peppol access point. Other software can use Billit's API just to send and receive
Peppol invoices ([Billit](https://www.billit.eu/en-int/peppol-access-point/connect-your-software-with-the-billit-peppol-access-point/)).

## Official docs

- Guides: [docs.billit.be](https://docs.billit.be/docs/get-started)
- Swagger reference: [api.billit.be/swagger](https://api.billit.be/swagger/ui/index)
- Machine-readable summary: [billit.eu/llms.txt](https://www.billit.eu/llms.txt)

## Auth

- REST: `ApiKey` header; `PartyID` header selects the company when one key reaches several
  ([llms.txt](https://www.billit.eu/llms.txt)).
- Production `https://api.billit.be`; free self-service sandbox `https://api.sandbox.billit.be` with test company and
  keys at my.sandbox.billit.be (same source).
- Webhooks are signed (`Billit-Signature`); `Idempotent-Key` header for safe retries (same source).

## MCP server

**Official, read-only**: `https://mcp.my.billit.eu/` (streamable HTTP, OAuth 2.0 + PKCE, sign in with your Billit
account). Tools: `get_account_information`, `list_orders`, `get_order`, `summarize_orders`, `list_parties`,
`get_party`, `check_peppol_participant`, `search_companies`. Production only, no sandbox endpoint. Access is granted
on request via the Help button in my.billit.eu ([llms.txt](https://www.billit.eu/llms.txt)).
To create or send invoices you need the REST API.

## Data model in plain words

- **Party**: a company. Your own company is a party; so are customers and suppliers
  ([data model](https://docs.billit.be/docs/data-model)).
- **Order**: every commercial document. Invoices, credit notes and quotes are all orders, with an order type and a
  direction (income/cost). Create with `POST /v1/orders` ([llms.txt](https://www.billit.eu/llms.txt)).
- **Send**: an order goes out over a transport type, e.g. `Peppol` or `SMTP` (same source).
- Raw UBL can be sent with `POST /v1/peppol/sendxml`, validated against Peppol rules on arrival
  ([docs](https://docs.billit.be/docs/specific-for-v1peppol-sendxml)). For JSON invoices, `v1/order` is the
  recommended route ([docs](https://docs.billit.be/docs/send-ubl-to-peppol-1)).

## Belgian specifics

- Peppol mandate since 1 January 2026: see [peppol.md](peppol.md).
- Parties carry enterprise/VAT numbers and Peppol identifiers; account information returns them
  ([llms.txt](https://www.billit.eu/llms.txt)).

## Rate limits

Not published in the docs read (**unverified**).

## Gotchas

- List endpoints return at most 120 items per page; page with OData `$top`/`$skip`, filter with `$filter`
  ([llms.txt](https://www.billit.eu/llms.txt)).
- Sandbox and production are separate accounts with separate keys; moving to production means a new base URL and key.
- The MCP server sees production data only, so test agents against the REST sandbox.
- Peppol validation errors come back as HTTP 400; see the [troubleshooting page](https://docs.billit.be/docs/get-started).

## Good first questions

- "Which sales invoices are unpaid and past due?"
- "Is customer BE0xxx.xxx.xxx reachable on Peppol?"
- "Which incoming Peppol invoices arrived this week?"
- "Summarise revenue per customer for Q3."
