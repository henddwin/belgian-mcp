# @belgian-mcp/channable

MCP server for [Channable](https://www.channable.com), the feed and marketplace tool many Belgian and Dutch webshops
use to list products on bol, Amazon, Zalando and other marketplaces and to bring the orders back into their shop. It
lets an AI agent answer questions like "which bol orders are not shipped yet", "which returns are still new" or "what
did marketplace commission cost us this month", straight from Channable's order connection API.

* **Read-only by default.** Without extra settings the server only exposes lookup tools, and `src/client.ts` refuses
  every request that is not a GET before it leaves the process.
* **Write tools are opt-in** with `CHANNABLE_ALLOW_WRITE=1`. Their descriptions start with "Writes:".
* Two transports: stdio (Claude Desktop, Claude Code, Cursor) and streamable HTTP at `/mcp` (remote connectors).
* Not supported: product feeds and feed rules (the public API covers order connections only), anonymised order and
  return lists, test orders and test returns, the manual order and manual return calls, return status updates (they
  decide whether the buyer gets money back), order attachments (invoice upload and download), the deprecated v1 order
  list and the deprecated `POST /offers`.

There is no official Channable MCP server: Channable's API reference and help centre do not mention one (checked 24
December 2026). Hosted third-party servers exist (UsefulAPI, Truto, Vinkius, Runbear); they are closed services that
hold your token. This one is open source, runs on your machine or read-only on mcp.vandam.ai, and stores nothing.

See [AGENTS.md](AGENTS.md) for what an agent should know about Channable's data before using these tools.

