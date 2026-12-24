# @belgian-mcp/lightspeed

An MCP server for [Lightspeed Restaurant K-Series](https://www.lightspeedhq.com/be/), the restaurant point-of-sale system
that Lightspeed sells to Belgian hospitality businesses (it is the successor of iKentoo 2.0). Your AI assistant (Claude, Cursor, ChatGPT connectors and others)
can read the takings of a business day or a period with VAT per rate, turnover per accounting group and payments per
method, look at individual receipts, rank best sellers, read card processing fees, and look up items and prices.

It is **read-only by default**. The two write tools (create an item, update an item) only appear when you set
`LIGHTSPEED_ALLOW_WRITE=1`.

> **Which Lightspeed product?** Lightspeed sells several POS systems with separate APIs. This server covers
> **Restaurant K-Series**, the hospitality product Lightspeed sells in Belgium today. It does not cover the older
> Restaurant L-Series, Retail X-Series or R-Series, or eCom C-Series.

> **Official MCP server?** As of December 2026 Lightspeed does not publish its own MCP server for K-Series. Hosted
> third-party connectors are advertised (for example by Truto, Unified.to and Vinkius; their own pages, not checked further). This server runs on your own machine with
> the API client Lightspeed issued to your business.

## What a merchant can and cannot reach

Lightspeed states that API access is "reserved for Lightspeed partners and approved merchants"
([introduction](https://api-portal.lsk.lightspeed.app/quick-start/intro)). A merchant's own integration is called a
custom integration. According to the [custom integrations page](https://api-portal.lsk.lightspeed.app/quick-start/custom-integrations):

- it is a paid add-on, requested through your Lightspeed Account Manager;
- you get one API client per business account, for production, by email; provisioning can take up to 48 hours;
- it gives access to the **Financial API** and the **Items API**;
- the scopes `orders-api`, `propertymanagement` and reservations are **not** available to custom integrations, and
  neither are webhooks.

That is why this server has no tools for menus, open tables, orders, payments or reservations: a merchant cannot be
granted those scopes. They are for approved partners (online ordering, reservation and hotel platforms).

## Tools

| Tool | What it returns | Scope | Writes |
| --- | --- | --- | --- |
| `lightspeed_list_businesses` | Businesses and business locations the login can see, the environment and the granted scopes. Use it to check the connection. | financial-api | |
| `lightspeed_get_day_summary` | One business day: turnover incl. and excl. VAT, VAT per rate, per accounting group, payments per method, tips, cash rounding, covers. | financial-api | |
| `lightspeed_get_sales_summary` | The same for a period of up to 62 days, with one line per day. | financial-api | |
| `lightspeed_list_top_items` | Items sold in a day or period with quantity and turnover, sorted by turnover or quantity. | financial-api | |
| `lightspeed_list_sales` | Receipts of a business day or a time range with totals and payments, optionally with lines. Filter by type (REFUND, VOID, ...). | financial-api | |
| `lightspeed_get_sale` | One receipt with all lines, VAT and payments, by receipt or account id, or by external reference. | financial-api | |
| `lightspeed_get_aggregated_sales` | Lightspeed's own aggregation by staff, device, tag, accounting group or statistic group. | financial-api | |
| `lightspeed_list_tax_rates` | VAT rates configured at the location, with accounting reference. | financial-api | |
| `lightspeed_list_payment_methods` | Payment methods with code and accounting reference. | financial-api | |
| `lightspeed_list_accounting_groups` | Accounting groups with id, code and statistic group. | financial-api | |
| `lightspeed_list_payment_fees` | Lightspeed Payments transactions with fees, interchange fees, scheme fees and surcharges. | financial-api | |
| `lightspeed_list_aborted_orders` | Orders where all items were removed before sending, on one business day (beta endpoint). | financial-api | |
| `lightspeed_search_items` | Items by name, SKU, accounting group or ids, with prices and cost price. | items | |
| `lightspeed_get_item` | One item with prices, cost price, barcodes, accounting group and stock unit. | items | |
| `lightspeed_list_shifts` | Staff shifts with clock-in and clock-out, hours worked and declared cash tips. | staff-api | |
| `lightspeed_list_staff` | POS users with id, name, active flag and groups. | staff-api | |
| `lightspeed_create_item` | Create an item at a location. | items | yes |
| `lightspeed_update_item` | Replace the values of an item (name, SKU, accounting group, price, cost price, active). | items | yes |

Nothing here creates orders, takes or refunds payments, deletes data, or sends anything to guests or third parties.

### Not verified

These points could not be confirmed on Lightspeed's documentation. They are marked here so you can check them on your
own account before relying on them.

- **unverified**: whether a custom-integration client can be granted `staff-api`. The custom integrations page lists
  only the Financial and Items APIs. `lightspeed_list_shifts` and `lightspeed_list_staff` answer 403 without that scope.
- **unverified**: that the totals of `lightspeed_get_day_summary` equal the day report in the Lightspeed back office.
  The tool adds up every record the Financial API returns, with the sign the API gives it, and shows the count and
  amount per transaction type so you can see what went in. The sign of amounts on REFUND and VOID records is not
  described in the reference.
- **unverified**: the token endpoint accepting `application/x-www-form-urlencoded` for the authorization-code exchange.
  The docs show that format for the refresh request and `--form` for the code exchange; this server uses the
  url-encoded format for both.
- **unverified**: `GET /items/v1/items` returning a JSON array. The reference declares a single item as the response
  schema. The server accepts both shapes.
- **unverified**: the `include` parameter of the sales endpoints taking a comma-separated list. The reference lists the
  allowed values without showing how to combine them.
- **unverified**: rate limits. Lightspeed's documentation does not state any. The server retries a 429 with the
  `Retry-After` header when present.

## Get API access

1. Check that the Financial and Items APIs cover what you need: <https://api-portal.lsk.lightspeed.app/api-reference>.
2. Contact your Lightspeed Account Manager and ask for **K-Series API access for a custom integration**. It is a paid
   add-on. You fill in a technical contact form
   ([steps](https://api-portal.lsk.lightspeed.app/quick-start/custom-integrations)).
3. In the form, ask for the scopes `financial-api`, `items` and `offline_access`, and give the redirect URI
   `https://localhost`. Redirect URIs must be `https`
   ([authorization overview](https://api-portal.lsk.lightspeed.app/quick-start/authentication/authorization-overview)).
   For HTTP mode on a server, also give `https://<your-host>/oauth/callback`.
4. You receive a client id and client secret by email. By default they are for production. A separate trial client and
   an empty demo account are available on request; a demo account needs a connected iPad to work.
5. Put the credentials in `.env`:

   ```sh
   cp .env.example .env
   # fill LIGHTSPEED_CLIENT_ID and LIGHTSPEED_CLIENT_SECRET
   ```

6. Log in once:

   ```sh
   npm install
   npm run auth
   ```

   Open the printed link, log in with a Lightspeed back-office user and approve. The browser is then sent to
   `https://localhost/?...&code=...`. That page does not load, which is expected. Copy the full address from the address
   bar and paste it into the terminal. The tokens are saved in `TOKEN_DIR`
   (default `~/.belgian-mcp/lightspeed/lightspeed-production-tokens.json`, mode 0600).
   Without an interactive terminal: `npm run auth -- --code "<that URL>"`.

The token can read the same business locations as the user who logged in.

Access tokens live 25 minutes. With `offline_access` the refresh token lives 40 days and the session has no end as
long as a refresh happens at least once every 30 days; without it you must log in again after 10 hours
([access tokens](https://api-portal.lsk.lightspeed.app/quick-start/authentication/access-tokens)). Refresh tokens are
**single use**: every refresh returns a new one and the old one stops working. The server writes the token file
atomically and locks it during a refresh, so a stdio server and an HTTP server can share one `TOKEN_DIR`. Do not copy
the token file to a second machine that also refreshes, or one of them will be logged out. If that happens, or if the
server was not used for more than 30 days, run `npm run auth` again.

## Run it locally (stdio)

```sh
npm install
npm run build
```

Claude Code:

```sh
claude mcp add lightspeed -e LIGHTSPEED_CLIENT_ID=... -e LIGHTSPEED_CLIENT_SECRET=... -- node /path/to/belgian-mcp/packages/lightspeed/dist/cli.js
```

Claude Desktop or Cursor (`claude_desktop_config.json` / `.cursor/mcp.json`):

```json
{
  "mcpServers": {
    "lightspeed": {
      "command": "node",
      "args": ["/path/to/belgian-mcp/packages/lightspeed/dist/cli.js"],
      "env": {
        "LIGHTSPEED_CLIENT_ID": "...",
        "LIGHTSPEED_CLIENT_SECRET": "...",
        "LIGHTSPEED_ENV": "production",
        "LIGHTSPEED_ALLOW_WRITE": "0"
      }
    }
  }
}
```

Once published to npm, `npx -y @belgian-mcp/lightspeed` replaces the `node .../dist/cli.js` path
(`belgian-mcp-lightspeed auth` for the login).

## Run it remote (streamable HTTP)

```sh
export MCP_ACCESS_KEY=$(openssl rand -hex 32)   # required, the server refuses to start without it
export PUBLIC_URL=https://lightspeed-mcp.example.com
npm run build && npm run start:http             # or: belgian-mcp-lightspeed http
```

- MCP endpoint: `POST /mcp` with `Authorization: Bearer <MCP_ACCESS_KEY>`, or `POST /mcp/<MCP_ACCESS_KEY>` for clients
  that only take a URL.
- First login on the server: open `https://<host>/auth/<MCP_ACCESS_KEY>` in a browser. This needs `PUBLIC_URL` and the
  redirect URI `https://<host>/oauth/callback` registered on your API client; changes to a custom-integration client go
  through a support ticket to Lightspeed. Or run `npm run auth` elsewhere and seed the server with
  `LIGHTSPEED_REFRESH_TOKEN` (used once, when no token file exists).
- Put `TOKEN_DIR` on a persistent volume: the refresh token rotates and must survive restarts.
- `GET /health` reports liveness.

## Hosted on mcp.vandam.ai

Endpoint: `https://mcp.vandam.ai/lightspeed/mcp`. Send your own Lightspeed access token on every request as the header
`X-Lightspeed-Access-Token` (optional: `X-Lightspeed-Env: trial`, `X-Lightspeed-Business-Location-Id`). The token is
used as is and never refreshed or stored; access tokens live 25 minutes. VANDAM client links log in once through the
browser with your own API client (redirect URI `https://mcp.vandam.ai/oauth/callback`) and keep the rotating refresh
token in VANDAM's token database. Hosted routes are always read-only: the write tools are never registered there.

## Environment

See [`.env.example`](.env.example). Secrets only come from the environment, never from files in the repo.

`LIGHTSPEED_ENV=trial` switches both hosts to the demo server (`api.trial.lsk.lightspeed.app` and `auth.lsk-demo.app`).
A client only works on the environment it was issued for.

## Development

```sh
npm test          # offline, synthetic fixtures shaped after the documented samples
npm run typecheck
```

Every endpoint, parameter and field comes from Lightspeed's OpenAPI reference
(<https://api-portal.lsk.lightspeed.app/openapi/public.json>) and the guides on
<https://api-portal.lsk.lightspeed.app/>, read in December 2026. See [AGENTS.md](AGENTS.md) for how to use the data.

## Licence

MIT. Not affiliated with or endorsed by Lightspeed Commerce.
