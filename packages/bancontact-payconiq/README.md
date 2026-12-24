# @belgian-mcp/bancontact-payconiq

MCP server for the **Bancontact Pro** merchant API, the API that was called *Payconiq by Bancontact* until the Payconiq
brand was retired in Belgium in 2026. It covers mobile QR payments that customers pay with the Bancontact Pay app, a
banking app or Wero. It lets an AI agent answer questions like "did this customer pay", "how much came in through the QR
code yesterday" or "which payments are inside this payout on the bank statement".

* **Read-only by default.** Tools that create, cancel, acknowledge or refund payments only exist when
  `BANCONTACT_PAYCONIQ_ALLOW_WRITE=1`. On top of that, `src/client.ts` holds a table of the only API operations the
  server can call, and refuses the writing ones before a request leaves the process when the flag is off.
* Production host `merchant.api.bancontact.net` by default, test host with `BANCONTACT_PAYCONIQ_ENV=preprod`.
* Two transports: stdio (Claude Desktop, Claude Code, Cursor) and streamable HTTP at `/mcp` (remote connectors).
* No fallbacks: an error from Bancontact is returned as an error, with the HTTP status, Bancontact's error code and
  message, and the `traceId` their support asks for.

The slug keeps the name most Belgian merchants still use. The vendor's own name is now Bancontact Pro; the API paths
are still `/v3/...` and the signature claims still use `payconiq.com` names.

See [AGENTS.md](AGENTS.md) for what an agent should know about this data before using the tools.

## Tools

All amounts go in and come out as whole euro cents (`amountCents`); results also carry `amountEur`.

| Tool | What comes back | API call | Auth |
| --- | --- | --- | --- |
| `bancontact_payconiq_get_connection_status` | Whether the key works, environment, merchant and profile, whether writes and signed requests are set up. Use first. | `POST /v3/payments/search` (size 1) | API key |
| `bancontact_payconiq_get_payment` | One payment: status, amount, reference, timestamps, payer first name and masked IBAN, QR and deeplink. | `GET /v3/payments/{id}` | API key |
| `bancontact_payconiq_search_payments` | One page of payments, newest first, filtered by period, status and reference. | `POST /v3/payments/search` | API key |
| `bancontact_payconiq_summarize_payments` | Totals for a period: count and amount per status, amount collected, breakdown per Belgian day. | `POST /v3/payments/search` (pages of 100) | API key |
| `bancontact_payconiq_check_reference_paid` | Whether an invoice or order reference has a succeeded payment, with every attempt. | `POST /v3/payments/search` | API key |
| `bancontact_payconiq_get_refund_iban` | The payer's full IBAN, for a manual refund by bank transfer. Moves no money. | `GET /v3/payments/{id}/debtor/refundIban` | API key |
| `bancontact_payconiq_build_qr_link` | Payment link and QR image link for an invoice, receipt or top-up. | none (built locally) | none |
| `bancontact_payconiq_list_payouts` | Payouts to the merchant's bank account on one date, with totals. | `GET /v3/reconciliation/payouts` | JWS |
| `bancontact_payconiq_list_payout_payments` | Payments inside a payout or a date range of up to 30 days. | `GET /v3/reconciliation/payments` | JWS |
| `bancontact_payconiq_list_payout_refunds` | Refunds deducted from a payout or in a date range. | `GET /v3/reconciliation/refunds` | JWS |
| `bancontact_payconiq_get_refund` | Status and amount of one refund. | `GET /v3/payments/{payment-id}/refunds/{refund-id}` | JWS |

Only with `BANCONTACT_PAYCONIQ_ALLOW_WRITE=1`:

