# @belgian-mcp/bpost

MCP server for [bpost](https://www.bpost.be) parcels. It lets an AI agent answer questions like "where is order
WEB-1001", "was this parcel delivered", "which parcel lockers are near 9000 Gent" or "is this delivery address
correct", and, when the operator turns writes on, create Shipping Manager orders and print their labels.

It wraps four separate bpost web services. Each has its own credential, and each tool needs only the credential of
its own service:

| Service | What it is | Credential |
| --- | --- | --- |
| Shipping Manager API | Orders, labels, product configuration (XML) | Account ID + passphrase |
| Track & Trace API | Scan history of a parcel (XML) | Account ID + tracking password |
| GeoLocator | Pick-up points and parcel lockers (XML) | Account ID + `x-api-key` |
| Address validation | Belgian address check and correction (JSON) | `x-api-key` |

* **Read-only by default.** The three write tools exist only when `BPOST_ALLOW_WRITE=1`, and the client refuses the
  underlying calls without it.
* No fallbacks: when a credential is missing or bpost answers with an error, the tool returns that error with the HTTP
  status and bpost's own message.
* Two transports: stdio (Claude Desktop, Claude Code, Cursor) and streamable HTTP at `/mcp` (remote connectors).

See [AGENTS.md](AGENTS.md) for what an agent should know about bpost's data before using these tools.

## Tools

| Tool | What comes back | bpost call |
| --- | --- | --- |
| `bpost_get_connection_status` | Which of the four services are configured, which tools depend on each, whether writes are on. | none |
| `bpost_get_order` | One order by reference: boxes with status, barcode, product, receiver or pick-up point. | Shipping Manager `GET /{accountId}/orders/{reference}` |
| `bpost_get_product_configuration` | Products the account may ship with, price per weight band and country (euro cents), enabled options. | Shipping Manager `GET /{accountId}/productconfig` |
| `bpost_get_box_label` | The existing label of one printed box as PDF or PNG (reprint). | Shipping Manager `GET /{accountId}/boxes/{barcode}/labels/{size}` |
| `bpost_track_parcel` | Scan history, latest status, delivered or not, addressee, pick-up point, public tracking link. | Track & Trace `GET /item/{barcode}/trackingInfo` |
| `bpost_build_tracking_link` | The public tracking link for a barcode and postal code. | none |
| `bpost_explain_status_code` | Meaning of a status code such as `L00` or `U01`, from the manual's status list. | none |
| `bpost_find_pickup_points` | Nearest post offices, post points, parcel points and lockers with distance and opening hours. | GeoLocator `Function=search` |
| `bpost_get_pickup_point` | One point by ID: address, coordinates, opening hours, holiday closure. | GeoLocator `Function=info` |
| `bpost_validate_address` | Verdict, issues per field and bpost's corrected version for up to 100 Belgian addresses. | Address validation `POST /validateAddresses` |

Write tools, only with `BPOST_ALLOW_WRITE=1`:

| Tool | What it does | bpost call |
| --- | --- | --- |
| `bpost_create_order` | Writes: creates a domestic order with one or more boxes (home, pick-up point or parcel locker). | Shipping Manager `POST /{accountId}/orders/` |
| `bpost_create_order_labels` | Writes: prints labels for the unprinted boxes of an order. bpost assigns barcodes and sets the boxes to PRINTED. | Shipping Manager `GET /{accountId}/orders/{reference}/labels/{size}` |
| `bpost_update_order_status` | Writes: sets the unprinted boxes of an order to OPEN, ON-HOLD or CANCELLED. | Shipping Manager `POST /{accountId}/orders/{reference}` |

Printing labels for an order is an HTTP GET at bpost, but it changes the order, so this server treats it as a write.
Options on an order can make bpost send e-mail or SMS to the receiver and collect cash on delivery; that is why order
creation is write-gated and its description tells the agent to confirm with the user first.

Not covered: international orders (customs data), bulk labels for several orders in one call, the announcement API
and LCI/EDI files, and the GeoLocator "all service points" download.

## Sources

Everything in this package was built from bpost's own documentation:

* [bpack integration manual, example requests and XSDs](https://bpost.freshdesk.com/support/solutions/articles/4000037653)
  (manual v3.3.35 of 26/05/2026, "SHM API v3-v5 examples", "XSDs XML v1.0.9"). Shipping Manager API: sections B.3 and
  C.3. GeoLocator: section B.4.1. Track & Trace API: section E.3.4. Status codes: section E.6.2. Headers: annex F.4.
* [Web service and widgets for address validation](https://bpost.be/en/addressing-web-service-widgets-address-validation)
  and the [Address Formatting and Validation API Manual v1.7](https://www.bpost.be/sites/default/files/address/bpost_Address_Formatting_and_Validation_API_Manual_v1.7.zip).
* [Account ID and passphrase](https://bpost.freshdesk.com/support/solutions/articles/4000061189-account-id-and-passphrase).

### Unverified

These points could not be confirmed against a live bpost account, or the two official sources disagree:

* **Unverified:** the `Accept` header for `bpost_get_order`. The manual (C.3.5.3 and annex F.4) says
  `application/vnd.bpost.shm-order-v3.3+XML`, which is the default here. The v5 example zip says `v3.5`. If bpost
  answers HTTP 406, set `BPOST_ORDER_READ_MEDIA_TYPE=application/vnd.bpost.shm-order-v3.5+XML`.
* **Unverified:** the example zip still shows the older host `api.bpost.be`. This server uses
  `https://shm-rest.bpost.cloud/services/shm` from the current manual. Override with `BPOST_SHM_BASE_URL` if needed.
* **Unverified:** the error body of the Track & Trace API, the GeoLocator and the address validation service. The
  manuals do not document them, so on a non-2xx answer the tool returns the HTTP status and the raw body text.
* **Unverified:** rate limits. None of the manuals state one.
* **Unverified:** the option behind the `language` input of `bpost_validate_address`. bpost's sample request in the
  v1.7 zip sends `DesiredAddressLanguage` (with `nl`, the only value shown), while the OpenAPI file in the same zip
  names the option `IncludeDesiredAddressLanguage`. This server sends `DesiredAddressLanguage`, as in the sample.
  Leave `language` out if bpost ignores or rejects it.
* **Unverified:** the `IncludeFormatting`, `IncludeSuggestions` and similar options are sent as the strings `"true"`
  and `"false"`, as in bpost's sample requests; the OpenAPI file types them as booleans.
* **Unverified:** the product name to use for parcel locker boxes. bpost's own sample uses `bpack 24h Pro` inside
  `at24-7`, while the product configuration sample lists `bpack 24/7`. Check `bpost_get_product_configuration` on
  your account.

## Get API access

You need a bpost parcels contract. bpost's account ID article sends new customers to a contact form on bpost.be,
after which a sales representative gets in touch; the account ID comes with the contract.

### 1. Account ID and Shipping Manager passphrase

Source: [Account ID and passphrase](https://bpost.freshdesk.com/support/solutions/articles/4000061189-account-id-and-passphrase).

1. Your **account ID** is the six-digit number bpost gave you with the contract.
2. Log in to the bpost portal at [www.bpost.be](https://www.bpost.be) with your Shipping Manager e-mail and password.
3. Click **Shipping Manager**, then open the **Admin** tab.
4. If the contract has several account IDs, click the pencil icon next to the one you want.
5. Open **General Settings** and set the **passphrase** (at most 30 characters). This is not your portal password.
6. In the same Admin panel, check the sender address and the products under "Delivery settings". The API can only
   create orders for products enabled there.
7. Put the values in `BPOST_ACCOUNT_ID` and `BPOST_PASSPHRASE`.

If the Shipping Manager link is greyed out, bpost asks you to contact your account manager or the Service Centre
(+32 (0)2 201 11 11).

### 2. Track & Trace password

The Track & Trace API uses the account ID as user name and a separate password. The manual (E.3.4.2) says the
password "can be requested by sending an e-mail to esolutions@bpost.be". Put it in `BPOST_TRACKING_PASSWORD`.

### 3. GeoLocator key

Every GeoLocator request needs an `x-api-key` header (manual B.4.1.0). Request the key from
esolutions@bpost.be with your account ID and account name. Put it in `BPOST_GEOLOCATOR_API_KEY`.

### 4. Address validation key

The address manual says an API key is required and asks you to request it from addressvalidation@bpost.be. Put it in
`BPOST_ADDRESS_API_KEY`. Read bpost's
[general terms for the address validation services](https://bpost.be/en/webservice-general-terms-and-conditions) first.

You can start with only step 1. `bpost_get_connection_status` shows which services are ready.

## Environment

All variables are listed in [.env.example](.env.example).

| Variable | Needed | Meaning |
| --- | --- | --- |
| `BPOST_ACCOUNT_ID` | yes | Six-digit bpost account ID |
| `BPOST_PASSPHRASE` | Shipping Manager tools | Web service passphrase from the Admin panel |
| `BPOST_TRACKING_PASSWORD` | `bpost_track_parcel` | Track & Trace API password |
| `BPOST_GEOLOCATOR_API_KEY` | pick-up point tools | GeoLocator `x-api-key` |
| `BPOST_ADDRESS_API_KEY` | `bpost_validate_address` | Address validation `x-api-key` |
| `BPOST_ALLOW_WRITE` | no | `1` enables the write tools |
| `BPOST_CALLER_NAME` | no | CallerName sent with address validation requests |
| `BPOST_CACHE_SECONDS` | no | Cache for product configuration and GeoLocator (default 300, 0 = off) |
| `BPOST_ORDER_READ_MEDIA_TYPE` | no | `Accept` header for retrieving an order |
| `BPOST_SHM_BASE_URL`, `BPOST_TRACKING_BASE_URL`, `BPOST_GEOLOCATOR_BASE_URL`, `BPOST_ADDRESS_BASE_URL` | no | Override a service URL (https only) |
| `MCP_ACCESS_KEY` | HTTP only | Shared secret, min 16 characters (`openssl rand -hex 32`) |
| `PORT` | HTTP only | Default 3000 |

## Run it locally

```bash
cd packages/bpost
npm install
npm run build
npm test          # offline, bpost's documented sample responses, no network
```

### Claude Desktop

In `claude_desktop_config.json` (Settings > Developer > Edit Config):

```json
{
  "mcpServers": {
    "bpost": {
      "command": "node",
      "args": ["/ABSOLUTE/PATH/belgian-mcp/packages/bpost/dist/stdio.js"],
      "env": {
        "BPOST_ACCOUNT_ID": "123456",
        "BPOST_PASSPHRASE": "your-passphrase",
        "BPOST_TRACKING_PASSWORD": "your-tracking-password",
        "BPOST_GEOLOCATOR_API_KEY": "your-geolocator-key",
        "BPOST_ADDRESS_API_KEY": "your-address-key"
      }
    }
  }
}
```

Once the package is published to npm you can use `"command": "npx", "args": ["-y", "@belgian-mcp/bpost"]` instead.

### Claude Code

```bash
claude mcp add bpost \
  -e BPOST_ACCOUNT_ID=123456 \
  -e BPOST_PASSPHRASE=your-passphrase \
  -- node /ABSOLUTE/PATH/belgian-mcp/packages/bpost/dist/stdio.js
```

Add `-e BPOST_ALLOW_WRITE=1` only when the agent should be able to create orders and print labels.

## Run it remote

HTTP mode serves streamable HTTP (stateless, JSON responses) at:

* `POST /mcp` with `Authorization: Bearer <MCP_ACCESS_KEY>`, or
* `POST /mcp/<MCP_ACCESS_KEY>` for clients that only accept a URL (for example a claude.ai custom connector).

It refuses to start without `MCP_ACCESS_KEY`. `GET /health` reports which services and the key are configured,
without revealing them.

### Any Node host (Railway, Fly.io, Render, a VM, Docker)

```bash
npm install && npm run build
BPOST_ACCOUNT_ID=... BPOST_PASSPHRASE=... MCP_ACCESS_KEY=$(openssl rand -hex 32) PORT=3000 npm start
```

Put it behind HTTPS. Then add `https://your-host/mcp/<MCP_ACCESS_KEY>` as a custom connector in Claude.

### Vercel

`vercel.json` and `api/index.js` are included: Vercel runs `npm run build` and serves the Express app from
`dist/http.js` as one function (region `fra1`, close to Belgium).

1. Import the repository in Vercel and set **Root Directory** to `packages/bpost`.
2. Add the environment variables `BPOST_ACCOUNT_ID`, `BPOST_PASSPHRASE`, `MCP_ACCESS_KEY` and the keys of the other
   services you use.
3. Deploy, then open `https://<project>.vercel.app/health`: `bpost_configured` and `mcp_access_key_configured`
   should both be `true`.
4. Connector URL: `https://<project>.vercel.app/mcp/<MCP_ACCESS_KEY>`.

On Vercel the server cannot refuse to boot, so without `MCP_ACCESS_KEY` every `/mcp` request answers 401.

## Hosted on mcp.vandam.ai

Endpoint: `https://mcp.vandam.ai/bpost/mcp`. It runs with your own bpost credentials, sent as headers on every
request and never stored: `X-Bpost-Account-Id` plus `X-Bpost-Passphrase` (Shipping Manager),
`X-Bpost-Tracking-Password` (Track & Trace) and `X-Bpost-Geolocator-Api-Key` (pick-up points), and/or
`X-Bpost-Address-Api-Key` (address validation). Send the ones for the services you use. Hosted routes are
read-only: the write tools are never registered there.

## Security notes

* No credential appears in tool output or in `/health`; tests check this.
* User input is XML-escaped before it goes into an order document, and URL-encoded in paths and query strings.
* Anyone with the MCP URL (or bearer token) can read the account's orders and tracking data, which include names
  and addresses of receivers. With `BPOST_ALLOW_WRITE=1` they can also create shipments on the bpost contract. Keep
  `MCP_ACCESS_KEY` secret and rotate it if it leaks; you can change the passphrase in the Shipping Manager Admin
  panel at any time.
* Label files are returned as attached content (PDF as an embedded resource, PNG as an image). They contain the
  receiver's address.
