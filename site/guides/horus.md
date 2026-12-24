# Horus

Checked on 24 December 2026 against the official documentation at
[docs.horus-software.be](https://docs.horus-software.be/docs/welcome) (pages dated 9 October 2026) and the Horus
website.

## What it is

Horus Office is Belgian online accounting software made by Horus Software in Liège (Sq. des Conduites d'Eau 9-10,
4031 Liège, as printed in the site footer), for accounting firms ("fiduciaires") and SMEs. Falco is its companion app
for the firm's clients: they consult and pay invoices, send reminders and make invoices, quotes and credit notes
([FAQ](https://www.horussoftware.be/faq/)). A Horus customer is a **license**: one fiduciary or one SMB, each with its
own database ([data model](https://docs.horus-software.be/docs/data-model)).

## Why there is no server in this library

The API is public and well documented, but two things stop an honest server today:

- **Credentials come from Horus by e-mail.** Every application is registered as an "integration" (an OAuth 2 client).
  You ask for it by writing to developer@horus-software.be with the subject "New Api Integration Request", the
  integration's name, a contact, what it does with the API and why, and its redirect URLs; Horus then sends a
  `client_id` and a `client_secret`
  ([register your integration](https://docs.horus-software.be/docs/register-your-integration)). There is no
  self-service sign-up, and the docs say the API "is designed for software vendors and integrators"
  ([welcome](https://docs.horus-software.be/docs/welcome)). Whether Horus also registers an integration for a single
  firm that only wants its own data, and whether it accepts a `localhost` redirect URL for a local tool, is
  **unverified**.
- **The API host differs per license and is not on a documented domain.** The authorization flow starts on
  `my-horus.com`, but every later call, including the token exchange, goes to an `api_url` that Horus returns at the
  end of the flow for the license the user picked. The docs only show it as a placeholder
  (`https://api.fiduciary.example`) and say never to hard-code it
  ([authentication overview](https://docs.horus-software.be/docs/authentication-overview)). This library requires
  that a server only sends keys to https hosts on the vendor's own domain; without a documented list of the domains an
  `api_url` can have, that check cannot be written. Which domains Horus uses for `api_url`: **unverified**.

A server can follow once Horus confirms both points. Until then, use the third-party MCP server below, or the Horus
data where it already lands (for example Silverfin, which Horus links to: [Silverfin](silverfin.md)).

## Official docs

- Developer documentation: [docs.horus-software.be](https://docs.horus-software.be/docs/welcome), with a machine
  index at [docs.horus-software.be/llms.txt](https://docs.horus-software.be/llms.txt) and an OpenAPI reference per
  method (for example [companies.list](https://docs.horus-software.be/reference/companies_list)).
- The French FAQ links these docs ([FAQ](https://www.horussoftware.be/faq/)). The Dutch FAQ still links the older
  Apiary page `horussoftwareapi.docs.apiary.io` ([vragen](https://www.horussoftware.be/nl/vragen/)), which answered
  "Apiary is temporarily unavailable" (HTTP 403) on 24 December 2026.
- The Postman collection is announced on [Testing the API](https://docs.horus-software.be/docs/testing-the-api), but
  its download link is still a placeholder (`https://REPLACE-WITH-THE-COLLECTION-URL`).
- [Changes & versioning](https://docs.horus-software.be/docs/changes-and-versioning): breaking changes are announced
  in a Changelog and by e-mail to integrators in advance.
- Support: developer@horus-software.be ([support](https://docs.horus-software.be/docs/support)).

## Auth

OAuth 2 authorization code flow ([authorization flow](https://docs.horus-software.be/docs/authorization-flow)):

1. Send the user's browser to `https://my-horus.com/fr/api/oauth2/authorize` (or `/nl/` for Dutch) with
   `client_id`, `response_type=code`, `redirect_uri` (must be registered, character for character) and a random
   `state`.
2. The user logs in, **selects a license** and grants access.
3. Horus redirects to your `redirect_uri` with `code` (valid for **2 minutes**), `state` and `api_url`. On refusal:
   `error=access_denied`.
4. Your server posts to `{api_url}/oauth2/access_token` (form-encoded) with `client_id`, `client_secret`, `code`,
   `redirect_uri` and `grant_type=auth_code`. Note: `auth_code`, not the usual `authorization_code`.
5. The answer is `{"token_type": "Bearer", "expires_in": 3600, "access_token": "...", "refresh_token": "..."}`. Every
   call then sends `Authorization: Bearer <access_token>` to the same `api_url`.

Tokens ([token lifecycle](https://docs.horus-software.be/docs/token-lifecycle)): access tokens last 1 hour. Refresh
with `grant_type=refresh_token` on the same `{api_url}/oauth2/access_token`. **Refresh tokens are single-use** and
rotate on every refresh; save the new pair before using it, and serialise refreshes per connection. Refresh tokens stay
valid until the user revokes access or uninstalls the integration. One integration can connect any number of licenses;
each connection has its own `api_url` and tokens ([authentication overview](https://docs.horus-software.be/docs/authentication-overview)).

What a user can see through the API depends on that user's access in Horus
([data model](https://docs.horus-software.be/docs/data-model)). Scopes are not mentioned in the docs.

## MCP server

- **Official**: none found. The Horus website and docs do not mention MCP, and the official MCP registry has no Horus
  accounting server (searched 24 December 2026).
- **Third party**: Peliqan (a Belgian data platform, see the [Peliqan directory entry](../directory/peliqan.json))
  offers a Horus MCP connector. Its page says it is read-only ("Peliqan never writes to Horus"), exposes 23 Horus tools
  over 21 synced tables plus 2 live lookups, keeps the Horus login on Peliqan's side, and costs €15 per connection per
  month billed yearly or €30 billed monthly, with a 7-day trial
  ([mcp.peliqan.io/connectors/horus](https://mcp.peliqan.io/connectors/horus/)). The data then sits in Peliqan's
  warehouse, not only in Horus.

## Data model in plain words

All from the [data model](https://docs.horus-software.be/docs/data-model) and
[making requests](https://docs.horus-software.be/docs/making-requests) pages.

- Methods are JSON-RPC style paths: `{api_url}/{category}.{action}`, such as `companies.list` or
  `invoices.sales.new`. `.info` and `.me` reads use `GET` with query parameters; most `.list` reads use `POST` with a
  JSON body; creates and updates use `POST`.
- **License**: `licenses.me` (the license of the signed-in user), `licenses.main` (the fiduciary or SMB license).
- **Users**: accountants in Horus Office (`IsAccountant: true`) or entrepreneurs in the mobile app. `users.me`,
  `users.list`, `users.info`.
- **Folder**: the accounting file of one company. Nearly every call needs a `FolderId`. `folders.list` takes `Mode`
  `0` (all folders) or `1` (my folders, for an accountant the ones they are responsible for) and filters such as
  `VatNumber`. Folders say which modules are on (`WithAssets`, `WithAnalytics`).
- **Fiscal years**: start and end, last VAT closure, last closure per daybook type, `IsClosed`.
- **Daybooks** (journals), with a `SearchKey` such as `ACH` or `VEN` and a `Type`: `100`/`150` purchase and purchase
  credit note, `200`/`250` sale and sale credit note, `500` bank, `590` financial, `600` miscellaneous operation.
- **Accounts**: the folder's own chart, each with a unique search key that is usually the account number (`400000`,
  `604000`, `700000`).
- **Companies**: customers, suppliers and beneficiaries (for example employees), with concentration accounts
  (for example `400000` and `440000`), payment terms and IBANs (`ibans.*`).
- **Book entries** and their **account history** lines (one line per account movement). `book-entries.list` reads one
  daybook over a period; `account-histories.list` is the general ledger across daybooks; `account-balance.list` is the
  trial balance.
- **Outstanding items**: `customers.outstanding`, `suppliers.outstanding`, `invoices.sales.outstanding.list` and
  `.info` ([outstanding items & matching](https://docs.horus-software.be/docs/outstanding-and-matching)).
- **Documents** linked to entries, and **library documents** that are not linked to any entry; both can be listed and
  downloaded.
- **Analytics**: up to 8 cost schemas per folder, cost sections and cost histories.
- Responses put the payload under `Data`; creates and updates return only `{"Id": ...}`. Related objects appear as
  `{"Type": "Companies", "Id": "..."}` ([responses & errors](https://docs.horus-software.be/docs/responses-and-errors)).

Writes exist for companies, IBANs, daybooks, accounts, cost sections, sales and purchase invoices, bank, financial and
miscellaneous operations, documents and matching (see the [llms.txt index](https://docs.horus-software.be/llms.txt)).

## Belgian specifics

- VAT numbers are written `BE0478696879` (no dots) in samples, and `companies.list` filters on `VatNumber` with an
  exact match only when `IsVatLiable` is true; a company that is not VAT-liable carries an `EnterpriseNumber` instead
  ([companies.list](https://docs.horus-software.be/reference/companies_list)). See [belgium.md](belgium.md) for the
  checksum.
- Company `Language` is one of `FR`, `NL`, `DE`, `EN`, `ES`, `PT`, `XX`
  ([companies.info](https://docs.horus-software.be/reference/companies_info)). The authorization pages exist in French
  and Dutch.
- Accounts follow the Belgian chart (PCMN): filter `account-histories.list` with `AccountSearchKeys: ["6", "7"]` for
  profit and loss ([reading accounting data](https://docs.horus-software.be/docs/reading-accounting-data)).
- Document upload accepts PDF, images, XML, CODA and SODA files for automatic processing into entries
  ([welcome](https://docs.horus-software.be/docs/welcome)).
- Sales invoice numbers can be looked up as `{DaybookSearchKey}-{Number}`, for example `VEN-202409001`
  ([outstanding items & matching](https://docs.horus-software.be/docs/outstanding-and-matching)).
- Horus also works in Luxembourg (the site has a [Luxembourg page](https://www.horussoftware.be/luxembourg/)).

## Rate limits

The official docs publish no rate limit. Chift, a third-party integrator, writes that Horus caps three heavy list
endpoints at 360 requests per minute per user and answers HTTP 429 above that
([Chift Horus connector](https://docs.chift.eu/connectors/accounting/horus)); **unverified** on a Horus page.

Gzip is available on every endpoint ([making requests](https://docs.horus-software.be/docs/making-requests)).

## Gotchas

- Store `api_url` with each connection and use it for the token exchange too, not `my-horus.com`
  ([support](https://docs.horus-software.be/docs/support)).
- **Lists include unconfirmed entries by default.** Entries pushed through the API are unconfirmed until the
  accountant confirms them. Pass `ConfirmedOnly: true` for figures the accountant has validated
  ([reading accounting data](https://docs.horus-software.be/docs/reading-accounting-data)).
- **Updating an invoice or operation creates a new book entry with a new Id.** Do not track entries by Id alone;
  reconcile on daybook and entry number ([responses & errors](https://docs.horus-software.be/docs/responses-and-errors)).
- Periods are month and year (`StartMonth`, `StartYear`, `EndMonth`, `EndYear`), not dates.
- String filters match on "contains" unless the reference says otherwise; all filters must match; `null` filters are
  ignored ([making requests](https://docs.horus-software.be/docs/making-requests)).
- On `.update` of master data, `null` keeps a value and an empty string **erases** it.
- `ModifiedAfter` on `companies.list`, `book-entries.list` and `account-histories.list` allows incremental sync.
- Sideloading with `Include` works only on `book-entries.list`, `account-histories.list`, `companies.list` and
  `invoices.sales.outstanding.list` ([sideloading](https://docs.horus-software.be/docs/sideloading)).
- Errors (except auth errors) are `{"ErrorType", "Details", "Message"}`. On 401, refresh once and retry; do not retry
  a 400 as-is.
- There is no sandbox in the docs: "Requests run against the license's real database. Use a test license or a test
  folder for write operations" ([testing the API](https://docs.horus-software.be/docs/testing-the-api)). Chift says it
  can request a Horus sandbox account for its customers; whether Horus hands test licenses to other integrators is
  **unverified**.
- Check the fiscal year's closure dates before posting anything
  ([data model](https://docs.horus-software.be/docs/data-model)).

## Good first questions

- "Which customers of this folder have open invoices older than 60 days?" (`customers.outstanding`,
  `invoices.sales.outstanding.list`)
- "What is the trial balance of folder X for January to November, confirmed entries only?" (`account-balance.list`)
- "Which suppliers do we still owe money, and how much?" (`suppliers.outstanding`)
- "Which bank lines are not matched yet?" (`account-histories.list` with `NotMatchedOnly: true`)
- "Is the VAT period for Q3 closed in this folder?" (`fiscal-years.list`)
