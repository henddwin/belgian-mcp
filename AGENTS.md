# Start here (for AI agents)

This repo helps an AI agent work with the software Belgian SMEs run on. It has two kinds of things:

- **Servers** in `packages/<slug>/`: working MCP servers (TypeScript). Each has a `README.md` (setup) and an
  `AGENTS.md` (how to use the data well).
- **Guides** in `guides/<slug>.md`: for software we have not wrapped yet. What it is, the official API, auth, existing
  MCP servers (official or community), the data model, Belgian specifics, rate limits, gotchas and good first questions.

Every folder has an `mcp.json` (servers) or `guides/<slug>.json` (guides) with the same catalogue shape; see
[CONVENTIONS.md](CONVENTIONS.md).

## Read first

[guides/belgium.md](guides/belgium.md): enterprise and VAT numbers (and their checksum), the PCMN chart of accounts,
VAT rates and returns, the Peppol mandate, languages and regions, legal forms, fiscal year, payroll. Most mistakes on
Belgian data come from skipping this.

## How to pick

1. Find the software the user actually uses in the index below.
2. If it is a **server**, use it: read `packages/<slug>/AGENTS.md`, then call its tools.
3. If it is a **guide**, read `guides/<slug>.md`. It tells you whether an official MCP server already exists (use that
   first), which community servers exist, and how to call the API directly if needed.
4. Questions that cross systems usually need KBO (who is this company) plus one bookkeeping system plus bank data.
   Example: "which customers paid but are still open in accounting" = accounting server + [Ponto](guides/ponto.md).

## Read-only by default

All servers here are read-only unless the operator sets `<SLUG>_ALLOW_WRITE=1`. Write tools then exist and their
description starts with "Writes:". Do not ask the user to turn writes on to complete a read question. When you use an
outside MCP server from a guide (Mollie, Sendcloud, Billit), the same rule applies: prefer read tools, and confirm with
the user before anything that creates, sends, cancels or pays. Some of those servers can write to live accounts.

## Index

### Servers (`packages/<slug>`)

| Slug | Software | Category |
|---|---|---|
| [yuki](packages/yuki) | Yuki | Accounting |
| [teamleader](packages/teamleader) | Teamleader | CRM, quotes, invoicing |
| [douano](packages/douano) | Douano | ERP (food & beverage) |

### Guides (`guides/<slug>.md`)

| Slug | Software | Category | Official MCP? |
|---|---|---|---|
| [belgium](guides/belgium.md) | Belgian business basics | Reference | n/a |
| [kbo](guides/kbo.md) | KBO / BCE company register | Company register | No (community exists) |
| [peppol](guides/peppol.md) | Peppol e-invoicing | E-invoicing | No (via access points) |
| [billit](guides/billit.md) | Billit | Invoicing / Peppol access point | Yes, read-only |
| [exact-online](guides/exact-online.md) | Exact Online (Belgium) | Accounting | No (third-party exist) |
| [odoo](guides/odoo.md) | Odoo | ERP | No (community exist) |
| [silverfin](guides/silverfin.md) | Silverfin | Accounting firm platform | No (third-party exist) |
| [mollie](guides/mollie.md) | Mollie | Payments | Yes, read + write |
| [ponto](guides/ponto.md) | Ponto (Isabel Group) | Bank data | No (third-party exist) |
| [officient](guides/officient.md) | Officient (Exact Officient) | HR | No |
| [robaws](guides/robaws.md) | Robaws | Contractor ERP | No |
| [sendcloud](guides/sendcloud.md) | Sendcloud | Shipping | Yes, read + write |

## Trust

Guides link a source for every fact. Lines marked **unverified** were not confirmed on a primary source; check them
before acting on them. Never put customer data, real IDs or keys in this repo.
