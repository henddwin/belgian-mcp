# @belgian-mcp/banqup

An MCP server for [Banqup](https://www.banqup.com/en-be) (formerly Billtobox, by Unifiedpost, now Banqup Group), the
e-invoicing and payment platform many Belgian SMEs and accounting firms use to send and receive invoices over Peppol.
Your AI assistant (Claude, Cursor, ChatGPT connectors and others) can read sales and purchase invoices, see what is
still open and how overdue it is, check whether an invoice was delivered, look up customers and suppliers, and add up
turnover or VAT for a period.

It is **read-only by default**. Write tools (approve, refuse, dispute or resolve a purchase invoice, send a sales
document, record a payment, create a business partner) only appear when you set `BANQUP_ALLOW_WRITE=1`.

> **Official MCP server?** As of December 2026 Banqup does not publish its own MCP server. Apideck offers a hosted
> [banqUP connector](https://www.apideck.com/mcp-server/banqup) behind its unified accounting API. This package talks
> to the Banqup API directly with your own app credentials and runs on your machine.

> **Which Banqup?** This server uses the API of the current Banqup platform, documented at
> <https://docs.btx.banqup.com> (hosts `api.btx.eu.banqup.com` and `api.uat.btx.eu.banqup.com`). Accounts that still
> run on the older Billtobox platform use a different API (the "v4" API, documented at
> <https://v4-api.platform.eu.banqup.com/>), which this server does not cover.

## Tools

| Tool | What it returns | Writes |
| --- | --- | --- |
| `banqup_list_spaces` | The spaces (companies or partner workspaces) the app can access. Use it to check the connection. | |
| `banqup_get_space` | One space with its company details, identifiers, address and VAT registration. | |
| `banqup_list_sales_invoices` | Sales invoices and credit notes by date, customer, number, status or amount, with delivery status. | |
| `banqup_list_purchase_invoices` | Purchase invoices and credit notes by date, supplier, number, status or amount. | |
| `banqup_list_open_receivables` | Unpaid sales invoices, oldest due first, days overdue, totals and ageing buckets (1-30, 31-60, 61-90, 90+). | |
| `banqup_list_open_payables` | Unpaid purchase invoices with the same totals and ageing, and whether each is approved yet. | |
| `banqup_search_documents` | Any document type in any folder (quotes, orders, delivery notes, receipts, statements, drafts), with Banqup's query language. | |
| `banqup_get_document` | One document with parties, totals, VAT per rate, payment means, lines, statuses and matched payments. | |
| `banqup_list_document_files` | The files behind a document: PDF and UBL XML representations and attachments. | |
| `banqup_download_document_file` | One file: XML as text, PDF and other binaries as base64. | |
| `banqup_list_document_payments` | Payments matched to a document (balance offsets) and the confirmed total. | |
| `banqup_summarise_invoices` | Net, VAT and gross for a period, per month, per VAT rate and per customer or supplier. | |
| `banqup_search_business_partners` | Customers and suppliers by name, identifier, country or relation type. | |
| `banqup_get_business_partner` | One partner with identifiers, bank accounts and delivery channels (Peppol, email). | |
| `banqup_lookup_peppol_participant` | Whether a company is registered on Peppol, by Belgian enterprise number or another identifier. | |
| `banqup_list_products` | Products and services with price, VAT rate and unit. | |
| `banqup_list_clients` | For accountants: the clients of a partner space. | |
| `banqup_list_client_documents` | For accountants: the documents in one client's space. | |
| `banqup_approve_document` | Approve a purchase invoice so it can be paid. | yes |
| `banqup_refuse_document` | Refuse a received invoice with a reason code. The supplier can be informed. | yes |
| `banqup_dispute_document` | Put a received invoice in dispute with a reason code. | yes |
| `banqup_resolve_document` | Bring a refused, disputed, approved or cancelled invoice back to status VALIDATED. | yes |
| `banqup_send_document` | Send a validated sales document to the customer over Peppol or email. This reaches a third party. | yes |
| `banqup_mark_document_paid` | Record that an invoice was paid outside Banqup. No money moves. | yes |
| `banqup_create_business_partner` | Create a customer or supplier with identifiers and address. | yes |

Nothing here creates or edits invoices, deletes or cancels documents, or starts a payment. Banqup's payment
initiation API is deliberately left out.

## Get API access (one time)

Banqup uses OAuth 2.0 client credentials. You create an app on the Developer Portal, and an administrator of your
Banqup space allows that app in. The steps follow Banqup's own recipes:
[create app credentials](https://docs.btx.banqup.com/docs/recipes/authentication/manage-app-credentials) and
[grant permissions](https://docs.btx.banqup.com/docs/recipes/authentication/grant-permissions).

1. You need a Banqup account. Registering a company is described in
   [Registering on Banqup](https://support.banqup.com/en/articles/274253-registering-on-banqup).
2. Open the Developer Portal at <https://dev.btx.banqup.com/>, click **Sign In**, then **LOGIN WITH SAML**, then
   **Banqup One**, and follow the prompts.
3. On **My Apps** click **+ NEW APP**. Give it a name and description, request access to the APIs you need and
   save. The requested APIs become enabled once Banqup approves the request. This server calls the documents
   (core and payment), network (core and documents), payments reconciliation, product catalogue and workspace
   (space and partner) APIs; how these are grouped on the portal could not be checked without a portal account
   (**unverified**).
4. Copy the app's **client ID** and **client secret** (the secret is shown once) and note the **app ID**.
5. In Banqup, as a space administrator: click the company name in the top right, then **Settings**, then
   **External applications**, then **Add external app**. Fill in the app name and app ID, choose one or more roles and
   confirm. Choose a role that only reads unless you plan to enable write tools. The role names offered in Banqup
   were not checked (**unverified**).
6. Put the credentials in `.env` (copy `.env.example`):

   ```sh
   cp .env.example .env
   # fill BANQUP_CLIENT_ID and BANQUP_CLIENT_SECRET
   ```

Sandbox: set `BANQUP_API_HOST=api.uat.btx.eu.banqup.com` and use sandbox credentials. Production outside France is
`api.btx.eu.banqup.com` (the default). The hosts are listed in
[Make your first API call](https://docs.btx.banqup.com/docs/api-guides/getting-started/make-api-call).

Accounting firms: to read client spaces, the app also needs the `client_read` permission on each client. Banqup's
recipe [Grant app access to clients](https://docs.btx.banqup.com/docs/recipes/authentication/grant-app-access-clients)
has the app grant this to itself with `POST /workspace/partner/v1/spaces/{partnerSpaceId}/clients/{clientId}/permissions`,
which requires the Client manager role in the partner space. This server does not make that call; do it once with
curl or from the Banqup app.

If a call answers 403, either the API is not enabled for the app on the portal, or the app was not added to the space
(step 5), or its role does not cover the action.

## Run it locally (stdio)

```sh
npm install
npm run build
```

Claude Code:

```sh
claude mcp add banqup -e BANQUP_CLIENT_ID=... -e BANQUP_CLIENT_SECRET=... -- node /path/to/belgian-mcp/packages/banqup/dist/cli.js
```

Claude Desktop or Cursor (`claude_desktop_config.json` / `.cursor/mcp.json`):

```json
{
  "mcpServers": {
    "banqup": {
      "command": "node",
      "args": ["/path/to/belgian-mcp/packages/banqup/dist/cli.js"],
      "env": {
        "BANQUP_CLIENT_ID": "...",
        "BANQUP_CLIENT_SECRET": "...",
        "BANQUP_SPACE_ID": "",
        "BANQUP_ALLOW_WRITE": "0"
      }
    }
  }
}
```

Once published to npm, `npx -y @belgian-mcp/banqup` replaces the `node .../dist/cli.js` path.

If the app can see more than one space, set `BANQUP_SPACE_ID` or let the assistant pass `space_id`
(`banqup_list_spaces` shows the ids). With exactly one space nothing needs to be set.

## Run it remote (streamable HTTP)

```sh
export MCP_ACCESS_KEY=$(openssl rand -hex 32)   # required, the server refuses to start without it
npm run build && npm run start:http             # or: belgian-mcp-banqup http
```

- MCP endpoint: `POST /mcp` with `Authorization: Bearer <MCP_ACCESS_KEY>`, or `POST /mcp/<MCP_ACCESS_KEY>` for clients
  that only take a URL.
- `GET /health` reports liveness.
- There is no token file to keep: the server asks Banqup for a short-lived access token when it needs one.

## Hosted on mcp.vandam.ai

Use `https://mcp.vandam.ai/banqup/mcp` without running anything yourself. Send your own Banqup app credentials as
headers on every request: `X-Banqup-Client-Id` and `X-Banqup-Client-Secret` (required), plus optional
`X-Banqup-Api-Host` (for example the sandbox host) and `X-Banqup-Space-Id`. Nothing is stored. Hosted routes are
read-only: write tools are never registered there.

## Environment

See [`.env.example`](.env.example). Secrets only come from the environment, never from files in the repo.

## What was checked, and what was not

Paths, parameters, request bodies and response fields come from the OpenAPI specifications that Banqup publishes in its
[API Explorer](https://docs.btx.banqup.com/docs/api-explorer-LD/start) (each API page has an Export button; this package
was last checked against the specifications of release 1.0.3318 on 24 December 2026), and from the guides and recipes on
the same site. Every path the server calls appears in those specifications. Status codes come from the
[sales invoice flow](https://docs.btx.banqup.com/docs/api-guides/e-invoicing/sales-invoice-flow) and
[purchase invoice flow](https://docs.btx.banqup.com/docs/api-guides/e-invoicing/purchase-invoice-flow) guides. The test
fixtures in `test/fixtures` are the sample responses from those specifications. The rate limits and the 429 answer
above them (error `RESOURCE_EXHAUSTED`) come from
[API authentication](https://docs.btx.banqup.com/docs/api-resources/api-fundamentals/api-authentication) and
[Error handling](https://docs.btx.banqup.com/docs/api-resources/api-fundamentals/error-handling); the server retries a
429 a few times with a back-off and then returns it. No call was made against a live Banqup
account while building this package, so the points below are marked **unverified**:

- **unverified**: the lifetime of an access token. The getting-started guide says 5 minutes; other pages give none. The
  server reads the expiry from the token itself (`exp` claim) or from `expires_in`, and assumes 5 minutes only when
  neither is present. It also asks for a new token after any 401.
- The `channel` option of `banqup_send_document` sends `connectorOverride` with the connector name (`peppol` or
  `email`) and namespace `com.unifiedpost.btx.connectors`. The shape of `connectorOverride` (name and namespace
  required) is in the specification; the names and namespace are the ones on the connector records in the
  [create business partner recipe](https://docs.btx.banqup.com/docs/recipes/e-invoicing/create-partner-delivery-channel).
  Sending with an override was not tried against a live account.
- Where a 409 on `:send` carries its code (`DOCUMENT_NOT_VALIDATED`, `VALIDATION_IN_PROGRESS`) is not specified
  (**unverified**); the server shows `code` from the top level or from `properties` of the problem detail.
- **unverified**: whether `banqup_lookup_peppol_participant` works for an ordinary business app. Banqup documents the
  endpoint as a partner-level lookup with no space context.
- **unverified**: how long Banqup takes to approve the API access request of a new app, and whether production access
  needs a separate agreement. The current recipe only says the requested APIs are enabled once the request is approved.
- Most document endpoints are labelled "Preview" in the specification, which means their interface can still change.
  Some filters this server uses (`connections[customer].id[in]`, `connections[supplier].id[in]`) are marked deprecated
  in the specification but still listed.

## Development

```sh
npm test        # offline: vitest with a fake Banqup API, no network
npm run build
```

See [AGENTS.md](AGENTS.md) for what an AI agent should know about Banqup's data.

## Licence

MIT. Not affiliated with or endorsed by Banqup Group or Unifiedpost.
