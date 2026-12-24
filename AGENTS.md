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

| Slug | Software | Category | Tools |
|---|---|---|---|
| [bancontact-payconiq](packages/bancontact-payconiq) | Bancontact Payconiq (Bancontact Pro) | Payments | 16 |
| [banqup](packages/banqup) | Banqup (formerly Billtobox) | Invoicing / Peppol access point | 25 |
| [basisregisters](packages/basisregisters) | Basisregisters Vlaanderen and Geopunt | Addresses and geodata | 20 |
| [belgium](packages/belgium) | Belgium core | Reference | 13 |
| [bol](packages/bol) | bol (Retailer API) | Marketplace / e-commerce | 28 |
| [bpost](packages/bpost) | bpost | Shipping | 13 |
| [clearfacts](packages/clearfacts) | ClearFacts | Accounting | 15 |
| [combell](packages/combell) | Combell | Hosting, domains and e-mail | 26 |
| [companyweb](packages/companyweb) | Companyweb | Company information | 13 |
| [delijn](packages/delijn) | De Lijn | Public transport | 20 |
| [e-procurement](packages/e-procurement) | Belgian public procurement (TED) | Public procurement | 6 |
| [exact-online](packages/exact-online) | Exact Online (Belgium) | Accounting | 25 |
| [flexmail](packages/flexmail) | Flexmail | Email marketing | 26 |
| [fluvius](packages/fluvius) | Fluvius open data | Energy / grid data | 14 |
| [kbo](packages/kbo) | KBO / BCE Open Data (Crossroads Bank for Enterprises) | Company register | 11 |
| [lightspeed](packages/lightspeed) | Lightspeed Restaurant (K-Series) | Restaurant POS | 18 |
| [mobility-be](packages/mobility-be) | Belgian mobility and calendar data | Reference | 10 |
| [nbb-cbso](packages/nbb-cbso) | NBB Central Balance Sheet Office (CBSO) | Company data | 13 |
| [octopus](packages/octopus) | Octopus | Accounting | 21 |
| [officient](packages/officient) | Officient (Exact Officient) | HR | 26 |
| [ponto](packages/ponto) | Ponto (Isabel Group) | Bank data (PSD2) | 23 |
| [silverfin](packages/silverfin) | Silverfin | Accounting firm platform | 25 |
| [strobbo](packages/strobbo) | Strobbo | Staff planning and time registration | 19 |
| [twikey](packages/twikey) | Twikey | Payments (SEPA direct debit) | 22 |
| [vdab](packages/vdab) | VDAB open data | Labour market (Flanders) | 9 |
| [vlaamse-codex](packages/vlaamse-codex) | Vlaamse Codex | Legislation | 18 |
| [winbooks](packages/winbooks) | WinBooks on Web | Accounting | 21 |
| [yuki](packages/yuki) | Yuki | Accounting | 14 |
| [teamleader](packages/teamleader) | Teamleader Focus | CRM | 27 |
| [douano](packages/douano) | Douano | ERP (food & beverage) | 18 |

### Guides (`guides/<slug>.md`)

| Slug | Software | Category | Official MCP? |
|---|---|---|---|
| [belgium](guides/belgium.md) | Belgian business basics | Reference | n/a |
| [accountable](guides/accountable.md) | Accountable | Accounting (sole traders) | No (see guide) |
| [billit](guides/billit.md) | Billit | Invoicing / Peppol access point | Yes, read-only |
| [codabox](guides/codabox.md) | CodaBox | Bank statements and payroll files (CODA, SODA) | No (see guide) |
| [dexxter](guides/dexxter.md) | Dexxter | Accounting (sole traders) | No (see guide) |
| [doccle](guides/doccle.md) | Doccle | Document box (invoices, payslips, registered mail) | No (see guide) |
| [intigriti](guides/intigriti.md) | Intigriti | Security (bug bounty) | No (see guide) |
| [juportal](guides/juportal.md) | Juportal (Belgian case law) | Legal (case law) | No (see guide) |
| [mollie](guides/mollie.md) | Mollie | Payments | Yes, read + write |
| [odoo](guides/odoo.md) | Odoo | ERP | No (community exist) |
| [peppol](guides/peppol.md) | Peppol (Belgian B2B e-invoicing) | E-invoicing | No (via access points) |
| [robaws](guides/robaws.md) | Robaws | Contractor ERP | No |
| [sendcloud](guides/sendcloud.md) | Sendcloud | Shipping | Yes, read + write |
| [social-secretariats](guides/social-secretariats.md) | Belgian social secretariats (SD Worx, Liantis, Acerta, Partena Professional, Securex) | Payroll | No (see guide) |
| [staatsblad](guides/staatsblad.md) | Belgisch Staatsblad / Moniteur belge and Justel | Legal (official gazette, legislation, company publications) | No (see guide) |

## Trust

Guides link a source for every fact. Lines marked **unverified** were not confirmed on a primary source; check them
before acting on them. Never put customer data, real IDs or keys in this repo.
