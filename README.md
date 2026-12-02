# Belgian software library

Open-source MCP servers and agent guides for the software Belgian companies run on.
Point your AI agent at [AGENTS.md](AGENTS.md) and it knows how to work with it. Browse it at **[mcp.vandam.ai](https://mcp.vandam.ai)**.

MCP (Model Context Protocol) is the standard way AI agents such as Claude, ChatGPT and Cursor connect to software.

## Servers

Every server is read-only by default. Tools that change data only exist when you set `<SLUG>_ALLOW_WRITE=1`.

| Software | Category | Tools | Access |
| --- | --- | --- | --- |
| [Yuki](packages/yuki) | Accounting | 14 | API key (webservice access key) |
| [Teamleader Focus](packages/teamleader) | CRM | 27 | OAuth2 authorization code (own integration on the Teamleader Marketplace; rotating refresh tokens) |
| [Douano](packages/douano) | ERP (food & beverage) | 18 | OAuth2 authorization code (client id + secret from Douano, per-company subdomain) |

## Guides

Software we have not wrapped yet: how its API works, Belgian specifics, gotchas and where the docs are.

| Software | Category | What an agent can do |
| --- | --- | --- |
| [Billit](guides/billit.md) | Invoicing / Peppol access point | Read sales and purchase invoices, parties and Peppol status; send invoices over Peppol. |
| [Exact Online (Belgium)](guides/exact-online.md) | Accounting | Read open receivables and payables, journal lines, VAT and the trial balance per division. |
| [KBO / BCE (Crossroads Bank for Enterprises)](guides/kbo.md) | Company register | Look up any Belgian company by enterprise or VAT number: legal name, address, legal form, status and activities. |
| [Mollie](guides/mollie.md) | Payments | Read payments, refunds, subscriptions and settlements, including Bancontact. |
| [Odoo](guides/odoo.md) | ERP | Read and search any Odoo model: partners, invoices, sales, stock, projects. |
| [Officient (Exact Officient)](guides/officient.md) | HR | Read employees, contracts, time off and assets of a Belgian employer. |
| [Peppol (Belgian B2B e-invoicing)](guides/peppol.md) | E-invoicing | Check whether a Belgian company can receive e-invoices and follow invoices sent under the 2026 Peppol mandate. |
| [Ponto (Isabel Group)](guides/ponto.md) | Bank data (PSD2) | Read balances and transactions of Belgian business bank accounts. |
| [Robaws](guides/robaws.md) | Contractor ERP | Read clients, quotes, projects, work orders and invoices of a Belgian contractor. |
| [Sendcloud](guides/sendcloud.md) | Shipping | Track parcels, orders and returns across carriers such as bpost. |
| [Silverfin](guides/silverfin.md) | Accounting firm platform | Read an accounting firm's client companies, periods, trial balances and reconciliation status. |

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
