# @belgian-mcp/myparcel

MCP server for [MyParcel](https://www.myparcel.nl) and its Belgian platform [SendMyParcel.be](https://www.sendmyparcel.be),
the shipping platform webshops use to make bpost, DPD, PostNL and DHL labels from one account. It lets an AI agent
answer questions like "where is the parcel for order 1042", "which shipments are still concepts" or "which bpost
pickup points are near this customer", straight from the shop's MyParcel account.

* **Read-only by default.** Without extra settings the server only exposes lookup tools, and `src/client.ts` refuses
  every request that is not a GET, and the label GET, before it leaves the process.
* **Write tools are opt-in** with `MYPARCEL_ALLOW_WRITE=1`. Their descriptions start with "Writes:".
* Two transports: stdio (Claude Desktop, Claude Code, Cursor) and streamable HTTP at `/mcp` (remote connectors).
* Not supported: non-EU shipments (customs declarations and physical properties), multi collo, return shipments,
  updating shipments, webhooks, fulfilment orders, drop-off points (the reference limits them to the Netherlands)
  and downloading the label PDF itself (the tool returns MyParcel's link).

A note on names: MyParcel's Belgian platform is SendMyParcel.be, called platform 3 (`belgie`) in the API. The domain
`myparcel.be` is not MyParcel's; on 24 December 2026 it redirected to a DHL eCommerce page.

See [AGENTS.md](AGENTS.md) for what an agent should know about MyParcel's data before using these tools.

Everything was built from the official [MyParcel API reference](https://developer.myparcel.nl/api-reference/), first
read on 24 December 2026 and checked again endpoint by endpoint the same day. No call was made with an API key; see
[Unverified](#unverified).

A community server exists: [usefulapi.io's hosted MyParcel server](https://github.com/m190/usefulapi-mcp) (listed in
the MCP registry as `io.usefulapi/myparcel`), one of more than 200 generated SaaS servers. It is not run by MyParcel
and it can create and delete shipments. This package differs in being read-only by default, in its Belgian
documentation (platform `belgie`, bpost and DPD pickup points) and in its offline tests against the reference samples.

## Tools

### Read tools (always available)

| Tool | What comes back | Example call |
| --- | --- | --- |
| `myparcel_check_connection` | Whether the key works, number of shipments, API host, whether writes are on | `GET /shipments?page=1&size=30` |
| `myparcel_list_shipments` | Shipments by free text, reference, status or creation date | `GET /shipments?q=…&status=1;2` |
| `myparcel_get_shipments` | Up to 25 shipments by id | `GET /shipments/1;2` |
| `myparcel_track_shipments` | Status, history, tracking links and delivery window of up to 25 shipments | `GET /tracktraces/1;2?extra_info=delivery_moment` |
| `myparcel_get_delivery_options` | Delivery days, time windows and prices for an address (no key needed) | `GET /delivery_options?platform=belgie&carrier=bpost&cc=BE&…` |
| `myparcel_find_pickup_locations` | Pickup points near an address, with location code and opening hours (no key needed) | `GET /pickup_locations?platform=belgie&carrier=dpd&cc=BE&…` |

### Write tools (only with `MYPARCEL_ALLOW_WRITE=1`)

| Tool | What it does | Example call |
| --- | --- | --- |
| `myparcel_create_shipment` | Writes: creates one concept shipment for an EU recipient | `POST /shipments` |
| `myparcel_create_labels` | Writes: makes labels (registers concepts with the carrier) and returns the PDF link | `GET /shipment_labels/1;2` |
| `myparcel_delete_concept_shipments` | Writes: permanently deletes concept shipments without a label | `DELETE /shipments/1;2` |

## Get API access

Any MyParcel or SendMyParcel account holder can make a key; there is no partner step.

1. Create an account or sign in to the backoffice. There is no test environment: you can create shipments and labels
   freely and they are only invoiced when actually shipped, except digital stamps
   ([API reference](https://developer.myparcel.nl/api-reference/)).
2. Open **Shop Settings > Integration** and generate the API key
   ([getting started](https://developer.myparcel.nl/getting-started.html); this page shows the MyParcel.nl
   backoffice, the SendMyParcel.be menu is assumed to be the same).
3. Put it in `MYPARCEL_API_KEY`. The key gets the Broker role and cannot be limited further; to invalidate it,
   regenerate it ([authentication](https://developer.myparcel.nl/api-reference/05.authentication.html)).

## Environment

All variables are listed in [.env.example](.env.example).

| Variable | Needed | Meaning |
| --- | --- | --- |
| `MYPARCEL_API_KEY` | yes (not for delivery options and pickup points) | API key from Shop Settings > Integration, as shown there; the server base64-encodes it |
| `MYPARCEL_API_URL` | no | Default `https://api.myparcel.nl`. The only other accepted value is `https://api.sendmyparcel.be`. |
| `MYPARCEL_ALLOW_WRITE` | no | `1` adds the write tools. Default off. |
| `MCP_ACCESS_KEY` | HTTP only | Shared secret, min 16 characters (`openssl rand -hex 32`) |
| `PORT` | HTTP only | Default 3000 |

## Run it locally

```bash
cd packages/myparcel
npm install
npm run build
npm test          # offline, documented sample responses, no network
```

### Claude Desktop

In `claude_desktop_config.json` (Settings > Developer > Edit Config):

```json
{
  "mcpServers": {
    "myparcel": {
      "command": "node",
      "args": ["/ABSOLUTE/PATH/belgian-mcp/packages/myparcel/dist/stdio.js"],
      "env": { "MYPARCEL_API_KEY": "your-api-key" }
    }
  }
}
```

### Claude Code

```bash
claude mcp add myparcel \
  -e MYPARCEL_API_KEY=your-api-key \
  -- node /ABSOLUTE/PATH/belgian-mcp/packages/myparcel/dist/stdio.js
```

## Run it remote

HTTP mode serves streamable HTTP (stateless, JSON responses) at `POST /mcp` with
`Authorization: Bearer <MCP_ACCESS_KEY>`, or `POST /mcp/<MCP_ACCESS_KEY>` for clients that only accept a URL. It
refuses to start without `MCP_ACCESS_KEY`. `GET /health` reports what is configured without revealing any secret.

```bash
npm install && npm run build
MYPARCEL_API_KEY=... MCP_ACCESS_KEY=$(openssl rand -hex 32) PORT=3000 npm start
```

Put it behind HTTPS, then add `https://your-host/mcp/<MCP_ACCESS_KEY>` as a custom connector in Claude.

## Hosted on mcp.vandam.ai

URL: `https://mcp.vandam.ai/myparcel/mcp`. Send your own credentials as headers on every request:
`X-Myparcel-Api-Key` (required) and `X-Myparcel-Api-Url` (optional, `https://api.sendmyparcel.be` only). Nothing is
stored. Hosted routes are read-only: write tools, including the label tool, are never offered there.

## Errors

When MyParcel answers with an error, the tool returns it as is: the HTTP status, MyParcel's error code and message
(the codes are listed under [user exceptions](https://developer.myparcel.nl/api-reference/15.user-exceptions.html)),
and a hint for 401, 402, 403 and 429. An answer without the documented array is reported as an error too, never as an
empty list.

## Security notes

* The API key is sent only in the `Authorization` header (`bearer` plus the base64 of the key), never in a URL, a tool
  result or `/health`. The two public endpoints get no key at all. Tests check this.
* Shipments contain recipients' names, addresses, phone numbers and e-mail addresses. Anyone with the MCP URL can read
  them. Keep `MCP_ACCESS_KEY` secret and rotate it if it leaks.
* Turn on `MYPARCEL_ALLOW_WRITE` only where a person confirms each write.

## Unverified

* No request was made with an API key. The public `delivery_options` and `pickup_locations` endpoints were called
  once each without a key on 24 December 2026 (Belgian postal codes, `platform=belgie`, carriers `bpost` and `dpd`)
  to check the response shape; everything else follows the reference samples.
* The response of `GET /shipments/{ids}` has no sample in the reference. The tool accepts `data.shipments` or
  `data.search_results.shipments` and reports anything else as an error.
* `GET /delivery_options` with `Accept: …;version=2.0`, as the reference's examples send, returned an undocumented
  `data.deliveries` shape without prices on 24 December 2026. Without the version the answer matched the documented
  `data.delivery` sample, so the tool sends no version. `pickup_locations` with version 2.0 matched its sample.
* The reference types `carrier` on the delivery and pickup endpoints as a numeric carrier id, but its examples send
  names (`postnl`, `bpost`). The tool passes a name; `bpost` and `dpd` worked in the live checks above.
* The reference lists the paper sizes as `a4` and `a6` and its example sends `format=A4`; the tool sends upper case.
* That a SendMyParcel.be key works on `https://api.myparcel.nl`: the reference says the documentation (and its base
  URL) applies to platform 3, but its Belgian shipment examples use `https://api.sendmyparcel.be` (its Belgian delivery options example
  uses `https://api.myparcel.nl`). Set `MYPARCEL_API_URL` to
  that host if the default answers 401.
* Which `dropoff_days` value bpost Saturday delivery needs: the reference says the parcel must be handed in on
  Friday, but also says to pass 6 (Saturday) in `dropoff_days`. The tool passes the caller's days as given.
* The SendMyParcel.be backoffice menu for the API key (assumed Shop Settings > Integration, as on MyParcel.nl).
* That the label call registers a concept: the reference says so for related return shipments ("When a label is
  generated, the status of the shipment is converted to registered") and lists status 2 as "pending - registered";
  the tool treats every label call as a write.
