# Douano MCP server

An MCP server for [Douano](https://douano.com), the ERP that breweries, distilleries, drinks makers and food producers in Belgium and the Netherlands use for stock, production, sales, invoicing and excise.

It lets an AI agent (Claude, ChatGPT, Cursor, …) look up customers, products, stock per lot, sales orders, invoices and purchase orders. It is **read-only by default**. With `DOUANO_ALLOW_WRITE=1` it can also create contacts and create, change and confirm sales orders.

Read [AGENTS.md](AGENTS.md) for how Douano's data fits together and what to ask first.

## Tools

| Tool | What it returns | Writes |
| --- | --- | --- |
| `douano_search_companies` | Customers and suppliers (one shared list), filterable by name/VAT text, customer/supplier, updated/created since | no |
| `douano_get_company` | One company with its addresses and settings | no |
| `douano_list_contacts` | CRM contact persons | no |
| `douano_list_products` | Products: finished goods, raw materials, packaging | no |
| `douano_get_product` | One product with its settings | no |
| `douano_list_stock_items` | Stock per lot: product, quantity, location, lot number, expiry date | no |
| `douano_list_sales_orders` | Customer orders, by customer or updated/created since | no |
| `douano_get_sales_order` | One sales order with lines and `entity_version` | no |
| `douano_list_sales_invoices` | Sales invoices | no |
| `douano_get_sales_invoice` | One sales invoice with lines | no |
| `douano_list_purchase_orders` | Orders placed with suppliers | no |
| `douano_get_endpoint` | GET any other Public API path (recipes, brew orders, receptions, shipments, price agreements, VAT rates, accountancy, reports, …) | no |
| `douano_create_contact` | Creates a CRM contact person | **yes** |
| `douano_update_contact` | Changes a CRM contact person (reads `entity_version` first) | **yes** |
| `douano_create_sales_order` | Creates a sales order; prices come from Douano's price agreements | **yes** |
| `douano_update_sales_order` | Changes a sales order; passing `ordered_items` replaces all lines | **yes** |
| `douano_confirm_sales_order` | Confirms a sales order | **yes** |
| `douano_post_endpoint` | POST to any other Public API path | **yes** |

The six write tools are not registered at all unless `DOUANO_ALLOW_WRITE=1`.

## Get API access

Douano's Public API uses OAuth2 (authorization code flow with refresh tokens). Every Douano company has its own address, `https://<yourcompany>.douano.com`, and the API lives under that address at `/api/public/v1/…`.

1. Note your Douano address, e.g. `https://yourcompany.douano.com`. That is `DOUANO_BASE_URL`.
2. Ask Douano ([contact](https://douano.com/nl-be/contact)) for an OAuth client for the Public API for your company. You get a **client id** and **client secret**.
3. Give them the redirect URI you will use:
   - local (stdio): `http://localhost:8765/oauth/callback` (change the port with `DOUANO_AUTH_PORT`)
   - remote (HTTP): `<PUBLIC_URL>/oauth/callback`
4. Log in once with a Douano user that may see the data you want the agent to read (see below). Douano returns an access token and a refresh token; this server refreshes the access token by itself.

What we verified and what we did not: the endpoint paths, `/authorize`, `/oauth/token`, the `filter_by_*` parameters and `entity_version` handling come from a server that has run against a live Douano company. Douano's published Postman documentation, "Douano Public API" ([indexed here](https://documenter.gw.postman.com/view/metadata/2s9YBz2v1B)), confirms pagination at 50 results per page, the `filter_by_created_since` / `filter_by_updated_since` filters, per-entity versioning against lost updates, and webhooks whose body is hashed with SHA-256 and your secret into a `Signature` header. At the time of writing that page no longer opened directly, so the exact client-registration process and any rate limits are **not confirmed** from a public source. If Douano tells you otherwise, they are right.

## Run it locally (stdio)

Needs Node 22+.

```bash
export DOUANO_BASE_URL=https://yourcompany.douano.com
export DOUANO_CLIENT_ID=...
export DOUANO_CLIENT_SECRET=...
npx -y @belgian-mcp/douano auth      # prints the authorize URL, waits for the redirect, stores tokens
```

From a clone of this repo: `npm install && npm run build && npm run auth` inside `packages/douano`.

Tokens are stored in `TOKEN_DIR/tokens.json` (default `~/.config/belgian-mcp/douano/tokens.json`, file mode 600). That file gives access to your Douano data: keep it private, never commit it. Delete it to disconnect; revoke the client at Douano to cut access completely.

Claude Desktop / Claude Code / Cursor config:

```json
{
  "mcpServers": {
    "douano": {
      "command": "npx",
      "args": ["-y", "@belgian-mcp/douano"],
      "env": {
        "DOUANO_BASE_URL": "https://yourcompany.douano.com",
        "DOUANO_CLIENT_ID": "...",
        "DOUANO_CLIENT_SECRET": "..."
      }
    }
  }
}
```

Add `"DOUANO_ALLOW_WRITE": "1"` only if the agent may create and change orders.

## Run it remote (streamable HTTP)

```bash
cp .env.example .env    # fill in; MCP_ACCESS_KEY is required (openssl rand -hex 32)
npm install && npm run build
npm start               # listens on PORT (3000), MCP at /mcp
```

- Connect once: open `<PUBLIC_URL>/auth/<MCP_ACCESS_KEY>` in a browser and approve. Tokens land in `TOKEN_DIR` on the server, so give it a persistent disk.
- MCP clients call `POST <PUBLIC_URL>/mcp` with `Authorization: Bearer <MCP_ACCESS_KEY>`, or `POST <PUBLIC_URL>/mcp/<MCP_ACCESS_KEY>` when they cannot set headers.
- `GET /health` says whether Douano is connected.
- The server is stateless (no sessions); it refuses to start without `MCP_ACCESS_KEY`.

Serverless hosts without a persistent disk are a poor fit, because refreshed tokens must be written back to `tokens.json`.

## Hosted on mcp.vandam.ai

Use `https://mcp.vandam.ai/douano/mcp` with your own Douano access, sent as headers on every request: `X-Douano-Base-Url` (your company's address, e.g. `https://yourcompany.douano.com`) and `X-Douano-Access-Token` (a current access token; it is not refreshed and nothing is stored). VANDAM client links connect once in the browser instead, and their rotating refresh token is kept encrypted in the token database. Hosted routes are read-only: write tools are never listed, whatever `DOUANO_ALLOW_WRITE` says.

## Configuration

See [.env.example](.env.example) for every variable.

## Develop

```bash
npm install
npm run build
npm test        # offline: fake fetch + synthetic fixtures, no network
```

## Licence

MIT. Not affiliated with Douano.
