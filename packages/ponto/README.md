# @belgian-mcp/ponto

An MCP server for [Ponto](https://myponto.com), the open-banking service of Isabel Group. Ponto connects the business
bank accounts of an organisation (KBC, BNP Paribas Fortis, ING, Belfius and many others) behind one API.
With this server your AI assistant (Claude, Cursor, ChatGPT connectors and others) can read balances and bank
transactions, find a payment by its structured communication, counterpart or amount, summarise money in and out, and
tell you which accounts need to be re-authorized at the bank.

It is **read-only by default**. Write tools (start a synchronization, prepare a payment, a bulk payment or a payment
request, delete one of those) only appear when you set `PONTO_ALLOW_WRITE=1`. A payment prepared through this server
is never executed by itself: it stays `unsigned` until an authorised person signs it with the bank in Ponto.

> **Official MCP server?** As of December 2026 we found no MCP server published by Ponto or Isabel Group. Hosted
> third-party connectors exist. This server runs on your own machine with your own Ponto credentials.

## Which Ponto API this uses

Ponto has two developer routes
([integrations in a nutshell](https://documentation.myponto.com/developers/integrations-in-a-nutshell)):

- **Custom integration** (this server): for one organisation that wants to reach its own Ponto data from its own
  software. You create it yourself in the Ponto dashboard and receive a client id and secret. The API is
  `https://api.myponto.com` with OAuth2 client credentials
  ([custom integrations](https://documentation.myponto.com/developers/custom-integrations),
  [API reference](https://documentation.myponto.com/api)).
- **Ponto Connect** (not implemented here): for software vendors that connect many customers. It lives at
  `https://api.ibanity.com/ponto-connect`, needs an application in the Isabel API Hub developer portal, a client TLS
  certificate (mutual TLS), HTTP request signatures with a key registered in the Developer Portal, and an OAuth2
  authorization code flow with PKCE and single-use refresh tokens per customer ([API reference](https://documentation.isabel.eu/ponto-connect/api)). The account,
  transaction, synchronization and payment resources have the same shape in both APIs.

## Tools

| Tool | What it returns | Writes |
| --- | --- | --- |
| `ponto_list_accounts` | All bank accounts of the integration with IBAN, bank, current and available balance, last synchronization, days until the bank authorization expires, and totals per currency. | |
| `ponto_get_account` | One bank account with every field Ponto has. | |
| `ponto_list_account_issues` | Only the accounts that need attention: authorization expired or expiring, failed synchronization, stale data, read-only or deprecated. | |
| `ponto_list_transactions` | Booked transactions of one account, newest first, filtered by date, direction, amount, text, counterpart account or structured communication. | |
| `ponto_search_transactions` | The same filters across all accounts at once. | |
| `ponto_get_transaction` | One booked transaction with all bank fields. | |
| `ponto_summarize_cash_flow` | Money in, money out and net per day, week or month and per currency, with the largest counterparts and transfers between own accounts. | |
| `ponto_list_pending_transactions` | Transactions the bank has not finished processing yet, with their net effect. | |
| `ponto_list_financial_institutions` | Banks known to Ponto with BIC, country and payment capabilities. | |
| `ponto_get_financial_institution` | One bank with all capabilities and maintenance information. | |
| `ponto_get_synchronization` | Status and errors of one synchronization with the bank. | |
| `ponto_list_synchronization_updates` | The booked or pending transactions that one synchronization added or changed. | |
| `ponto_get_integration_scope` | Whether the integration has account information (`ai`) and payment initiation (`pi`). | |
| `ponto_get_payment` | Status and details of one single payment. | |
| `ponto_get_bulk_payment` | Status and details of one bulk payment. | |
| `ponto_get_payment_request` | One payment request with its signing link and whether it was paid. | |
| `ponto_start_synchronization` | Asks the bank for fresh balances or transactions of one account. Needs the real IP address of the user who is present. | yes |
| `ponto_create_payment` | Money movement. Prepares one SEPA credit transfer; it stays unsigned until a person signs it in Ponto. | yes |
| `ponto_create_bulk_payment` | Money movement. Prepares a batch of up to 1000 SEPA credit transfers; unsigned until a person signs it in Ponto. | yes |
| `ponto_delete_payment` | Deletes a payment created through Ponto. | yes |
| `ponto_delete_bulk_payment` | Deletes a bulk payment created through Ponto. | yes |
| `ponto_create_payment_request` | Creates a link that lets someone else pay an amount into one of your accounts. | yes |
| `ponto_delete_payment_request` | Deletes a payment request. | yes |

Not covered: the Ponto dashboard API (users, invitations, mandates, managing integrations), the sandbox configuration
endpoints, and Ponto Connect.

## Get API access (about 10 minutes)

The steps follow Ponto's [getting started guide](https://documentation.myponto.com/developers/custom-integrations).

1. Create a Ponto account for your organisation at <https://dashboard.myponto.com/> if you do not have one. Testing in
   the sandbox needs no billing details and no live bank accounts.
2. Optional, to try it safely first: switch the dashboard to the **sandbox**, open **Accounts**, add an account at a
   sandbox bank and follow the authorization flow. The digipass response in the sandbox is always `123456`.
3. For real data: in the **live** environment, open **Accounts** and add your bank accounts. You authorize each one at
   your bank.
4. Open **Integrations** and add a **custom integration**. Give it a name, choose the scope (account information only,
   or account information and payment initiation) and select the bank accounts it may read. Accounts can be added to or
   removed from the integration later. Ponto also offers a prefilled link:
   `https://dashboard.myponto.com/new-custom-integration?customIntegrationName=AI%20assistant`.
5. Copy the **client id** and **client secret**. The secret is shown once; it can be regenerated.
6. Put them in `.env`:

   ```sh
   cp .env.example .env
   # fill PONTO_CLIENT_ID and PONTO_CLIENT_SECRET
   ```

Sandbox and live use the same API address. The credentials decide which one you reach, so going live means replacing
the two values.

Choose the account-information-only scope unless you want the assistant to prepare payments. Payment initiation also
requires that Isabel has verified your organisation and that your bank supports it through Ponto.

## Run it locally (stdio)

```sh
npm install
npm run build
```

Claude Code:

```sh
claude mcp add ponto -e PONTO_CLIENT_ID=... -e PONTO_CLIENT_SECRET=... -- node /path/to/belgian-mcp/packages/ponto/dist/cli.js
```

Claude Desktop or Cursor (`claude_desktop_config.json` / `.cursor/mcp.json`):

```json
{
  "mcpServers": {
    "ponto": {
      "command": "node",
      "args": ["/path/to/belgian-mcp/packages/ponto/dist/cli.js"],
      "env": {
        "PONTO_CLIENT_ID": "...",
        "PONTO_CLIENT_SECRET": "...",
        "PONTO_ALLOW_WRITE": "0"
      }
    }
  }
}
```

Once published to npm, `npx -y @belgian-mcp/ponto` replaces the `node .../dist/cli.js` path.

## Run it remote (streamable HTTP)

```sh
export MCP_ACCESS_KEY=$(openssl rand -hex 32)   # required, the server refuses to start without it
npm run build && npm run start:http             # or: belgian-mcp-ponto http
```

- MCP endpoint: `POST /mcp` with `Authorization: Bearer <MCP_ACCESS_KEY>`, or `POST /mcp/<MCP_ACCESS_KEY>` for clients
  that only take a URL.
- `GET /health` reports liveness.
- The server keeps no files. It holds the access token in memory and requests a new one when it expires.
- Anyone with the access key can read your bank data through this server. Keep it secret, serve it over HTTPS only, and
  leave `PONTO_ALLOW_WRITE` off on a remote server unless you need it.

## Environment

See [`.env.example`](.env.example). Secrets only come from the environment, never from files in the repo.

## How the write tools behave

- `ponto_create_payment` and `ponto_create_bulk_payment` create a payment order in Ponto with status `unsigned`. A person
  signs it in the Ponto dashboard, or through the `redirect_link` in the answer when you passed a `redirect_uri`. Only
  then does the bank execute it.
- The server checks the IBAN (mod 97) and, for a structured communication, the Belgian check digits before it calls
  Ponto. Names, communications and end-to-end ids are limited to the character set Ponto documents (no accents).
- A request that creates or deletes something is sent once. If Ponto answers with a server error the tool returns that
  error and does not try again, so a payment is never created twice by a retry.
- `ponto_start_synchronization` sends the IP address you give it as `customerIpAddress`. Ponto's terms require this to
  be the real address of a user who is present; see the
  [custom integrations page](https://documentation.myponto.com/developers/custom-integrations).

## What was checked against the documentation, and what was not

Endpoints, parameters, headers, payloads and response fields were checked on 24 December 2026 against the official
API reference at <https://documentation.myponto.com/api> and the custom integrations guide. Both pages are rendered by
JavaScript; their text, request examples and sample responses were read from the site's own published scripts. Every
endpoint the server calls appears there with the same method, path, headers and body. Custom integrations use plain
HTTPS with a bearer token: unlike Ponto Connect, no client certificate and no request signature are involved. The server was tested
offline against synthetic fixtures shaped after the documented samples; it has not been run against a live Ponto account.

**Unverified** points:

- **Order of transactions.** The reference does not state the order in which `/accounts/{id}/transactions` returns
  rows. The server therefore never assumes it: it stops reading early only when the dates it has seen so far were
  descending and a whole page is older than `from`. Otherwise it reads up to `max_scan` rows and reports `truncated`.
- **Rate limits.** The reference documents no request rate limit. The server waits and retries on HTTP 429 and honours a
  `Retry-After` header if one is sent, but neither is described by Ponto.
- **Minimum time between two manual synchronizations.** The API reference says 30 minutes for most banks, the custom
  integrations guide says 5 minutes. Expect the bank to refuse a second one shortly after the first.
- **Error codes.** Ponto documents the error format (`errors[].code` and `errors[].detail`) with one example
  (`invalidCredentials`). Other codes in this repo's tests are invented for the fixtures.
- **`links.redirect` and the scope in the token response** are documented in sample responses only.
- **Pending transactions per bank.** The custom integrations guide says a `pending_transactions_available` attribute of
  the financial institution tells whether a bank delivers pending transactions, but the documented financial
  institution object has no such attribute. The server therefore does not report it.

## Hosted on mcp.vandam.ai

Use `https://mcp.vandam.ai/ponto/mcp` without running anything yourself. Send your own custom integration's credentials as headers on every request; nothing is stored:

- `X-Ponto-Client-Id` (required)
- `X-Ponto-Client-Secret` (required)

Hosted routes are read-only: the write tools are never registered there, whatever you send. The API base is fixed to `https://api.myponto.com`.

## Development

```sh
npm test        # offline: vitest with a fake Ponto API, no network
npm run build
```

See [AGENTS.md](AGENTS.md) for what an AI agent should know about Ponto's data.

## Licence

MIT. Not affiliated with or endorsed by Ponto or Isabel Group.
