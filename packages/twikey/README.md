# @belgian-mcp/twikey

MCP server for [Twikey](https://www.twikey.com), the Belgian platform for SEPA direct debit mandates, recurring
collections, invoices and payment links. It lets an AI agent answer questions like "does this customer have an active
mandate", "did last month's debit go through" or "is invoice 2026-118 paid, and how", straight from Twikey.

* **Read-only by default.** Without extra settings the server only exposes lookup tools, and `src/client.ts` refuses
  every request that is not a GET before it leaves the process.
* **Write tools are opt-in** with `TWIKEY_ALLOW_WRITE=1`. Their descriptions start with "Writes:". Creating a
  transaction or an invoice can move money from a customer's bank account; invites, reminders and payment links can be
  sent by Twikey to the customer.
* **Feed tools are opt-in** with `TWIKEY_ENABLE_FEEDS=1`. A Twikey feed returns what changed since the previous read
  and then moves on. If another system (your ERP or accounting connector) reads feeds with the same API key, it would
  miss whatever this server read. Use a separate API key for this server before you switch feeds on.
* Two transports: stdio (Claude Desktop, Claude Code, Cursor) and streamable HTTP at `/mcp` (remote connectors).
* Not supported: API keys with enhanced security (one-time password on login), refunds, credit transfers, payment
  plans, triggering a collection, and file downloads (mandate PDF, invoice PDF or UBL, reconciliation files).

See [AGENTS.md](AGENTS.md) for what an agent should know about Twikey's data before using these tools.

Everything was built from the official [Twikey API reference](https://www.twikey.com/api/) and the
[core concepts guide](https://www.twikey.com/developers/usage-guidelines.html), first read on 15 December 2026 and
checked again endpoint by endpoint on 24 December 2026. It was not run against a live Twikey account; see
[Unverified](#unverified).

## Tools

### Read tools (always available)

| Tool | What comes back | Twikey call |
| --- | --- | --- |
| `twikey_check_connection` | Company id (merchant id), API host, production or beta, which tool groups are on. Use first to test the setup. | `POST /creditor` (login) |
| `twikey_search_mandates` | Mandates by customer number, email or IBAN: number, type, state, suspended, sign date, IBAN, attributes. | `GET /creditor/mandate/query` |
| `twikey_get_mandate` | One mandate: state, collectable or not, debtor, IBAN and bank, contract, signer, attributes. | `GET /creditor/mandate/detail` |
| `twikey_list_transactions` | Transactions by id, reference or mandate, optionally one state, with bank error and totals per state. | `GET /creditor/transaction/detail` |
| `twikey_export_transactions` | Transactions in id order from a starting id, with the id for the next page. | `GET /creditor/transaction/query` |
| `twikey_get_invoice` | One invoice by UUID or number: state, amount, dates, payment URL, payment attempts, customer. | `GET /creditor/invoice/{invoice}` |
| `twikey_get_payment_link` | Payment links by link id, reference or transaction id, with state, method and refunds. | `GET /creditor/payment/link` |
| `twikey_get_customer` | One customer: contact details, company name, enterprise and VAT number, Peppol address. | `GET /creditor/customer/{customerNumber}` |
| `twikey_list_subscriptions` | Subscriptions by mandate, customer or state: amount, recurrence, last and next run. | `GET /creditor/subscription/query` |
| `twikey_get_subscription` | One subscription by mandate number and reference. | `GET /creditor/subscription/{agreement}/{ref}` |
| `twikey_list_collections` | Direct debit batches sent to the bank: transaction count, amount, status, dates, with a total. | `GET /creditor/collect/query` |

### Feed tools (only with `TWIKEY_ENABLE_FEEDS=1`)

Each call returns one batch of changes and the `last` sequence id (Twikey's `X-LAST` header). Call again until a call
returns nothing. Pass an earlier `last` value as `resume_after` (`X-RESUME-AFTER`) to read again from that point.

| Tool | What comes back | Twikey call |
| --- | --- | --- |
| `twikey_read_mandate_feed` | Mandates signed, updated or cancelled since the previous read, with reason and initiator. | `GET /creditor/mandate` |
| `twikey_read_transaction_feed` | Transactions paid or failed since the previous read, with bank error and dunning steps. | `GET /creditor/transaction` |
| `twikey_read_invoice_feed` | Invoices whose state changed since the previous read. | `GET /creditor/invoice` |
| `twikey_read_invoice_payment_feed` | Payment, payment failure and refund events on invoices. | `GET /creditor/invoice/payment/feed` |
| `twikey_read_payment_link_feed` | Payment links paid (or, on request, otherwise changed) since the previous read. | `GET /creditor/payment/link/feed` |

### Write tools (only with `TWIKEY_ALLOW_WRITE=1`)

| Tool | What it does | Twikey call |
| --- | --- | --- |
| `twikey_create_mandate_invite` | Writes: prepares a mandate and returns the signing URL. Twikey can send the invite by email or letter. | `POST /creditor/invite` |
| `twikey_cancel_mandate` | Writes: cancels a mandate for good, with a reason. Twikey can notify the customer. | `DELETE /creditor/mandate` |
| `twikey_create_transaction` | Writes: money movement. Adds a direct debit on a signed mandate for the next collection. | `POST /creditor/transaction` |
| `twikey_create_invoice` | Writes: registers an invoice or credit note. With an active mandate Twikey collects it by direct debit. | `POST /creditor/invoice` |
| `twikey_send_invoice_action` | Writes: sends an invoice or a reminder to the customer (email, SMS, Peppol, letter) or re-offers it for direct debit. | `POST /creditor/invoice/{id}/action` |
| `twikey_create_payment_link` | Writes: creates a one-off payment link and returns its URL. Twikey can email or text it. | `POST /creditor/payment/link` |

`twikey_create_transaction` and `twikey_create_payment_link` send an `Idempotency-Key` header, so a retry with the same
key cannot create a second debit or link. Twikey keeps a key for 24 hours. When the caller gives no key, the tool makes
a random one, which protects only that single request.

## Get API access

You need a Twikey account. Twikey is a paid service with its own contract; see
[twikey.com](https://www.twikey.com). The API is part of the account and its documentation is public.

1. Log in to your Twikey environment (`https://<yourcompany>.twikey.com`) as an administrator.
2. Go to **Settings > API**. Twikey's guide:
   [Generate or activate your API key(s)](https://support.twikey.com/creditor/gettingstarted/essentials/finishapi.html).
3. Activate an API key. Twikey allows more than one. **Create a separate key for this server** when another
   integration already uses the API: feeds keep their position per key, and Twikey advises a
   [unique API key per client](https://www.twikey.com/developers/usage-guidelines.html).
4. Copy the key into `TWIKEY_API_KEY`. Do not send it by email; Twikey's advice is to invite the person who needs it as
   an administrator so they can copy it themselves.
5. Leave `TWIKEY_API_URL` empty for production: the server then uses `https://api.twikey.com`, the host in the
   [API reference](https://www.twikey.com/api/). For a beta (test) key set `https://api.beta.twikey.com`, the test host
   used by Twikey's official [Java client](https://github.com/twikey/twikey-api-java). A per-company URL such as
   `https://<yourcompany>.twikey.com/api` (the form in Twikey's official
   [Node client](https://github.com/twikey/twikey-api-node)) also works. Test in beta before you turn writes on.
6. Leave "enhanced security" (a one-time password on login) off for this key. This server logs in with the key only.
7. Run `twikey_check_connection`. It returns your company id when the key and URL are right.

## Environment

All variables are listed in [.env.example](.env.example).

| Variable | Needed | Meaning |
| --- | --- | --- |
| `TWIKEY_API_KEY` | yes | API key from Settings > API |
| `TWIKEY_API_URL` | no | Default `https://api.twikey.com`. Beta: `https://api.beta.twikey.com`. A per-company `https://<yourcompany>.twikey.com/api` is accepted too. |
| `TWIKEY_ALLOW_WRITE` | no | `1` adds the write tools. Default off. |
| `TWIKEY_ENABLE_FEEDS` | no | `1` adds the feed tools. Default off. Use a key of its own. |
| `MCP_ACCESS_KEY` | HTTP only | Shared secret, min 16 characters (`openssl rand -hex 32`) |
| `PORT` | HTTP only | Default 3000 |

## Run it locally

```bash
cd packages/twikey
npm install
npm run build
npm test          # offline, documented sample responses, no network
```

### Claude Desktop

In `claude_desktop_config.json` (Settings > Developer > Edit Config):

```json
{
  "mcpServers": {
    "twikey": {
      "command": "node",
      "args": ["/ABSOLUTE/PATH/belgian-mcp/packages/twikey/dist/stdio.js"],
      "env": {
        "TWIKEY_API_KEY": "your-api-key"
      }
    }
  }
}
```

Once the package is published to npm you can use `"command": "npx", "args": ["-y", "@belgian-mcp/twikey"]` instead.

### Claude Code

```bash
claude mcp add twikey \
  -e TWIKEY_API_KEY=your-api-key \
  -- node /ABSOLUTE/PATH/belgian-mcp/packages/twikey/dist/stdio.js
```

## Run it remote

HTTP mode serves streamable HTTP (stateless, JSON responses) at:

* `POST /mcp` with `Authorization: Bearer <MCP_ACCESS_KEY>`, or
* `POST /mcp/<MCP_ACCESS_KEY>` for clients that only accept a URL (for example a claude.ai custom connector).

It refuses to start without `MCP_ACCESS_KEY`. `GET /health` reports whether Twikey and the key are configured and
whether writes and feeds are on, without revealing any secret.

### Any Node host (Railway, Fly.io, Render, a VM, Docker)

```bash
npm install && npm run build
TWIKEY_API_KEY=... MCP_ACCESS_KEY=$(openssl rand -hex 32) PORT=3000 npm start
```

Put it behind HTTPS. Then add `https://your-host/mcp/<MCP_ACCESS_KEY>` as a custom connector in Claude.

### Vercel

`vercel.json` and `api/index.js` are included: Vercel runs `npm run build` and serves the Express app from
`dist/http.js` as one function (region `fra1`, close to Belgium).

1. Import the repository in Vercel and set **Root Directory** to `packages/twikey`.
2. Add the environment variables `TWIKEY_API_KEY` and `MCP_ACCESS_KEY` (and `TWIKEY_API_URL` for beta).
3. Deploy, then open `https://<project>.vercel.app/health`: `twikey_configured` and `mcp_access_key_configured`
   should both be `true`.
4. Connector URL: `https://<project>.vercel.app/mcp/<MCP_ACCESS_KEY>`.

On Vercel the server cannot refuse to boot, so without `MCP_ACCESS_KEY` every `/mcp` request answers 401.

## Hosted on mcp.vandam.ai

URL: `https://mcp.vandam.ai/twikey/mcp`. Send your own Twikey credentials as headers on every request:
`X-Twikey-Api-Key` (required) and `X-Twikey-Api-Url` (optional, e.g. `https://api.beta.twikey.com`).
Nothing is stored. Hosted routes are read-only: write tools and feed tools are never offered there.

## Errors

When Twikey answers with an error the tool returns it as is: the HTTP status, Twikey's error code and message
(`ApiErrorCode` and `ApiError` headers, or the JSON body) and the `extra` field when present, for example
`Twikey returned HTTP 400 for GET /creditor/mandate/detail: err_no_contract: No contract was found.` A 429 includes the
number of seconds to wait. There is no cached or partial answer in place of an error.

## Security notes

* The API key is sent only in the body of the login request, never in a URL. The key and the session token never appear
  in tool output or in `/health`; tests check this.
* Anyone with the MCP URL (or bearer token) can read customer names, IBANs and payment history, and with writes on can
  debit customers. Keep `MCP_ACCESS_KEY` secret, rotate it if it leaks, and deactivate the Twikey key under
  Settings > API when in doubt.
* Turn on `TWIKEY_ALLOW_WRITE` only where a person confirms each write. A direct debit that should not have been sent
  has to be refunded.

## Unverified

These points could not be confirmed on a primary source or by a live call:

* No request in this package was run against a live Twikey account. Requests and response fields follow the samples in
  the API reference.
* The reference shows the payment link feed as a bare list without includes and as an object with `links` when
  `customer`, `meta` or `time` are sideloaded (this server always sideloads them). It shows the payment link status as
  a bare list, while the official [Python client](https://github.com/twikey/twikey-api-python) reads `Links` there.
  This server accepts all of these shapes.
* The beta host `https://api.beta.twikey.com` comes from Twikey's official Java client, not from the API reference,
  which only names `https://api.twikey.com`.
* The reference lists the payment reference of a payment link as "remittance/ref". This server sends `remittance`.
* The reference does not say whether a feed read with `X-RESUME-AFTER` also moves the stored feed position of the key.
  Treat every feed read as moving it.
* The reference gives no numbers for the per-minute rate limits; it only names the headers
  `X-Rate-Limit-Remaining` and `X-Rate-Limit-Retry-After-Seconds`.
* How to obtain a beta (test) environment is not described in Twikey's public pages.
