# @belgian-mcp/ticketmatic

MCP server for [Ticketmatic](https://www.ticketmatic.com), the Belgian ticketing platform used by theatres, concert
halls, festivals and other cultural organisations to sell tickets at the box office and online. It lets an AI agent
answer questions like "how full is Saturday's concert", "which orders are not fully paid", "how many people have
scanned in" or "what did this buyer order", straight from the venue's Ticketmatic account.

* **Read-only by default.** Without extra settings the server only exposes lookup tools, and `src/client.ts` refuses
  every request that is not a GET before it leaves the process. The one exception is `POST /tools/queries`, which
  Ticketmatic documents as running read-only queries on its public data model; the tool also refuses any query that
  does not start with `SELECT` or `WITH`.
* **Write tools are opt-in** with `TICKETMATIC_ALLOW_WRITE=1`. Their descriptions start with "Writes:".
* **The secret key never leaves the process.** Every request is signed with HMAC-SHA256 as Ticketmatic documents; the
  simpler Basic auth option, which sends the secret on every call, is not used.
* Two transports: stdio (Claude Desktop, Claude Code, Cursor) and streamable HTTP at `/mcp` (remote connectors).
* Not supported: creating or changing events, orders, tickets, payments, refunds, vouchers or settings; seating plans;
  ticket PDFs; contact imports and batch operations; the widget and flow-session calls. Nothing that moves money.

See [AGENTS.md](AGENTS.md) for what an agent should know about Ticketmatic's data before using these tools.

Everything was built from the official [Ticketmatic API documentation](https://apps.ticketmatic.com/docs/api/), read
on 24 December 2026 and checked again endpoint by endpoint the same day, plus the official MIT-licensed Go client
[ticketmatic/tm-go](https://github.com/ticketmatic/tm-go) for two wire details the pages leave out (see
[Unverified](#unverified)). It was not run against a live account.

## Tools

### Read tools (always available)

| Tool | What comes back | Ticketmatic call |
| --- | --- | --- |
| `ticketmatic_get_account` | Account id, name, short name, address, website; proves the keys work | `GET /tools/account` |
| `ticketmatic_list_events` | Events with start, location, status and seat availability (short view or full) | `GET /events` |
| `ticketmatic_get_event` | One event with prices per price type and channel, contingents, sales dates | `GET /events/{id}` |
| `ticketmatic_list_event_tickets` | Tickets of one event: order, seat, price, barcode, ticket holder, scan status | `GET /events/{id}/tickets` |
| `ticketmatic_list_orders` | Orders with customer, totals, amount paid, payment and delivery status | `GET /orders` |
| `ticketmatic_get_order` | One order with tickets, products, costs and payments | `GET /orders/{id}` |
| `ticketmatic_get_order_logs` | The log history of one order | `GET /orders/{id}/logs` |
| `ticketmatic_list_contacts` | Contacts (buyers) with name, e-mail, company, VAT number, addresses, opt-ins | `GET /contacts` |
| `ticketmatic_get_contact` | One contact by id, or by e-mail address | `GET /contacts/{id}` |
| `ticketmatic_list_sales_channels` | Sales channels with id, type and name | `GET /settings/ticketsales/saleschannels` |
| `ticketmatic_get_ticket_statistics` | Tickets processed and sold online per day or month | `GET /tools/ticketsprocessedstatistics` |
| `ticketmatic_run_query` | Rows of a read-only SELECT on the public data model | `POST /tools/queries` |

All paths are under `https://apps.ticketmatic.com/api/1/{accountname}`.

### Write tools (only with `TICKETMATIC_ALLOW_WRITE=1`)

| Tool | What it does | Ticketmatic call |
| --- | --- | --- |
| `ticketmatic_add_contact_remark` | Writes: adds an internal remark to a contact, optionally pinned for sales | `POST /contacts/{id}/remarks` |
| `ticketmatic_send_order_tickets_email` | Writes: e-mails the tickets of an order to the customer with an order mail template | `POST /orders/{id}/tickets/emaildelivery` |

## Get API access

Ticketmatic does not have a self-service key page; its documentation describes one documented step that any account
holder can take ([authentication](https://apps.ticketmatic.com/docs/api/coreconcepts/authentication/)):

1. E-mail [support@ticketmatic.com](mailto:support@ticketmatic.com) with a short description of why you want API
   access and the account you want it for.
2. You receive a key pair: an **access key** (public, sent with each request) and a **secret key** (private, only used
   to compute the signature). Put them in `TICKETMATIC_ACCESS_KEY` and `TICKETMATIC_SECRET_KEY`.
3. Put the account short name, the `{accountname}` in the API URL, in `TICKETMATIC_ACCOUNT`.
4. Ask for a key that can read events, orders and contacts. A 403 means the key lacks a permission or its application
   is locked ([error handling](https://apps.ticketmatic.com/docs/api/coreconcepts/errors/)).

Keep this machine's clock synchronised (NTP): a signed request whose timestamp is more than 30 minutes off Ticketmatic's
clock is answered with 401. Ticketmatic's `GET /diagnostics/time` (no authorisation needed) returns its clock if you need
to compare.

## Environment

All variables are listed in [.env.example](.env.example).

| Variable | Needed | Meaning |
| --- | --- | --- |
| `TICKETMATIC_ACCOUNT` | yes | Account short name, the `{accountname}` in the API URL |
| `TICKETMATIC_ACCESS_KEY` | yes | API access key |
| `TICKETMATIC_SECRET_KEY` | yes | API secret key, only used to sign requests |
| `TICKETMATIC_LANGUAGE` | no | Two-letter code (nl, fr, en, de) sent as `Accept-Language` for translatable fields. Default: the account's language |
| `TICKETMATIC_ALLOW_WRITE` | no | `1` adds the write tools. Default off. |
| `MCP_ACCESS_KEY` | HTTP only | Shared secret, min 16 characters (`openssl rand -hex 32`) |
| `PORT` | HTTP only | Default 3000 |

There is no URL variable: the host is fixed to `https://apps.ticketmatic.com`, the only host the documentation names.

## Run it locally

```bash
cd packages/ticketmatic
npm install
npm run build
npm test          # offline, documented sample responses, no network
```

### Claude Desktop

In `claude_desktop_config.json` (Settings > Developer > Edit Config):

```json
{
  "mcpServers": {
    "ticketmatic": {
      "command": "node",
      "args": ["/ABSOLUTE/PATH/belgian-mcp/packages/ticketmatic/dist/stdio.js"],
      "env": {
        "TICKETMATIC_ACCOUNT": "youraccount",
        "TICKETMATIC_ACCESS_KEY": "your-access-key",
        "TICKETMATIC_SECRET_KEY": "your-secret-key"
      }
    }
  }
}
```

### Claude Code

```bash
claude mcp add ticketmatic \
  -e TICKETMATIC_ACCOUNT=youraccount \
  -e TICKETMATIC_ACCESS_KEY=your-access-key \
  -e TICKETMATIC_SECRET_KEY=your-secret-key \
  -- node /ABSOLUTE/PATH/belgian-mcp/packages/ticketmatic/dist/stdio.js
```

## Run it remote

HTTP mode serves streamable HTTP (stateless, JSON responses) at `POST /mcp` with
`Authorization: Bearer <MCP_ACCESS_KEY>`, or `POST /mcp/<MCP_ACCESS_KEY>` for clients that only accept a URL. It
refuses to start without `MCP_ACCESS_KEY`. `GET /health` reports what is configured without revealing any secret.

```bash
npm install && npm run build
TICKETMATIC_ACCOUNT=... TICKETMATIC_ACCESS_KEY=... TICKETMATIC_SECRET_KEY=... MCP_ACCESS_KEY=$(openssl rand -hex 32) PORT=3000 npm start
```

Put it behind HTTPS, then add `https://your-host/mcp/<MCP_ACCESS_KEY>` as a custom connector in Claude.

## Hosted on mcp.vandam.ai

URL: `https://mcp.vandam.ai/ticketmatic/mcp`. Send your own credentials as headers on every request:
`X-Ticketmatic-Account`, `X-Ticketmatic-Access-Key` and `X-Ticketmatic-Secret-Key` (all required) and
`X-Ticketmatic-Language` (optional). Nothing is stored. Hosted routes are read-only: write tools are never offered there.

## Errors

When Ticketmatic answers with an error, the tool returns it as is: the HTTP status, Ticketmatic's message and
application code when the body has them, and a hint for 401 (keys or clock), 403 (permission), 429 (the
`Retry-After` wait) and 500. A ticket stream line that is not JSON fails the call instead of being skipped. There is no
cached, empty or partial answer in place of an error.

## Security notes

* The secret key is never sent: it only computes the HMAC signature. The access key travels only in the
  `Authorization` header, never in a URL, a tool result or `/health`. Tests check this.
* The account short name is placed in the URL path, so it must be letters, digits, `-` or `_`; anything else is refused.
* `ticketmatic_run_query` can read any table of the public data model that the key may read, including contact
  details. Treat its output as personal data.
* Anyone with the MCP URL can read the account. Keep `MCP_ACCESS_KEY` secret and rotate it if it leaks.
* Turn on `TICKETMATIC_ALLOW_WRITE` only where a person confirms each write.

## Unverified

* No request in this package was run against a live Ticketmatic account. Requests and response fields follow the
  documentation's samples.
* How object parameters (`simplefilter`, `context`) travel on a GET call is not written on the documentation pages.
  This server sends them as JSON strings in the query string, which is what the official Go client's `prepareUrl` does.
* The error body shape (`code`, `message`, `applicationcode`, `applicationdata`) comes from the official Go client, not
  from the documentation's error page, which only lists status codes.
* `nbrofresults` (the total for paging) is not in the documentation's list samples; it is a field of the Go client's
  list types for events, orders and contacts ("the total number of results ... useful for paging"). When it is absent, `total` and `next_offset` are `null`: page on with `offset` until fewer rows come back.
* The `createdsince` order filter is described as "Only include orders older than the given timestamp". The name
  suggests the opposite; check the results.
* The documentation's "database documentation" for the public data model (the tables and columns behind `filter`
  and `ticketmatic_run_query`) is linked from the reference but the link did not open on 24 December 2026. Table names
  used here (`tm.event`, `tm.order`, `tm.contact`, `tm.saleschannel`, `tm.paymentscenario`) come from the
  documentation's own examples.
* Creating a remark: the documentation lists `id`, `content` and `pinned` as required body fields (the Go client sends
  `id` as 0 for a new remark). This server sends `content` and `pinned` only.
* No numeric rate limits are published; only the 429 status with `Retry-After` is documented.
