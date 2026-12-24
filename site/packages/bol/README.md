# @belgian-mcp/bol

MCP server for the [bol Retailer API](https://api.bol.com/retailer/public/Retailer-API/index.html). bol is the
largest online marketplace in the Netherlands and Belgium; many Belgian webshops sell there next to their own shop.
This server lets an AI agent answer questions such as "which orders do I still have to ship", "which returns are
waiting", "why is this product offline", "what did bol charge us last month" and "am I meeting bol's service norms",
straight from the seller account.

* **Read-only by default.** Without `BOL_ALLOW_WRITE=1` only the 22 read tools exist, and `src/client.ts` refuses
  every request that is not a `GET` before it leaves the process.
* **Write tools are opt-in.** With `BOL_ALLOW_WRITE=1` six more tools appear (stock, price, on hold, shipment,
  cancellation, return handling). Their descriptions start with "Writes:". They act on the live shop.
* Two transports: stdio (Claude Desktop, Claude Code, Cursor) and streamable HTTP at `/mcp` (remote connectors).
* The access token is requested once and reused until it expires, as bol requires.
* No fallbacks: when bol answers with an error, the tool returns the HTTP status and bol's own message.

See [AGENTS.md](AGENTS.md) for what an agent should know about bol's data before using these tools.

## Tools

Endpoints are from bol's OpenAPI files: [Retailer API v10](https://api.bol.com/retailer/public/redoc/v10/retailer.html),
[Offers API v11](https://api.bol.com/registry/redoc/offers/offers-v11.html) and
[Process Status API v10](https://api.bol.com/registry/redoc/process-status/process-status-v10.html).

### Read

| Tool | What comes back | bol endpoint |
| --- | --- | --- |
| `bol_get_retailer` | The seller account behind the credentials: names, VAT number, rating, reviews. Use first to test the connection. | `GET /retailer/retailers/{retailer-id}` (`current`) |
| `bol_list_orders` | Orders with their items in short form; by default open orders the seller must ship. | `GET /retailer/orders` |
| `bol_get_order` | One order in full: addresses, items, prices including VAT, commission, delivery dates. | `GET /retailer/orders/{order-id}` |
| `bol_list_shipments` | Shipments of the last 3 months, newest first, optionally for one order. | `GET /retailer/shipments` |
| `bol_get_shipment` | One shipment with items, transporter, track and trace code and transport events. | `GET /retailer/shipments/{shipment-id}` |
| `bol_list_returns` | Returns registered by customers, unhandled or handled, with reason and RMA id. | `GET /retailer/returns` |
| `bol_get_return` | One return in full, including the customer's details and processing results. | `GET /retailer/returns/{return-id}` |
| `bol_list_offers` | The seller's offers: price tiers, stock, condition, fulfilment, sale state per country. | `GET /retailer/offers` (v11) |
| `bol_get_offer` | One offer plus bol's reasons when it is not for sale. | `GET /retailer/offers/{offer-id}` and `/not-for-sale-reasons` (v11) |
| `bol_list_inventory` | Stock in bol's own warehouse (FBB / LVB): regular and graded stock per EAN. | `GET /retailer/inventory` |
| `bol_list_replenishments` | Replenishments sent or announced to bol's warehouse. | `GET /retailer/replenishments` |
| `bol_list_invoices` | Invoices bol issued to the seller, by default for the past 4 weeks. | `GET /retailer/invoices` |
| `bol_get_invoice` | One bol invoice in JSON. | `GET /retailer/invoices/{invoice-id}` |
| `bol_get_invoice_specification` | The transactions behind one bol invoice. | `GET /retailer/invoices/{invoice-id}/specification` |
| `bol_get_performance_indicators` | bol's weekly service scores against the norm. One call per indicator. | `GET /retailer/insights/performance/indicator` |
| `bol_get_offer_insights` | Product page visits or buy box percentage for one offer over time, per country. | `GET /retailer/insights/offer` |
| `bol_get_sales_forecast` | bol's platform-wide sales forecast for one offer for the coming weeks. | `GET /retailer/insights/sales-forecast` |
| `bol_get_search_terms` | Search volume on bol for a term over time, per country, with related terms. | `GET /retailer/insights/search-terms` |
| `bol_get_commission` | What bol charges for one unit of an EAN at a given price, with reductions. | `GET /retailer/commission/{ean}` |
| `bol_list_competing_offers` | All sellers' offers for one EAN with price, country and the best offer. | `GET /retailer/products/{ean}/offers` |
| `bol_get_product_ratings` | Customer ratings of a product per star value, plus a calculated total and average. | `GET /retailer/products/{ean}/ratings` |
| `bol_get_process_status` | The state of a change bol processes in the background. | `GET /shared/process-status/{process-status-id}` |

### Write (only with `BOL_ALLOW_WRITE=1`)

| Tool | What it changes | bol endpoint |
| --- | --- | --- |
| `bol_update_offer_stock` | Writes: sets the seller's own stock amount on one offer. Live at once. | `PATCH /retailer/offers/{offer-id}` (v11) |
| `bol_update_offer_price` | Writes: replaces the price tiers of one offer (EUR including VAT). Live at once. | `PATCH /retailer/offers/{offer-id}` (v11) |
| `bol_set_offer_on_hold` | Writes: pauses one offer or offers it for sale again. | `PATCH /retailer/offers/{offer-id}` (v11) |
| `bol_create_shipment` | Writes: confirms that order items were shipped; bol informs the customer. Cannot be undone here. | `POST /retailer/shipments` |
| `bol_cancel_order_item` | Writes: cancels one order item with a reason code. Cannot be undone. | `PUT /retailer/orders/cancellation` |
| `bol_handle_return` | Writes: records how a returned item was handled, which can lead to a refund by bol. | `PUT /retailer/returns/{rma-id}` |

The three offer tools answer with the offer as it is after the change (the server reads it back). The other three
answer with a process status; follow it with `bol_get_process_status`.

Not wrapped in this version: creating and deleting offers, product content, shipping labels, creating
replenishments, promotions, subscriptions (webhooks), the advertising API, and uploading invoices for shipments.

## What is not verified

Everything above was built from bol's published OpenAPI files and documentation pages on 15 December 2026, and every
path, method, query parameter, request body field and enum was checked again against the same files (Retailer API
v10, Offers API 11.5.1, Shared API v10) and the live rate limit list on 24 December 2026. No call was made against a
real seller account, so the following is **unverified**:

* **Invoice answers.** bol's OpenAPI file describes the three invoice answers only as an opaque string. The tools
  pass bol's JSON through unchanged; the field names inside are not documented there and were not checked.
* **Demo mode for offers and process status.** bol documents the demo environment at `/retailer-demo`. Its rate
  limit list also names `/shared-demo`. Whether the v11 offer endpoints and the process status endpoint answer in
  the demo environment was not tested.
* **Empty lists.** The tools treat a missing list key as an empty list. That bol leaves the key out when there is
  nothing to return is an assumption.
* **Offer page size.** The Offers API v11 definition gives `page-size` a minimum of 1 on the parameter and 25 on
  its `PageSize` schema. The tool accepts 25 to 100, which satisfies both.
* **PATCH on pricing.** The Offers API v11 definition has one `pricing.bundlePrices` array on the update request.
  That a PATCH replaces all price tiers (and does not merge them) follows from the shape and was not tested.

## Get API access (client ID and secret)

You need a bol seller account ("verkopen via bol"). Anyone with a seller account can create credentials; there is
no partner programme or approval step for connecting your own account. bol's own guides:
[Authentication](https://api.bol.com/retailer/public/Retailer-API/authentication.html) and
[Creating API credentials for the Retailer API](https://api.bol.com/retailer/public/Retailer-API/credentials_for_retailer_api.html).

1. Log in to the seller dashboard at <https://www.bol.com/sdd>.
2. Open your account profile and click **Instellingen**. In the navigation pane go to **Diensten** and click
   **API instellingen**.
3. Fill in the **technical contact** details and save. bol does not give API access without them, and uses them to
   reach you when your API use causes problems.
4. In the section **Client credentials voor de Retailer API** click **Aanmaken**, give the credentials a name
   (for example "Belgian MCP") and click **Aanmaken** again.
5. The new **Client ID** appears in the list. Click **Toon secret** below it to see the **Client secret**.
6. Put them in `BOL_CLIENT_ID` and `BOL_CLIENT_SECRET`. Treat the secret like a password. You can delete the
   credentials on the same screen at any time.

To try the server without touching your shop, set `BOL_DEMO=1`. The server then calls bol's
[demo environment](https://api.bol.com/retailer/public/Retailer-API/demo/demo.html), which uses the same login but
answers with fixed sample data and only for the exact requests bol documents there.

## Environment

All variables are listed in [.env.example](.env.example).

| Variable | Needed | Meaning |
| --- | --- | --- |
| `BOL_CLIENT_ID` | yes | Client ID of the Retailer API credentials |
| `BOL_CLIENT_SECRET` | yes | Client secret of the same credentials |
| `BOL_ALLOW_WRITE` | no | `1` adds the six write tools. Anything else keeps the server read-only. |
| `BOL_DEMO` | no | `1` calls bol's demo environment instead of the live account |
| `BOL_API_BASE` | no | Override of the API host (default `https://api.bol.com`) |
| `BOL_TOKEN_URL` | no | Override of the token endpoint (default `https://login.bol.com/token`) |
| `MCP_ACCESS_KEY` | HTTP only | Shared secret, min 16 characters (`openssl rand -hex 32`) |
| `PORT` | HTTP only | Default 3000 |

## Run it locally

```bash
cd packages/bol
npm install
npm run build
npm test          # offline, fixtures from bol's documented examples, no network
```

### Claude Desktop

In `claude_desktop_config.json` (Settings > Developer > Edit Config):

```json
{
  "mcpServers": {
    "bol": {
      "command": "node",
      "args": ["/ABSOLUTE/PATH/belgian-mcp/packages/bol/dist/stdio.js"],
      "env": {
        "BOL_CLIENT_ID": "your-client-id",
        "BOL_CLIENT_SECRET": "your-client-secret"
      }
    }
  }
}
```

Once the package is published to npm you can use `"command": "npx", "args": ["-y", "@belgian-mcp/bol"]` instead.

### Claude Code

```bash
claude mcp add bol \
  -e BOL_CLIENT_ID=your-client-id \
  -e BOL_CLIENT_SECRET=your-client-secret \
  -- node /ABSOLUTE/PATH/belgian-mcp/packages/bol/dist/stdio.js
```

## Run it remote

HTTP mode serves streamable HTTP (stateless, JSON responses) at:

* `POST /mcp` with `Authorization: Bearer <MCP_ACCESS_KEY>`, or
* `POST /mcp/<MCP_ACCESS_KEY>` for clients that only accept a URL (for example a claude.ai custom connector).

It refuses to start without `MCP_ACCESS_KEY`. `GET /health` reports whether bol and the key are configured, whether
writes and demo mode are on, without revealing any secret.

### Any Node host (Railway, Fly.io, Render, a VM, Docker)

```bash
npm install && npm run build
BOL_CLIENT_ID=... BOL_CLIENT_SECRET=... MCP_ACCESS_KEY=$(openssl rand -hex 32) PORT=3000 npm start
```

Put it behind HTTPS. Then add `https://your-host/mcp/<MCP_ACCESS_KEY>` as a custom connector in Claude.

### Vercel

`vercel.json` and `api/index.js` are included: Vercel runs `npm run build` and serves the Express app from
`dist/http.js` as one function (region `fra1`, close to Belgium).

1. Import the repository in Vercel and set **Root Directory** to `packages/bol`.
2. Add the environment variables `BOL_CLIENT_ID`, `BOL_CLIENT_SECRET` and `MCP_ACCESS_KEY`.
3. Deploy, then open `https://<project>.vercel.app/health`: `bol_configured` and `mcp_access_key_configured`
   should both be `true`.
4. Connector URL: `https://<project>.vercel.app/mcp/<MCP_ACCESS_KEY>`.

On Vercel the server cannot refuse to boot, so without `MCP_ACCESS_KEY` every `/mcp` request answers 401.

bol asks sellers not to request a new token for every call and blocks IP addresses that do. On a serverless host
each cold start requests one token (valid for about 5 minutes); that stays far below normal use, but do not put a
health check on `/mcp` that fires every few seconds.

## Hosted on mcp.vandam.ai

Use `https://mcp.vandam.ai/bol/mcp` without running anything yourself. Send your own bol Retailer API credentials as headers on every request:

- `X-Bol-Client-Id`: your client ID
- `X-Bol-Client-Secret`: your client secret
- `X-Bol-Demo: 1` (optional): call bol's demo environment

Nothing is stored. Hosted routes are read-only: the write tools are never registered there, whatever you send.

## Security notes

* The client secret and the access token never appear in tool output or in `/health`; tests check this.
* Order, shipment and return answers contain personal data of buyers (name, address, a scrambled email address,
  sometimes a phone number). Anyone with the MCP URL or bearer token can read it. Keep `MCP_ACCESS_KEY` secret,
  rotate it if it leaks, and remember your duties under the GDPR and bol's terms when you pass this data to an
  AI model.
* Turn on `BOL_ALLOW_WRITE=1` only where you want an agent to change the live shop. A wrong price or a wrong
  shipment confirmation reaches customers at once.
* Identifiers from tool input are validated and URL-encoded before they go into a request path.