| Tool | What it does | API call | Auth |
| --- | --- | --- | --- |
| `bancontact_payconiq_create_payment` | Writes: creates a payment request and returns its QR code, deeplink and expiry. The customer pays real money. | `POST /v3/payments` | API key |
| `bancontact_payconiq_create_pos_payment` | Writes: sends an amount to a static QR sticker at one till. | `POST /v3/payments/pos` | API key |
| `bancontact_payconiq_cancel_payment` | Writes: cancels a payment request that is still pending. | `DELETE /v3/payments/{id}` | API key |
| `bancontact_payconiq_acknowledge_payment` | Writes: accepts a payment waiting for merchant acknowledgement (void flow); it is then paid out. | `POST /v3/payments/{id}/acknowledge` | API key |
| `bancontact_payconiq_create_refund` | Writes: sends money back to the customer for a succeeded payment. Cannot be undone. | `POST /v3/payments/{payment-id}/refunds` | JWS |

Sources: [Payment V3 API 3.6.5](https://docs.bancontactpro.com/apis/merchant-payment.openapi),
[Payment Refund Service API 3.0.3](https://docs.bancontactpro.com/apis/refund-public.openapi),
[Merchant Reconciliation API 3.0.1](https://docs.bancontactpro.com/apis/merchant-reconciliation.openapi) and the
guides on the [Bancontact Pro Developer Portal](https://docs.bancontactpro.com) (the old address `docs.payconiq.be`
redirects there). All were read in December 2026.

## What is verified and what is not

Every path, query parameter, header, request field and response field in this server comes from the three OpenAPI
documents above. The tests run against synthetic responses built from those schemas. Nobody has run this server
against a live Bancontact Pro account yet, so the following points are **unverified**:

* **Signed requests (JWS).** The refund and reconciliation specifications describe the `Signature` header (detached
  ES256 signature, the header claims, the issuer). They do not say what the signed payload is for a GET request that has
  no body (this server signs an empty payload), nor whether the `path` claim includes the query string (this server
  sends the path without it). The four JWS tools are built to the letter of the specification but **unverified**
  against the live API.
* **API key next to the signature.** The specifications list only the signature for the refund and reconciliation
  endpoints, so this server sends no `Authorization` header on those calls. **Unverified** against the live API.
* **Search period.** The specification does not state a maximum period for `POST /v3/payments/search` or how far back
  payments stay searchable. **Unverified**; an error from the API is passed through.
* **Rate limits.** The documentation says HTTP 429 exists and that a client should wait and retry. It publishes no
  numbers. This server does not retry by itself; it reports the 429 and the `Retry-After` value when Bancontact sends one.
* **Where the key sits in the portal.** The menu names in the steps below come from Bancontact's public help pages,
  which describe two different places. The portal itself was not opened while writing this.
* **Product availability.** The Invoice and Online Sales guides on the developer portal say those products are no longer
  offered directly by Bancontact. Whether existing contracts keep working unchanged is **unverified**; the API
  specification itself still lists every field this server uses.
* **Signature on payment calls.** Since Payment V3 API 3.6.4 the specification lists a JWS `Signature` header as an
  alternative to the API key for the payment endpoints. This server uses the API key there and does not sign payment
  calls.
* **Fixed QR links.** The guide on the URL change says links must use `pay.bancontact.net` since 11 May 2026, and the
  On a Receipt guide shows that host. The Invoice and Top Up guides still show `payconiq.com` in their samples. This
  server builds `pay.bancontact.net` links.

## Get API access

You need a Bancontact Pro contract with an **integrated** product (On a Display, On a Receipt, Static QR, Top Up, or an
existing Online Sales or Invoice product; the developer portal says those two are no longer offered directly). The sticker and the Bancontact Pro app without integration have no API key
([What is an API key](https://www.bancontact.com/en/faq/what-is-an-api-key-and-what-should-i-do-with-it)).

1. If you are not a Bancontact Pro merchant yet, request a contract through
   [bancontact.com, Bancontact Pro](https://www.bancontact.com/en/professional/what-is-bancontact-pro). The
   [integrated solution page](https://www.bancontact.com/en/professional/start/integrated-solution) explains the steps.
2. Log in to the [Bancontact Pro portal](https://portal.bancontactpro.com).
3. Find the API key of the product you want to read. Bancontact's help pages name two places: the **Settings** section
   (API key and company ID), or **Shops and products**, then **API key management**, then **Show API key** for the
   product. Each product has its own key, and a key only sees the payments of that product
   ([Getting Started](https://docs.bancontactpro.com/guides/general/gettingstarted052025v4)).
4. Put the key in `BANCONTACT_PAYCONIQ_API_KEY`. Treat it like a password: with write tools on, it can create
   payment requests in your name.
5. Optional: note the **payment profile ID** (PPID) of the product and your **merchant ID**, and set
   `BANCONTACT_PAYCONIQ_PROFILE_ID` and `BANCONTACT_PAYCONIQ_MERCHANT_ID`.

### A test account (pre-production)

Mail `devsupport@bancontact.com` with your company name, merchant ID, a contact person and the integration type. They
create a pre-production product and send its PPID and API key; this can take up to two weeks
([Getting Started](https://docs.bancontactpro.com/guides/general/gettingstarted052025v4)). Then set
`BANCONTACT_PAYCONIQ_ENV=preprod`. Test payments are confirmed with the pre-production build of the Bancontact Pay app
and the test cards listed in that guide; no real money moves.

### Signed requests for payouts and refunds (optional)

The payout tools and the refund tools do not work with the API key alone. They need a JSON Web Signature
([Refunds guide](https://docs.bancontactpro.com/guides/general/refunds052025),
[Reconciliation guide](https://docs.bancontactpro.com/guides/general/reconciliation052025)):

1. Create an EC P-256 key pair: `openssl ecparam -name prime256v1 -genkey -noout | openssl pkcs8 -topk8 -nocrypt -out bancontact-jws.pem`.
2. Publish the public key as a JWKS document on an HTTPS address you control, with a key ID (`kid`) of your choice.
3. Ask your account manager or `devsupport@bancontact.com` to activate the refund API and the reconciliation API for
   your product and give them the JWKS address.
4. Set `BANCONTACT_PAYCONIQ_JWS_PRIVATE_KEY` (the PEM), `BANCONTACT_PAYCONIQ_JWS_KID`,
   `BANCONTACT_PAYCONIQ_PROFILE_ID` and, for payouts, `BANCONTACT_PAYCONIQ_MERCHANT_ID`.

Without these the tools return an error that names the missing variables. Everything else keeps working.

## Environment

All variables are listed in [.env.example](.env.example).

| Variable | Needed | Meaning |
| --- | --- | --- |
| `BANCONTACT_PAYCONIQ_API_KEY` | yes | API key of one Bancontact Pro product |
| `BANCONTACT_PAYCONIQ_ENV` | no | `prod` (default) or `preprod` |
| `BANCONTACT_PAYCONIQ_BASE_URL` | no | Full override of the API address (https only) |
| `BANCONTACT_PAYCONIQ_ALLOW_WRITE` | no | `1` adds the five write tools. Any other value keeps the server read-only |
| `BANCONTACT_PAYCONIQ_PROFILE_ID` | no | Payment profile ID (PPID): default for QR links, subject of signed requests |
| `BANCONTACT_PAYCONIQ_MERCHANT_ID` | payouts | Merchant ID: issuer of signed reconciliation requests |
| `BANCONTACT_PAYCONIQ_JWS_KID` | payouts, refunds | Key ID of your signing key in your JWKS |
| `BANCONTACT_PAYCONIQ_JWS_PRIVATE_KEY` | payouts, refunds | EC P-256 private key in PEM (one line with `\n` is accepted) |
| `MCP_ACCESS_KEY` | HTTP only | Shared secret, min 16 characters (`openssl rand -hex 32`) |
| `PORT` | HTTP only | Default 3000 |

## Run it locally

```bash
cd packages/bancontact-payconiq
npm install
npm run build
npm test          # offline, synthetic responses built from the documented schemas, no network
```

### Claude Desktop

In `claude_desktop_config.json` (Settings > Developer > Edit Config):

```json
{
  "mcpServers": {
    "bancontact-payconiq": {
      "command": "node",
      "args": ["/ABSOLUTE/PATH/belgian-mcp/packages/bancontact-payconiq/dist/stdio.js"],
      "env": {
        "BANCONTACT_PAYCONIQ_API_KEY": "your-api-key",
        "BANCONTACT_PAYCONIQ_ENV": "prod"
      }
    }
  }
}
```

Once the package is published to npm you can use `"command": "npx", "args": ["-y", "@belgian-mcp/bancontact-payconiq"]` instead.

### Claude Code

```bash
claude mcp add bancontact-payconiq \
  -e BANCONTACT_PAYCONIQ_API_KEY=your-api-key \
  -e BANCONTACT_PAYCONIQ_ENV=prod \
  -- node /ABSOLUTE/PATH/belgian-mcp/packages/bancontact-payconiq/dist/stdio.js
```

## Run it remote

HTTP mode serves streamable HTTP (stateless, JSON responses) at:

* `POST /mcp` with `Authorization: Bearer <MCP_ACCESS_KEY>`, or
* `POST /mcp/<MCP_ACCESS_KEY>` for clients that only accept a URL (for example a claude.ai custom connector).

It refuses to start without `MCP_ACCESS_KEY`. `GET /health` reports whether the API key, signed requests and write
tools are configured, without revealing any secret.

### Any Node host (Railway, Fly.io, Render, a VM, Docker)

```bash
npm install && npm run build
BANCONTACT_PAYCONIQ_API_KEY=... MCP_ACCESS_KEY=$(openssl rand -hex 32) PORT=3000 npm start
```

Put it behind HTTPS. Then add `https://your-host/mcp/<MCP_ACCESS_KEY>` as a custom connector in Claude.

### Vercel

`vercel.json` and `api/index.js` are included: Vercel runs `npm run build` and serves the Express app from
`dist/http.js` as one function (region `fra1`, close to Belgium).

1. Import the repository in Vercel and set **Root Directory** to `packages/bancontact-payconiq`.
2. Add the environment variables `BANCONTACT_PAYCONIQ_API_KEY` and `MCP_ACCESS_KEY` (and the optional ones you use).
3. Deploy, then open `https://<project>.vercel.app/health`: `bancontact_configured` and `mcp_access_key_configured`
   should both be `true`.
4. Connector URL: `https://<project>.vercel.app/mcp/<MCP_ACCESS_KEY>`.

On Vercel the server cannot refuse to boot, so without `MCP_ACCESS_KEY` every `/mcp` request answers 401.

## Hosted on mcp.vandam.ai

Use `https://mcp.vandam.ai/bancontact-payconiq/mcp` without running anything yourself. Send your own credentials as headers on every request; nothing is stored:

- `X-Bancontact-Payconiq-Api-Key` (required)
- `X-Bancontact-Payconiq-Env` (`prod` or `preprod`, default `prod`)
- For payouts and refunds: `X-Bancontact-Payconiq-Profile-Id`, `X-Bancontact-Payconiq-Merchant-Id`, `X-Bancontact-Payconiq-Jws-Kid` and `X-Bancontact-Payconiq-Jws-Private-Key` (PEM on one line with `\n`)

Hosted routes are read-only: the write tools are never registered there, whatever you send.

## Security notes

* The API key and the private key never appear in tool output or in `/health`; tests check this.
* Anyone with the MCP URL (or bearer token) can read the product's payments, including payer first names, masked IBANs
  and, through `bancontact_payconiq_get_refund_iban`, full payer IBANs. That is personal data under the GDPR. Keep
  `MCP_ACCESS_KEY` secret and rotate it if it leaks.
* Leave `BANCONTACT_PAYCONIQ_ALLOW_WRITE` empty unless an operator really wants an agent to create payment requests or
  refunds. With it on, keep your client's confirmation prompts for write tools enabled.
* This server does not receive Bancontact's callbacks (webhooks). It reads the status by polling the API.