Everything was built from the official [Channable order connection API reference](https://api.channable.com/v1/docs)
and its OpenAPI document (`https://api.channable.com/v1/openapi`), read on 24 December 2026 and checked again
endpoint by endpoint against the OpenAPI document the same day. It was not run against a live account; see
[Unverified](#unverified).

## Tools

### Read tools (always available)

| Tool | What comes back | Call |
| --- | --- | --- |
| `channable_check_connection` | Order count and error count of one order page, whether writes are on | `GET /v2/companies/{c}/projects/{p}/orders?limit=1` |
| `channable_list_orders` | Orders newest first, by status, dates, errors or search, with addresses, products and prices | `GET /v2/companies/{c}/projects/{p}/orders` |
| `channable_get_order` | One order with item ids, fulfillments and its events log | `GET /v2/companies/{c}/projects/{p}/orders/{order_id}` |
| `channable_list_returns` | Returns by status or date, with item, reason, customer and the project's order connections | `GET /v1/companies/{c}/projects/{p}/returns` |
| `channable_get_return` | One return | `GET /v1/companies/{c}/projects/{p}/returns/{return_id}` |
| `channable_list_stock_updates` | Stock updates (offers) posted: item id, gtin, stock, when | `GET /v1/companies/{c}/projects/{p}/offers` |
| `channable_get_order_statistics` | Orders, products, revenue, shipping and commission per order connection, plus totals | `GET /v1/companies/{c}/projects/{p}/statistics/orders` |
| `channable_list_transporters` | All standard transporter codes, or the transporters one marketplace accepts | `GET /v1/transporters/all`, `GET /v1/transporters/channel/{channel}` |

### Write tools (only with `CHANNABLE_ALLOW_WRITE=1`)

| Tool | What it does | Call |
| --- | --- | --- |
| `channable_ship_order` | Writes: marks an order or some items as shipped with transporter and tracking code; sent on to the marketplace | `POST /v1/companies/{c}/projects/{p}/orders/{order_id}/shipment` |
| `channable_cancel_order` | Writes: cancels an order or some items as the seller; cannot be undone | `POST /v1/companies/{c}/projects/{p}/orders/{order_id}/cancel` |
| `channable_update_stock` | Writes: pushes absolute stock values for up to 50 items to every marketplace of the project | `POST /v1/companies/{c}/projects/{p}/stock_updates` |

## Get API access

From the [API reference, "Getting started"](https://api.channable.com/v1/docs) and the help centre article
[Using the Channable API for an order connection](https://helpcenter.channable.com/list-advertise/orders/get-started-with-orders/using-the-channable-api-for-an-order-connection)
(both read 24 December 2026):

1. Your Channable subscription needs the order-sync add-on, and you need owner access to the company: only owners can
   generate a token.
2. In [app.channable.com](https://app.channable.com), open the company menu, then Company settings > Channable API.
   The page shows your company id; click Generate token and copy it. Channable does not store tokens, they expire after
   one year, and two can be valid at the same time.
3. For each project you want to read, open the project's Settings and copy the Project id.
4. To test without touching real marketplaces, add a "Channable Sandbox" connection (Company settings > Connections)
   and an order connection between "Channable API" and "Channable Sandbox" in the project; the reference describes how
   to send test orders and returns there.
5. Put the token in `CHANNABLE_API_TOKEN`, the company id in `CHANNABLE_COMPANY_ID` and, optionally, a default project
   id in `CHANNABLE_PROJECT_ID`.

## Environment

All variables are listed in [.env.example](.env.example).

| Variable | Needed | Meaning |
| --- | --- | --- |
| `CHANNABLE_API_TOKEN` | yes | Company API token from Company settings > Channable API |
| `CHANNABLE_COMPANY_ID` | yes | Company id, shown on the same page |
| `CHANNABLE_PROJECT_ID` | no | Default project id; every project tool also takes `project_id` |
| `CHANNABLE_ALLOW_WRITE` | no | `1` adds the write tools. Default off. |
| `MCP_ACCESS_KEY` | HTTP only | Shared secret, min 16 characters (`openssl rand -hex 32`) |
| `PORT` | HTTP only | Default 3000 |

There is no URL variable: the server only calls `https://api.channable.com`.

## Run it locally

```bash
cd packages/channable
npm install
npm run build
npm test          # offline, documented sample responses, no network
```

### Claude Desktop

In `claude_desktop_config.json` (Settings > Developer > Edit Config):

```json
{
  "mcpServers": {
    "channable": {
      "command": "node",
      "args": ["/ABSOLUTE/PATH/belgian-mcp/packages/channable/dist/stdio.js"],
      "env": { "CHANNABLE_API_TOKEN": "your-token", "CHANNABLE_COMPANY_ID": "your-company-id", "CHANNABLE_PROJECT_ID": "your-project-id" }
    }
  }
}
```

### Claude Code

```bash
claude mcp add channable \
  -e CHANNABLE_API_TOKEN=your-token -e CHANNABLE_COMPANY_ID=your-company-id -e CHANNABLE_PROJECT_ID=your-project-id \
  -- node /ABSOLUTE/PATH/belgian-mcp/packages/channable/dist/stdio.js
```

## Run it remote

HTTP mode serves streamable HTTP (stateless, JSON responses) at `POST /mcp` with
`Authorization: Bearer <MCP_ACCESS_KEY>`, or `POST /mcp/<MCP_ACCESS_KEY>` for clients that only accept a URL. It
refuses to start without `MCP_ACCESS_KEY`. `GET /health` reports what is configured without revealing any secret.

```bash
npm install && npm run build
CHANNABLE_API_TOKEN=... CHANNABLE_COMPANY_ID=... MCP_ACCESS_KEY=$(openssl rand -hex 32) PORT=3000 npm start
```

Put it behind HTTPS, then add `https://your-host/mcp/<MCP_ACCESS_KEY>` as a custom connector in Claude.

## Hosted on mcp.vandam.ai

URL: `https://mcp.vandam.ai/channable/mcp`. Send your own credentials as headers on every request:
`X-Channable-Api-Token` and `X-Channable-Company-Id` (required) and `X-Channable-Project-Id` (optional). Nothing is
stored. Hosted routes are read-only: write tools are never offered there.

## Errors

When Channable answers with an error, the tool returns it as is: the HTTP status, Channable's `message` (or the
flattened `detail` list of a 422 validation error), and a hint for 401, 403 and 429. There is no cached, empty or
partial answer in place of an error.

## Security notes

* The token is sent only in the `Authorization` header, never in a URL, a tool result or `/health`. Tests check this.
* Company and project ids must be numbers, so a value cannot change the request path.
* The token gives access to the whole company, including buyers' names and addresses. Anyone with the MCP URL can read
  them. Keep `MCP_ACCESS_KEY` secret and rotate it if it leaks.
* Rate limits are per company (4 requests per second, burst 200), so this server shares the budget with your shop's
  own Channable integration.
* Turn on `CHANNABLE_ALLOW_WRITE` only where a person confirms each write.

## Unverified

* No request in this package was run against a live account or the Channable Sandbox. Requests and response fields
  follow the OpenAPI document and its examples.
* The reference examples suggest `total` in list answers is the number of results in that answer, not the grand
  total; the server therefore only offers a `next_offset` when a page is full.
* Whether the transporter endpoints (`/v1/transporters/...`) need the token is not stated; the server sends it anyway.
* The 2022 Channable blog post said API integrations need the Standard plan or higher; the current help centre only
  names the order-sync add-on and owner access. Which plans can buy that add-on today was not confirmed.
* The reference says to contact Channable support to set up live order connections after sandbox testing; whether
  that step is needed for reading orders from connections that already exist (for example a shop platform
  connection) was not confirmed.
* `Retry-After` on a 429 is not documented; the hint uses it only when it is present.
* Whether `products[].price` on an order is per unit or per line: the schema gives no description and the only
  example has quantity 1.
