# @belgian-mcp/lengow

MCP server for [Lengow](https://www.lengow.com), the French marketplace and product-feed platform that Belgian and
Dutch webshops use to sell on Amazon, bol, Zalando, Cdiscount, Fnac and other channels from one catalogue. It lets
an AI agent answer questions like "which marketplace orders still wait for shipment", "did my tracking reach bol" and
"what does Amazon need before I can mark this order shipped", straight from Lengow.

* **Read-only by default.** Without extra settings the server only exposes lookup tools, and `src/client.ts` refuses
  every request that is not a GET before it leaves the process (the login call excepted, which changes nothing).
* **One write tool is opt-in** with `LENGOW_ALLOW_WRITE=1`. Its description starts with "Writes:".
* Two transports: stdio (Claude Desktop, Claude Code, Cursor) and streamable HTTP at `/mcp` (remote connectors).
* Not supported: refunds, return and click-and-collect actions, buying shipment labels, setting the merchant order id
  (`PATCH /v3.0/orders/moi/`, whose body the reference does not fully describe), writing catalogue products
  (`POST`/`PATCH`/`DELETE /v1.0/catalogues/{id}/products`), document downloads (`GET /v3.0/document/{doc_id}`
  returns a file), the CSV product report (`GET /v3.0/report/export`) and the Zalando fulfilment (ZFS) endpoints.

There is no official Lengow MCP server: Lengow's help centre and API reference do not mention one (checked
24 December 2026), and Lengow's blog only writes about MCP in general. A community server exists: "Lengow MCP by
usefulapi" (`io.usefulapi/lengow` in the official MCP registry, hosted at `https://lengow.usefulapi.io/mcp`, MIT code
in [m190/usefulapi-mcp](https://github.com/m190/usefulapi-mcp)), which reads orders and action results and can set
order ids and send accept or ship actions. This one differs in that it is read-only unless you opt in, adds the
marketplace rules, rate limits and the catalogue API, and runs on your own machine or read-only at mcp.vandam.ai.
No code was taken from it. See [AGENTS.md](AGENTS.md) for what an agent
should know about Lengow's data before using these tools.

Built from the official [Lengow API reference](https://api.lengow.io/docs/) (OpenAPI 3.0.3, "Lengow API - Channel
Execution") and the help centre articles
[Getting started on the Lengow API](https://help.lengow.com/hc/en-us/articles/360011980072),
[API - Authentication](https://help.lengow.com/hc/en-us/articles/4412025963410),
[API - Overview](https://help.lengow.com/hc/en-us/articles/4412018074642),
[API - Orders](https://help.lengow.com/hc/en-us/articles/4412026155922) and
[API - Use cases](https://help.lengow.com/hc/en-us/articles/4412017814290), all read on 24 December 2026 and checked
again endpoint by endpoint the same day. It was not run against a live account; see [Unverified](#unverified).

## Tools

### Read tools (always available)

| Tool | What comes back | Call |
| --- | --- | --- |
| `lengow_get_session` | Account id of the keys, session expiry, whether writes are on | `POST /access/get_token`, `GET /me` |
| `lengow_get_rate_limits` | Quotas and per-route limits, with what is left | `GET /rate-limits` |
| `lengow_list_orders` | Orders by Lengow status, marketplace or date, as compact rows without personal data | `GET /v3.0/orders/` |
| `lengow_get_order` | One order in full: lines, addresses, trackings, payments, documents | `GET /v3.0/orders/?marketplace_order_id=` |
| `lengow_list_order_actions` | Actions sent on orders, with `queued`, `processed` and `errors` | `GET /v3.0/orders/actions/` |
| `lengow_list_marketplaces` | Marketplaces, allowed actions and their arguments, carriers, this account's feed ids | `GET /v3.1/marketplaces/` |
| `lengow_list_catalogues` | Catalogues with id, name, status, role, product id key | `GET /v1.0/catalogues` |
| `lengow_get_catalogue` | One catalogue's source, product count, update and index times | `GET /v1.0/catalogues/{id}` |
| `lengow_list_catalogue_products` | Products of a catalogue with all attributes | `GET /v1.0/catalogues/{id}/products` |
| `lengow_get_catalogue_product` | One product's attributes | `GET /v1.0/catalogues/{id}/products/{value}` |

### Write tools (only with `LENGOW_ALLOW_WRITE=1`)

| Tool | What it does | Call |
| --- | --- | --- |
| `lengow_send_order_action` | Writes: sends accept, refuse, ship or cancel on an order or order line to the marketplace | `POST /v3.0/orders/actions/` |

## Get API access

1. You need a Lengow account. Lengow's help centre says the public API "is available to all our clients who have
   subscribed to this option and sell products on marketplaces"
   ([Getting started](https://help.lengow.com/hc/en-us/articles/360011980072)). Ask your Lengow contact whether the
   option is on your plan if the keys below are refused.
2. In Lengow, click your avatar > Company settings > API (`https://my.lengow.io/company/api`)
   ([Profile / Company Settings / API](https://help.lengow.com/hc/en-us/articles/5732912330140)).
3. Copy the **access token** into `LENGOW_ACCESS_TOKEN` and the **secret** into `LENGOW_SECRET`.
4. The same page has a "Renew" button. Renewing revokes the old pair at once, including for Lengow plugins that use it
   ([How to renew my Lengow API key](https://help.lengow.com/hc/en-us/articles/14500659368732)).

The keys belong to one account; a sub-account has its own keys
([reference, Authentication](https://api.lengow.io/docs/)). The server takes the `account_id` from the login answer,
so there is no account variable. There is no sandbox.

## Environment

All variables are listed in [.env.example](.env.example).

| Variable | Needed | Meaning |
| --- | --- | --- |
| `LENGOW_ACCESS_TOKEN` | yes | API access token from Company settings > API |
| `LENGOW_SECRET` | yes | API secret from the same page |
| `LENGOW_ALLOW_WRITE` | no | `1` adds the write tool. Default off. |
| `MCP_ACCESS_KEY` | HTTP only | Shared secret, min 16 characters (`openssl rand -hex 32`) |
| `PORT` | HTTP only | Default 3000 |

The API host is always `https://api.lengow.io`; it cannot be changed.

## Run it locally

```bash
cd packages/lengow
npm install
npm run build
npm test          # offline, documented sample responses, no network
```

### Claude Desktop

In `claude_desktop_config.json` (Settings > Developer > Edit Config):

```json
{
  "mcpServers": {
    "lengow": {
      "command": "node",
      "args": ["/ABSOLUTE/PATH/belgian-mcp/packages/lengow/dist/stdio.js"],
      "env": { "LENGOW_ACCESS_TOKEN": "your-access-token", "LENGOW_SECRET": "your-secret" }
    }
  }
}
```

### Claude Code

```bash
claude mcp add lengow \
  -e LENGOW_ACCESS_TOKEN=your-access-token -e LENGOW_SECRET=your-secret \
  -- node /ABSOLUTE/PATH/belgian-mcp/packages/lengow/dist/stdio.js
```

## Run it remote

HTTP mode serves streamable HTTP (stateless, JSON responses) at `POST /mcp` with
`Authorization: Bearer <MCP_ACCESS_KEY>`, or `POST /mcp/<MCP_ACCESS_KEY>` for clients that only accept a URL. It
refuses to start without `MCP_ACCESS_KEY`. `GET /health` reports what is configured without revealing any secret.
The self-hosted server keeps one Lengow session in memory and reuses it for 55 minutes.

```bash
npm install && npm run build
LENGOW_ACCESS_TOKEN=... LENGOW_SECRET=... MCP_ACCESS_KEY=$(openssl rand -hex 32) PORT=3000 npm start
```

Put it behind HTTPS, then add `https://your-host/mcp/<MCP_ACCESS_KEY>` as a custom connector in Claude.

## Hosted on mcp.vandam.ai

Not hosted. A stateless host would log in to Lengow on every MCP request, and Lengow warns that logging in for every
call can overload its authentication service and lead to an IP ban. mcp.vandam.ai sends every caller's traffic from
one shared address, so one busy caller could get everyone banned. `https://mcp.vandam.ai/lengow/mcp` answers 501 with
that reason. Run the server yourself (stdio or HTTP above), where the session is reused for 55 minutes.

## Errors

When Lengow answers with an error, the tool returns it as is: the HTTP status, Lengow's code and message (from any of
its documented error shapes), and a hint for a failed login, 401, 403, 429 (with the Retry-After seconds), 530 and
540. A cached token that Lengow calls expired triggers one new login and one retry of a read; nothing else is retried.
There is no cached, empty or partial answer in place of an error.

## Security notes

* The access token and secret are sent only in the form body of `POST /access/get_token`; every other call carries
  only the one-hour session token in the `Authorization` header. None of them appears in a URL, a tool result or
  `/health`. Tests check this.
* `lengow_get_order` returns buyer names, addresses and phone numbers as the marketplace sent them. `lengow_list_orders`
  leaves those out.
* Anyone with the MCP URL can read the account. Keep `MCP_ACCESS_KEY` secret and rotate it if it leaks.
* Turn on `LENGOW_ALLOW_WRITE` only where a person confirms each write.

## Unverified

* No request in this package was run against a live account. Requests and response fields follow the samples in the
  API reference and the help centre.
* The exact `Authorization` header value. The reference only says to "provide [the session token] in an
  `Authorization` HTTP header" and declares an HTTP bearer scheme; Lengow's own open-source plugin
  (`lengow/plugin-magento2`, `Model/Connector.php`) sends the bare token, `Authorization: <token>`, and this server
  does the same. If Lengow refuses it, the fix is a `Bearer ` prefix in `src/client.ts`.
* How the login body is encoded. The reference lists `access_token` and `secret` as body parameters without a content
  type; the same plugin posts them as form fields, which this server does.
* Whether the API option costs extra or is part of every plan. The help centre says it is for clients "who have
  subscribed to this option"; the price and plans are not published.
* Whether `GET /v3.0/orders/actions/` lists the newest action first. The help centre use case says "the last action is
  shown at the top"; the reference does not say.
* The numeric limit on `GET /v3.0/orders/`. The reference's 429 sample reads "Request limitation : 120 reached on
  /v3.0/orders" and the `/rate-limits` sample shows a boundary of 500 for `/orders`; call `lengow_get_rate_limits` for
  the account's real values.
* The help centre "Getting started" article says the API does not cover products or catalogues; the current reference
  documents the `/v1.0/catalogues` endpoints, which this server follows.
* Date-only filter values. The reference types the order and action date filters as `date-time`; the tools also
  accept a plain `YYYY-MM-DD` and pass it on unchanged. Send a full date-time such as `2026-12-01T00:00:00Z` if
  Lengow refuses a plain date.
