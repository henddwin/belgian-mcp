# Belgian software library

Open-source MCP servers and agent guides for the software Belgian companies run on.
Point your AI agent at [AGENTS.md](AGENTS.md) and it knows how to work with it. Browse it at **[mcp.vandam.ai](https://mcp.vandam.ai)**.

MCP (Model Context Protocol) is the standard way AI agents such as Claude, ChatGPT and Cursor connect to software.

## Servers

Every server is read-only by default. Tools that change data only exist when you set `<SLUG>_ALLOW_WRITE=1`.

| Software | Category | Tools | Access |
| --- | --- | --- | --- |
| [Bancontact Payconiq (Bancontact Pro)](packages/bancontact-payconiq) | Payments | 16 | API key per product (Bearer); payouts and refunds need signed requests (JWS, ES256) |
| [Banqup (formerly Billtobox)](packages/banqup) | Invoicing / Peppol access point | 25 | OAuth2 client credentials (own app on the Banqup Developer Portal, whitelisted by a space administrator) |
| [Basisregisters Vlaanderen and Geopunt](packages/basisregisters) | Addresses and geodata | 20 | None for reads (optional API key in x-api-key for a higher rate limit) |
| [Belgium core](packages/belgium) | Reference | 13 | None (keyless, offline; HTTP mode needs no access key) |
| [bol (Retailer API)](packages/bol) | Marketplace / e-commerce | 28 | OAuth2 client credentials (client ID + secret from the seller dashboard) |
| [bpost](packages/bpost) | Shipping | 13 | Account ID + passphrase (HTTP Basic) for Shipping Manager; separate tracking password and x-api-keys for the other services |
| [ClearFacts](packages/clearfacts) | Accounting | 15 | Personal access token (created under profile > Integrations), or OpenID Connect authorization code with rotating refresh tokens |
| [Combell](packages/combell) | Hosting, domains and e-mail | 26 | API key and secret (HMAC-SHA256 signed requests, IP whitelist) |
| [Companyweb](packages/companyweb) | Company information | 13 | Companyweb login and password plus an integrator name and secret issued by Companyweb (daily SHA-1 login hash) |
| [De Lijn](packages/delijn) | Public transport | 20 | API key (Ocp-Apim-Subscription-Key, free self-service subscription) |
| [Belgian public procurement (TED)](packages/e-procurement) | Public procurement | 6 | None (public TED Search API v3) |
| [Exact Online (Belgium)](packages/exact-online) | Accounting | 25 | OAuth2 authorization code (own app registration in Exact Online, public https redirect URI; rotating refresh tokens) |
| [Flexmail](packages/flexmail) | Email marketing | 26 | HTTP Basic (account ID + personal access token) |
| [Fluvius open data](packages/fluvius) | Energy / grid data | 14 | None for public datasets (optional Opendatasoft API key) |
| [KBO / BCE Open Data (Crossroads Bank for Enterprises)](packages/kbo) | Company register | 11 | None at runtime: reads the official Open Data CSV files that the operator downloads after free registration |
| [Lightspeed Restaurant (K-Series)](packages/lightspeed) | Restaurant POS | 18 | OAuth2 authorization code (API client issued by Lightspeed on request as a paid add-on; single-use refresh tokens) |
| [Belgian mobility and calendar data](packages/mobility-be) | Reference | 10 | None (public keyless sources: OpenHolidays API, operators' GBFS feeds, Stad Gent open data) |
| [NBB Central Balance Sheet Office (CBSO)](packages/nbb-cbso) | Company data | 13 | API key (free NBB-CBSO-Subscription-Key per product, after a signed subscription form and NBB approval) |
| [Octopus](packages/octopus) | Accounting | 21 | Software house ID (from Octopus support) + Octopus user name and password; 10-minute tokens |
| [Officient (Exact Officient)](packages/officient) | HR | 26 | Bearer token: temporary access token from the Officient developer page, or OAuth2 authorization code with your own client app |
| [Ponto (Isabel Group)](packages/ponto) | Bank data (PSD2) | 23 | OAuth2 client credentials of a Ponto custom integration (client id and secret from the Ponto dashboard; 30-minute access tokens) |
| [Silverfin](packages/silverfin) | Accounting firm platform | 25 | OAuth2 authorization code (API application requested from Silverfin; firm-scoped token endpoint; single-use refresh tokens) |
| [Strobbo](packages/strobbo) | Staff planning and time registration | 19 | API key (ApiKey header), requested from Strobbo |
| [Twikey](packages/twikey) | Payments (SEPA direct debit) | 22 | API key (exchanged for a 24-hour session token) |
| [VDAB open data](packages/vdab) | Labour market (Flanders) | 9 | API key (X-IBM-Client-Id) from a free self-service application on VDAB's open data developer portal |
| [Vlaamse Codex](packages/vlaamse-codex) | Legislation | 18 | None (public open data API) |
| [WinBooks on Web](packages/winbooks) | Accounting | 21 | Exchange token (OAuth2-style): a licence admin grants access under Control Panel > Company > External applications; the token is traded for a bearer access token |
| [Yuki](packages/yuki) | Accounting | 14 | API key (webservice access key) |
| [Teamleader Focus](packages/teamleader) | CRM | 27 | OAuth2 authorization code (own integration on the Teamleader Marketplace; rotating refresh tokens) |
| [Douano](packages/douano) | ERP (food & beverage) | 18 | OAuth2 authorization code (client id + secret from Douano, per-company subdomain) |

## Guides

Software we have not wrapped yet: how its API works, Belgian specifics, gotchas and where the docs are.

| Software | Category | What an agent can do |
| --- | --- | --- |
| [Accountable](guides/accountable.md) | Accounting (sole traders) | How to reach a Belgian sole trader's invoices, expenses, bank transactions and tax deadlines in Accountable through its official MCP server, and why there is no public API to wrap. |
| [Billit](guides/billit.md) | Invoicing / Peppol access point | Read sales and purchase invoices, parties and Peppol status; send invoices over Peppol. |
| [CodaBox](guides/codabox.md) | Bank statements and payroll files (CODA, SODA) | How CODA bank statements, SODA payroll files and invoices are delivered to accounting software, and why access is limited to approved software vendors. |
| [Dexxter](guides/dexxter.md) | Accounting (sole traders) | What Dexxter holds for a Belgian sole trader, why there is no public API to wrap, and how an agent can still work with the data through exports, the accountant portal, Peppol and bank data. |
| [Doccle](guides/doccle.md) | Document box (invoices, payslips, registered mail) | What Doccle is, how billers and recipients use it, and why there is no server: Doccle publishes no API documentation and sender access is arranged through its sales team. |
| [Intigriti](guides/intigriti.md) | Security (bug bounty) | Read bug bounty programs and vulnerability submissions, and update them with write scope, through Intigriti's official MCP server; the Reward System is not available over MCP and is called through the REST API. |
| [Juportal (Belgian case law)](guides/juportal.md) | Legal (case law) | Understand Belgian ECLI identifiers and link to published court decisions on Juportal; there is no API and the site forbids crawlers, so decisions are opened by the user. |
| [Mollie](guides/mollie.md) | Payments | Read payments, refunds, subscriptions and settlements, including Bancontact. |
| [Odoo](guides/odoo.md) | ERP | Read and search any Odoo model: partners, invoices, sales, stock, projects. |
| [Peppol (Belgian B2B e-invoicing)](guides/peppol.md) | E-invoicing | Check whether a Belgian company can receive e-invoices and follow invoices sent under the 2026 Peppol mandate. |
| [Robaws](guides/robaws.md) | Contractor ERP | Read clients, quotes, projects, work orders, planning and invoices of a Belgian contractor; Robaws runs an official MCP server that can also write. |
| [Sendcloud](guides/sendcloud.md) | Shipping | Track parcels, orders and returns across carriers such as bpost. |
| [Belgian social secretariats (SD Worx, Liantis, Acerta, Partena Professional, Securex)](guides/social-secretariats.md) | Payroll | Which payroll API each of the five large social secretariats has, how an employer gets credentials, what data is reachable, and which aggregators cover it. |
| [Belgisch Staatsblad / Moniteur belge and Justel](guides/staatsblad.md) | Legal (official gazette, legislation, company publications) | Build stable ELI links to Belgian laws (NUMAC copied exactly) and links to a company's publications in the annex by enterprise number; there is no API and robots.txt keeps crawlers out of every content path, so the user opens the pages. |

Plus [guides/belgium.md](guides/belgium.md): Belgian business basics every agent needs (enterprise and VAT numbers, PCMN, VAT rates, Peppol, legal forms).

## Run a server

```bash
git clone https://github.com/henddwin/belgian-mcp
cd belgian-mcp && npm install && npm run build
claude mcp add yuki -e YUKI_ACCESS_KEY=… -e YUKI_ADMINISTRATION_ID=… -- node packages/yuki/dist/stdio.js
```

Each server's README covers how to get API access, local use (Claude Desktop, Claude Code, Cursor) and remote use (streamable HTTP, protected by `MCP_ACCESS_KEY`).

## Contribute

Every server and guide follows [CONVENTIONS.md](CONVENTIONS.md). `npm run catalogue` rebuilds this README, [catalogue.json](catalogue.json) and the site from each `mcp.json`.

MIT licence. Made by [VANDAM](https://vandam.ai).
