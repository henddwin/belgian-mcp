# WinBooks on Web MCP server

An MCP server for [WinBooks on Web](https://www.winbooks.be), the online accounting and invoicing package that many
Belgian SMEs and accounting firms use. It lets an AI agent read one folder (dossier): customers, suppliers, the chart of
accounts, journals, book periods, journal entries, transactions per account or per party, open items and invoicing
documents. It is read-only unless you turn writing on.

It talks to the WinBooks on Web REST API, documented in the WinBooks
[Developers space](https://help-winbooks.atlassian.net/wiki/spaces/DEV/pages/3211271/WinBooks+on+Web+Rest+API).
This server is for WinBooks on Web only. WinBooks Classic (the Windows product) and WinBooks Connect have other
interfaces and are not covered.

## Tools

| Tool | What it returns | Writes |
|---|---|---|
| `winbooks_check_connection` | Whether the exchange token works and the folder is reachable. | no |
| `winbooks_list_customers` | Customers by code or part of the name, with VAT number, VAT regime, payment code and reminder state. | no |
| `winbooks_get_customer` | One customer with addresses, contacts and bank accounts. | no |
| `winbooks_list_suppliers` | Suppliers by code or part of the name. | no |
| `winbooks_get_supplier` | One supplier with addresses, contacts and bank accounts. | no |
| `winbooks_list_gl_accounts` | General ledger accounts, optionally by code prefix. | no |
| `winbooks_get_gl_account` | One general ledger account by code. | no |
| `winbooks_list_journals` | Accounting journals with code, name and type. | no |
| `winbooks_list_book_periods` | Book periods with dates, closing flags and VAT state. | no |
| `winbooks_list_vat_codes` | VAT codes of the folder. | no |
| `winbooks_list_entries` | Journal entries (document headers) by journal, date or number. | no |
| `winbooks_get_entry` | One journal entry with all its lines. | no |
| `winbooks_list_account_transactions` | Lines booked on one general ledger account, with debit, credit and balance. | no |
| `winbooks_list_party_transactions` | Lines booked on the central account of one customer or supplier, matched or not. | no |
| `winbooks_list_open_items` | Unmatched customer or supplier lines with days overdue and a total per party (unverified filter, see below). | no |
| `winbooks_list_documents` | Invoicing documents (orders, invoices, credit notes) by party, journal or date. | no |
| `winbooks_get_document` | One invoicing document with lines and addresses. | no |
| `winbooks_list_items` | Articles of the invoicing module. | no |
| `winbooks_get_record` | Any object of the object model by code or id (Third, PayCode, Currency, Country, ...). | no |
| `winbooks_query_records` | A criteria search on any object type, with joins, selected properties and ordering. Read-only. | no |
| `winbooks_create_customer` | Creates a customer with its third party and one address. Refuses when the code exists. | yes |

Write tools exist only when `WINBOOKS_ALLOW_WRITE=1`. Their description starts with "Writes:". This server has no tool
that books entries, sends documents or moves money.

## Get API access

You do not need a partner contract. A user of the licence with at least the "License Admin" level grants the access
inside WinBooks on Web
([Grant an access to your license](https://help-winbooks.atlassian.net/wiki/spaces/DEV/pages/3211274/Grant+an+access+to+your+license)).

1. Log in to a folder with a License Admin user.
2. Open **Control Panel > Company > External applications** and click **Add**.
3. Fill in the form. The e-mail address you enter is the one the API connection uses (`WINBOOKS_EMAIL`). Tick
   **Trusted application** only for development or testing, as the documentation describes. Set an expiration date if
   you want the access to end by itself.
4. Click **Add & Send**. WinBooks sends an e-mail to that address with the location of the API (`WINBOOKS_API_HOST`)
   and the **exchange token** (`WINBOOKS_EXCHANGE_TOKEN`).
5. Note the code of the folder you want to read (`WINBOOKS_FOLDER`), for example `PARFIWEB_DEMO`.

The exchange token opens every folder of the licence that the grant covers. Treat it like a password. The licence admin
can revoke it at any time by deleting the external application in the same screen.

How the server uses it
([Use the Exchange Token](https://help-winbooks.atlassian.net/wiki/spaces/DEV/pages/3211277/Use+the+Exchange+Token)):
it sends `POST {host}/OAuth20/Token` with `Authorization: Basic <base64 of the e-mail>` and the form fields
`grant_type=exchange_token` and `code=<exchange token>`, and receives an access token and a refresh token. Every data
request then carries `Authorization: Bearer <access token>`. The tokens are kept in `TOKEN_DIR`
(default `~/.belgian-mcp/winbooks/winbooks-tokens.json`, readable only by you).

## Run it locally

Node 22 or newer.

```bash
cd packages/winbooks
cp .env.example .env      # fill in host, e-mail, exchange token and folder
npm install
npm run build
npm run auth              # checks the exchange token and the folder
npm start                 # stdio server
```

Claude Desktop, Claude Code or Cursor (`mcpServers` entry):

```json
{
  "mcpServers": {
    "winbooks": {
      "command": "node",
      "args": ["/absolute/path/to/packages/winbooks/dist/stdio.js"],
      "env": {
        "WINBOOKS_API_HOST": "https://rapi.winbooksonweb.be",
        "WINBOOKS_EMAIL": "you@example.be",
        "WINBOOKS_EXCHANGE_TOKEN": "...",
        "WINBOOKS_FOLDER": "YOUR_FOLDER_CODE"
      }
    }
  }
}
```

Use the host from your access e-mail. `https://rapi.winbooksonweb.be` is the host in the documentation's examples.

## Run it remote

```bash
MCP_ACCESS_KEY=$(openssl rand -hex 24) npm run start:http
```

The server listens on `PORT` (default 3000) at `/mcp` (streamable HTTP, stateless). Every request needs the key, as
`Authorization: Bearer <key>` or in the path as `/mcp/<key>`. The server refuses to start without `MCP_ACCESS_KEY`
(at least 16 characters). `/health` answers without a key and shows only whether write tools are on. Put it behind
HTTPS. The token file must be writable (`TOKEN_DIR`).

## Hosted on mcp.vandam.ai

`https://mcp.vandam.ai/winbooks/mcp` runs this server without installing anything. Send your own access on every
request as headers: `X-Winbooks-Api-Host`, `X-Winbooks-Email` and `X-Winbooks-Exchange-Token` (required), and
optionally `X-Winbooks-Folder` and `X-Winbooks-Refresh-Token`. Nothing is stored. The host must be an https WinBooks API
host (`winbooksonweb.be` or `winbooksapis.be`). Hosted routes are read-only: the write tools are never offered there.

## Environment variables

See [.env.example](.env.example). `WINBOOKS_API_HOST`, `WINBOOKS_EMAIL` and `WINBOOKS_EXCHANGE_TOKEN` are required.
`WINBOOKS_FOLDER` is the default folder; every tool also takes a `folder` argument, so one grant can serve several
folders of the same licence.

## Errors

When WinBooks answers with an error, the tool returns the HTTP status and the body WinBooks sent, for example
`WinBooks GET /app/Customer/NOPE/Folder/DEMO failed (404): ...`. Read requests are retried up to three times on a 5xx
answer or a network error. Write requests are never retried. A 401 makes the server renew the access token once and
repeat the request.

## Unverified

The public documentation dates from 2018 and does not state everything. These points were not confirmed on a WinBooks
page and were not tested against a live folder. Check them on your folder before you rely on them.

- **Refresh request.** The documentation says a refresh token exists and does not expire, but does not show the
  request. This server sends `grant_type=refresh_token` with the refresh token in the `code` field, as the open-source
  [whitecube PHP client](https://github.com/whitecube/winbooks-on-web-php-client) does. If WinBooks rejects it (400,
  401 or 403) the server logs in again with the exchange token, which is the documented request.
- **Whether an exchange token can be traded more than once.** The documentation does not say.
- **Current host.** The documentation uses `https://rapi.winbooksonweb.be`. The whitecube client uses
  `https://prd.winbooksapis.be/wow/v2/`. The access e-mail is the authority, so the host has no default.
- **`Like` wildcard.** Name search and account prefix search use the documented `Like` operator (16) with `%` as the
  wildcard. The documentation lists the operator but shows no example value; the whitecube client's README uses
  `%Vlad%`.
- **Unmatched condition.** In the documented samples an unset foreign key comes back as the empty GUID
  (`00000000-0000-0000-0000-000000000000`), not as null. Open items therefore ask for `GLMatch_Id` is null (operator
  10) **or** equal to the empty GUID, wrapped in the `Or` operator (19). The documentation lists `Or` but only shows
  the shape of `Not` (21: the inner condition in `Values`, empty `PropertyName`). `Or` is assumed to work the same way.
  If WinBooks rejects it, the tool returns the error; it does not fall back to another query.
- **Party lines only on the central account.** The documented sales booking puts `Customer_Id` on every line of the
  invoice (customer, revenue and VAT line). The party statement and the open items therefore keep only lines whose
  `GLAccount_Id` equals the party's central account (`GLAccount2_Id`, "GLAccountCentral" in the Customer table), with
  the `EqProperty` operator (1) and `OtherPropertyName`. The operator is in the documented list and is used the same
  way by the whitecube client, but no WinBooks page shows an example. A customer or supplier without a central account
  set on its record returns no lines.
- **Open item definition.** "Open" here means a line on the party's central account without a match (`GLMatch`). The
  documentation describes `GLMatch` as the matching reference but does not define open items. A partly matched line
  may count as matched.
- **Supplier object.** The documentation confirms the `Supplier` type and its use in joins, but has no property table
  for it. The supplier tools assume it mirrors `Customer` (`Code`, `Third`, `IsHidden`).
- **Plural names not shown literally.** The documentation shows `Customers`, `GLAccounts`, `Journals`, `BookPeriods`,
  `GLTransHeaders`, `GLTranss`, `DocumentHeaders`, `Items` and `VatAccounts`. `Suppliers` follows the same rule
  (singular plus "s") but is not shown.
- **Joins not shown literally.** `Customer` joined to `GLTrans` and to `DocumentHeader`, `JournalLog` joined to
  `DocumentHeader`, and `Third` joined to `Customer` follow the documented join pattern (shown for `Supplier`,
  `Journal`, `BookPeriod` and `Third` on `Address`) but are not in the examples.
- **`ContinuePath` on criteria searches.** Chunks of 100 objects with a `ContinuePath` header are documented for GET.
  The server handles the header on every request, and merges chunks by `Id` (or `ID`, as the chunking example
  writes it) or `Code`, as the documentation asks.
- **Create customer on older versions.** The body follows the documented example for WinBooks on Web 2.5 and newer.
- **Rate limits.** None are documented.

## Tests

```bash
npm test          # offline, synthetic fixtures shaped after the documented samples
npm run typecheck
```

## Licence

MIT. Not affiliated with WinBooks or Exact.
