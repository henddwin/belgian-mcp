# Sendcloud

## What it is

Shipping platform for webshops: create labels for many carriers (bpost, PostNL, DPD, DHL, …), track parcels, handle
returns. Common in Belgian e-commerce as the layer between the shop and bpost and other carriers. Carrier list:
**unverified** per account.

## Official docs

- API v3 reference: [sendcloud.dev/api/v3](https://sendcloud.dev/api/v3.md)
- Authentication: [sendcloud.dev/docs/getting-started/authentication](https://sendcloud.dev/docs/getting-started/authentication.md)
- MCP server: [sendcloud.dev/docs/getting-started/mcp-server](https://sendcloud.dev/docs/getting-started/mcp-server.md)

## Auth

- API keys per integration: HTTP Basic with the Public Key as username and the Private Key as password. Never put the
  private key in client-side code.
- OAuth 2.0 (token at `https://account.sendcloud.com/oauth2/token`); if an integration has "Use OAuth2 authentication"
  on, Basic auth fails for it. OAuth2 for API integrations is a beta for a limited set of clients.
All from [authentication](https://sendcloud.dev/docs/getting-started/authentication.md).

## MCP server

**Official**: `https://mcp.sendcloud.com/mcp`, streamable HTTP, OAuth 2.0 sign-in at account.sendcloud.com. Your
client must support OAuth Client ID Metadata Documents (CIMD); Cursor cannot connect yet. Tools map one-to-one to API
v3 operations, grouped in toolsets (`orders`, `shipments`, `returns`, `parcel-tracking`); narrow with `?toolsets=`.
Tools are annotated read-only (GET) or destructive (POST/DELETE). **Creating or cancelling shipments acts on your live
account, and uncancelled labels can be invoiced**
([MCP docs](https://sendcloud.dev/docs/getting-started/mcp-server.md)).
For read-only use, consent only to read scopes and pick the `parcel-tracking` / `orders` toolsets.

## Data model in plain words

- **Order**: what the shop sold and has to ship.
- **Shipment / parcel**: a physical package with a label, carrier, shipping method and tracking number.
- **Shipping method**: carrier + service + weight band, with a price.
- **Return**: a parcel coming back, with reason and status.
- **Service point**: a pick-up location (e.g. bpost point) (`servicepoint.sendcloud.sc`).
Toolsets from the [MCP docs](https://sendcloud.dev/docs/getting-started/mcp-server.md); service point host from
[authentication](https://sendcloud.dev/docs/getting-started/authentication.md).

## Belgian specifics

- Belgian shops ship a lot to the Netherlands and France; check per-country shipping methods and customs for non-EU.
- Sender addresses and invoices to the shop carry its BE VAT number ([belgium.md](belgium.md)).

## Rate limits

Not stated on the pages read; see the [API v3 reference](https://sendcloud.dev/api/v3.md) (**unverified**).

## Gotchas

- Older examples use `https://panel.sendcloud.sc/api/v2/`; the MCP server and new docs are API v3. Do not mix
  ([authentication](https://sendcloud.dev/docs/getting-started/authentication.md)).
- MCP results are a snapshot; check time-sensitive figures in the account
  ([MCP docs](https://sendcloud.dev/docs/getting-started/mcp-server.md)).
- A tool needing a scope you did not grant fails with a permission error; that is the read-only guard working.

## Good first questions

- "Which parcels shipped last week are not delivered yet?"
- "How many returns this month, by reason?"
- "Which orders from today have no label yet?"
