# @belgian-mcp/octopus

MCP server for [Octopus](https://www.octopus.be), the online bookkeeping package used by many Belgian accountants
and small companies. It lets an AI agent answer questions such as "who still owes us money", "what did we book on
613 this quarter" or "what was booked this week", straight from an Octopus dossier.

* **Read-only by default.** The 19 read tools are always there. The two write tools exist only when
  `OCTOPUS_ALLOW_WRITE=1` is set. `src/client.ts` holds an allowlist (`OPERATIONS`) of the Octopus operations this
  server may call; anything else (deleting journals, closing bookyears, payments, sending invoices) is refused before
  a request leaves the process.
* Built from the vendor's OpenAPI document. A test checks every request against it.
* Two transports: stdio (Claude Desktop, Claude Code, Cursor) and streamable HTTP at `/mcp` (remote connectors).
* Answers are cached, because Octopus limits most operations to a small number of calls per day (see below).

See [AGENTS.md](AGENTS.md) for what an agent should know about Octopus data before using these tools.

## Tools

| Tool | What comes back | Octopus operation | Calls per day |
| --- | --- | --- | --- |
| `octopus_list_dossiers` | The dossiers (companies) the login can open. Use first to test the connection. | `GET /dossiers` | 150 |
| `octopus_list_bookyears` | Bookyears with dates, closed flag and numbered periods. | `GET /dossiers/{id}/bookyears` | 24 |
| `octopus_list_journals` | Journals of a bookyear: key, type, name, last document number. | `GET .../bookyears/{id}/journals` | 24 |
| `octopus_list_accounts` | Chart of accounts of a bookyear, filter by number prefix or text. | `GET .../accounts` | 2 |
| `octopus_list_account_balances` | Amount per ledger account and period, optionally only changes since a moment. | `GET .../accounts/amounts/modified` | 48 |
| `octopus_list_vat_codes` | VAT codes with kind, percentage and default sales account. | `GET .../vatcodes` | 2 |
| `octopus_list_cost_centres` | Cost centres with name and closed flag. | `GET .../costcentres` | 2 |
| `octopus_search_relations` | Customers and suppliers by name, VAT number or ID. | `GET .../relations?name=...` | 400 |
| `octopus_list_relations` | All active relations, optionally only clients or suppliers. | `GET .../relations` | 2 |
| `octopus_list_open_receivables` | Unpaid customer documents with total, aging and largest relations. | `POST .../reports/clients/open` | 24 |
| `octopus_list_open_payables` | Unpaid supplier documents with total, aging and largest relations. | `POST .../reports/suppliers/open` | 24 |
| `octopus_list_customer_history` | Every booking on one customer's account in a period range. | `POST .../reports/clients/history` | 24 |
| `octopus_list_supplier_history` | Every booking on one supplier's account in a period range. | `POST .../reports/suppliers/history` | 24 |
| `octopus_list_account_history` | Every booking on one ledger account in a period range. | `POST .../reports/accounts/history` | 24 |
| `octopus_get_booking` | One booked document with all its lines. | `GET .../buysellbookings` or `GET .../financialdiversbookings` | 10 each |
| `octopus_list_modified_bookings` | Booking lines created or changed since a moment. | `GET .../bookyears/{id}/bookings/modified` | 48 |
| `octopus_get_journal_balance` | Balance of one financial journal (bank or cash). | `GET .../bookyears/{id}/journals/{journalKey}` | 24 |
| `octopus_list_unbalanced_invoices` | Invoices not yet matched with a payment, with relation names. | `GET .../bank/invoices` | 48 |
| `octopus_list_reminders` | Reminder information per relation. Nothing is sent. | `GET .../rappels` | 400 |
| `octopus_upsert_relation` | **Write.** Creates a customer or supplier, or updates an existing one. | `PUT .../relations` | 400 |
| `octopus_create_booking` | **Write.** Books one purchase or sales document with its ledger lines. | `POST .../buysellbookings` | 400 |

The report operations use `POST` but only read. The daily limits are the "Maximum allowed calls per day" values in
the operation descriptions of the OpenAPI document. The documentation does not say whether they count per dossier,
per user or per software house (**unverified**).

Not wrapped on purpose: payment lists and bank envelopes (money movement), sending invoices by mail or Peppol,
deleting journals and balancings, closing bookyears, CODA and SODA import, and the separate management, file sync and
file import APIs.

## Get API access

Octopus documents its API at <https://login.octopus.be/manual/NL/manual-api.htm> and the reference at
<https://service.inaras.be/octopus-rest-api/swagger/>. You need two things
([Requirements](https://login.octopus.be/manual/NL/api_gettingstarted-requirements.htm)):

1. **A software house ID.** Every integration has one. Send a mail to `support@octopus.be` or
   `webservice@octopus.be` with: company name, name of the software, street and number, country, postal code, city,
   contact person, telephone, email address, preferred language. Octopus answers with the ID (a UUID). It identifies
   the integration, not the bookkeeping, so one ID works for all your dossiers. Octopus can switch an ID off when the
   webservice is misused.
2. **An Octopus login with the webservice module.** For company users (U and K users) the module is on by default
   and included in the subscription. For accounting firm users (B users) it has to be activated separately. A
   sub-user can be used to limit the integration to the dossiers it needs. A firm may not create sub-users on
   its own account to give clients API access; the client then needs its own licence.

Then:

3. Put the ID in `OCTOPUS_SOFTWARE_HOUSE_UUID` and the login in `OCTOPUS_USER` and `OCTOPUS_PASSWORD`.
4. Start the server and call `octopus_list_dossiers`. Put the ID of the dossier you want in `OCTOPUS_DOSSIER_ID`, or
   pass `dossierId` per call when the login can open several dossiers.

To try the API without real books, ask for a demo dossier: on <https://www.octopus.be/nl/> choose "Probeer gratis",
select "Andere" and say you are a developer integrating with the webservice
([manual](https://login.octopus.be/manual/NL/api_requestdevelopmentdossier.htm)).

Octopus also offers OAuth (authorization code, `https://service.inaras.be/octopus-oauth/authorize` and `/token`),
which needs a redirect URL registered with the software house ID. This server does not implement it; it logs in with
the user name and password, the method Octopus calls basic authentication.

## How it authenticates

`POST /authentication` with the `softwareHouseUuid` header and `{ "user", "password" }` returns a token that is valid
for 10 minutes. `POST /dossiers?dossierId=...` with that token in the `Token` header returns a dossier token, also
valid for 10 minutes, which every dossier call carries in the `dossierToken` header. The server keeps both for 9
minutes and renews them once when a call answers 401.

## Environment

All variables are listed in [.env.example](.env.example).

| Variable | Needed | Meaning |
| --- | --- | --- |
| `OCTOPUS_SOFTWARE_HOUSE_UUID` | yes | Software house ID from Octopus support |
| `OCTOPUS_USER` | yes | Octopus user name |
| `OCTOPUS_PASSWORD` | yes | Password of that user |
| `OCTOPUS_DOSSIER_ID` | no | Default dossier; tools also take `dossierId` |
| `OCTOPUS_LOCALE_ID` | no | Language of Octopus's error messages: 0 dossier default, 1 NL, 2 FR, 3 EN, 4 DE |
| `OCTOPUS_ALLOW_WRITE` | no | `1` adds the two write tools |
| `OCTOPUS_CACHE_SECONDS` | no | Cache for read answers (default 600, 0 = off) |
| `OCTOPUS_REFERENCE_CACHE_SECONDS` | no | Cache for the lists limited to 2 calls per day (default 43200) |
| `OCTOPUS_BASE_URL` | no | Override of `https://service.inaras.be/octopus-rest-api/v1` |
| `MCP_ACCESS_KEY` | HTTP only | Shared secret, min 16 characters (`openssl rand -hex 32`) |
| `PORT` | HTTP only | Default 3000 |

## Run it locally

```bash
cd packages/octopus
npm install
npm run build
npm test          # offline, synthetic fixtures checked against the OpenAPI document, no network
```

### Claude Desktop

In `claude_desktop_config.json` (Settings > Developer > Edit Config):

```json
{
  "mcpServers": {
    "octopus": {
      "command": "node",
      "args": ["/ABSOLUTE/PATH/belgian-mcp/packages/octopus/dist/stdio.js"],
      "env": {
        "OCTOPUS_SOFTWARE_HOUSE_UUID": "your-software-house-id",
        "OCTOPUS_USER": "your-octopus-user",
        "OCTOPUS_PASSWORD": "your-octopus-password",
        "OCTOPUS_DOSSIER_ID": "12345"
      }
    }
  }
}
```

Once the package is published to npm you can use `"command": "npx", "args": ["-y", "@belgian-mcp/octopus"]` instead.

### Claude Code

```bash
claude mcp add octopus \
  -e OCTOPUS_SOFTWARE_HOUSE_UUID=your-software-house-id \
  -e OCTOPUS_USER=your-octopus-user \
  -e OCTOPUS_PASSWORD=your-octopus-password \
  -e OCTOPUS_DOSSIER_ID=12345 \
  -- node /ABSOLUTE/PATH/belgian-mcp/packages/octopus/dist/stdio.js
```

## Run it remote

HTTP mode serves streamable HTTP (stateless, JSON responses) at:

* `POST /mcp` with `Authorization: Bearer <MCP_ACCESS_KEY>`, or
* `POST /mcp/<MCP_ACCESS_KEY>` for clients that only accept a URL (for example a claude.ai custom connector).

It refuses to start without `MCP_ACCESS_KEY`. `GET /health` reports whether Octopus and the key are configured and
whether writes are on, without revealing any secret.

### Any Node host (Railway, Fly.io, Render, a VM, Docker)

```bash
npm install && npm run build
OCTOPUS_SOFTWARE_HOUSE_UUID=... OCTOPUS_USER=... OCTOPUS_PASSWORD=... OCTOPUS_DOSSIER_ID=... \
  MCP_ACCESS_KEY=$(openssl rand -hex 32) PORT=3000 npm start
```

Put it behind HTTPS. Then add `https://your-host/mcp/<MCP_ACCESS_KEY>` as a custom connector in Claude.

A long-running host is the better choice for Octopus: the cache lives in the process, and the lists that Octopus
allows only twice per day (accounts, VAT codes, cost centres, all relations) are lost whenever a serverless instance
is recycled.

### Vercel

`vercel.json` and `api/index.js` are included: Vercel runs `npm run build` and serves the Express app from
`dist/http.js` as one function (region `fra1`, close to Belgium).

1. Import the repository in Vercel and set **Root Directory** to `packages/octopus`.
2. Add the environment variables `OCTOPUS_SOFTWARE_HOUSE_UUID`, `OCTOPUS_USER`, `OCTOPUS_PASSWORD`,
   `OCTOPUS_DOSSIER_ID` and `MCP_ACCESS_KEY`.
3. Deploy, then open `https://<project>.vercel.app/health`: `octopus_configured` and `mcp_access_key_configured`
   should both be `true`.
4. Connector URL: `https://<project>.vercel.app/mcp/<MCP_ACCESS_KEY>`.

On Vercel the server cannot refuse to boot, so without `MCP_ACCESS_KEY` every `/mcp` request answers 401.

## Hosted on mcp.vandam.ai

Use it without running anything yourself at `https://mcp.vandam.ai/octopus/mcp`. Send your own Octopus credentials as headers on every request:

- `X-Octopus-Software-House-Uuid`: your software house ID
- `X-Octopus-User`: the Octopus login with the webservice module
- `X-Octopus-Password`: its password
- `X-Octopus-Dossier-Id` (optional): default dossier
- `X-Octopus-Locale-Id` (optional): language of Octopus's error messages

Nothing is stored; each request logs in with the credentials it carries, and tokens and cache live only for that request. Hosted routes are read-only: the write tools are never listed there, whatever `OCTOPUS_ALLOW_WRITE` says. Because the cache does not survive between requests, the lists Octopus allows only twice per day are best fetched once per conversation.

## Errors

On any answer outside 2xx a tool returns an error with the HTTP status, the operation and Octopus's own message, for
example `Octopus returned HTTP 403 for insertBuySellBooking: ...`. The one exception is the 404 that the OpenAPI
document defines as "nothing found" for list operations: the tool then returns an empty list and puts Octopus's
message in `note`. `GET .../bank/invoices` has no such 404 in the OpenAPI document, so a 404 there is reported as an
error.

## Unverified

The server was built from the public documentation and tested offline. No Octopus account was available, so these
points were not confirmed against a live dossier:

* The full login, dossier token and data flow with real credentials. Only the public calls were tried: the sample
  error (`GET /error`), the version (`GET /about/version`) and the 401 for a dummy token.
* Whether the amount in `octopus_list_account_balances` is the movement of a period or a running balance, and the
  sign convention of amounts in the reports. The OpenAPI document gives no description for these fields.
* Whether the open item reports include documents from bookyears before the range you give.
* Which invoices `GET .../bank/invoices` covers (purchases, sales or both) and how `GET .../rappels` uses the
  expiration date. Both operations have a one-line description only.
* How Octopus answers when a daily limit is exceeded (status code and message), and whether limits count per dossier,
  per user or per software house.
* The manual's "Common pitfalls" page says session cookies must be kept between calls, while the same manual calls
  the REST API sessionless. The server follows the OpenAPI document and sends tokens in headers only.
* The manual's error example uses the field names `octopusErrorCode`, `description` and `technicalDescription`; the
  OpenAPI document and the live sample error use `errorCode`, `errorMessage` and `technicalInfo`. The server reads
  both, so the message reaches the agent either way.
* The journal type shown by `octopus_list_journals` is derived from the first letter of the journal key (A, V, F, D),
  following the examples in the OpenAPI document.

## Security notes

* The password, the software house ID and the tokens never appear in tool output or in `/health`; tests check this.
* Anyone with the MCP URL (or bearer token) can read the books of every dossier the Octopus user can open. Use a
  sub-user limited to the dossiers you need, keep `MCP_ACCESS_KEY` secret and rotate it if it leaks.
* Leave `OCTOPUS_ALLOW_WRITE` unset unless an operator wants the agent to create relations and book documents.
  A booking in Octopus is a real accounting entry; the agent should confirm the figures with the user first.
