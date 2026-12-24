# Start here (for AI agents)

This repo is an open collection that helps AI agents work with the software Belgian companies run on. It is browsable
at https://mcp.vandam.ai and readable as https://mcp.vandam.ai/llms.txt. It has five kinds of things:

- **Directory** in `directory/<slug>.json`: official MCP servers (published by the vendor) and community servers
  (someone else's open-source code) for Belgian business software, each with endpoint or install command, auth,
  access and the date it was checked.
- **Servers** in `packages/<slug>/`: VANDAM's own MCP servers (TypeScript) for software without an official server.
  Each has a `README.md` (setup) and an `AGENTS.md` (how to use the data well). All run hosted and read-only at
  `https://mcp.vandam.ai/<slug>/mcp` too.
- **Guides** in `guides/<slug>.md`: software with no server we trust. The official API, auth, data model, Belgian
  specifics, rate limits, gotchas and good first questions.
- **Recipes** in `recipes/<slug>.md`: questions that cross systems, worked out as tool calls in order.
- **Build kit**: `templates/server/` and `skills/add-belgian-tool/SKILL.md`, to add a missing tool in the same shape.

`catalogue.json` holds all of it as data; see [CONVENTIONS.md](CONVENTIONS.md) for every format.

The fastest route from inside an agent: connect `https://mcp.vandam.ai/mcp` (keyless). Its `belgium_search_software`
searches this whole directory and `belgium_list_recipes` lists the recipes.

## Read first

[guides/belgium.md](guides/belgium.md): enterprise and VAT numbers (and their checksum), the PCMN chart of accounts,
VAT rates and returns, the Peppol mandate, languages and regions, legal forms, fiscal year, payroll. Most mistakes on
Belgian data come from skipping this.

## How to pick

1. Find the software the user actually uses: search `catalogue.json` or call `belgium_search_software`.
2. If the vendor publishes an **official** server, use that one first.
3. Otherwise use the **VANDAM server**: read `packages/<slug>/AGENTS.md`, then call its tools, locally or hosted.
4. A **community** server is third-party code: tell the user, and read its code before handing it credentials.
5. If there is only a **guide**, read `guides/<slug>.md` for how to reach the software.
6. Questions that cross systems usually need KBO (who is this company) plus one bookkeeping system plus bank data.
   Look for a recipe first; "which customers paid but are still open in accounting" is
   [recipes/paid-but-still-open.md](recipes/paid-but-still-open.md).
7. Nothing fits? Follow [skills/add-belgian-tool/SKILL.md](skills/add-belgian-tool/SKILL.md) to build it.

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
| [channable](packages/channable) | Channable | Marketplace / product feeds | 11 |
| [cheqroom](packages/cheqroom) | Cheqroom | Equipment and asset management | 10 |
| [kiyoh](packages/kiyoh) | Kiyoh (and Klantenvertellen) | Reviews | 7 |
| [lengow](packages/lengow) | Lengow | Marketplace and feed management | 11 |
| [myparcel](packages/myparcel) | MyParcel (SendMyParcel.be) | Shipping | 9 |
| [protime](packages/protime) | Protime | Time registration and absence | 12 |
| [recruitee](packages/recruitee) | Tellent Recruitee | Recruiting (applicant tracking) | 7 |
| [shiftbase](packages/shiftbase) | Shiftbase | Staff planning and time registration | 12 |
| [ticketmatic](packages/ticketmatic) | Ticketmatic | Ticketing | 14 |
| [trustpilot](packages/trustpilot) | Trustpilot | Reviews | 14 |
| [yesplan](packages/yesplan) | Yesplan | Venue and event planning | 11 |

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
| [admisol](guides/admisol.md) | Admisol | Accounting | No (see guide) |
| [dpd-belgium](guides/dpd-belgium.md) | DPD Belgium (DPD Belux) | Shipping | No (see guide) |
| [gls-belgium](guides/gls-belgium.md) | GLS Belgium | Shipping | No (see guide) |
| [horus](guides/horus.md) | Horus | Accounting | No (see guide) |
| [pointerpro](guides/pointerpro.md) | Pointerpro | Surveys and assessments | No (see guide) |
| [resengo](guides/resengo.md) | Resengo | Restaurant reservations | No (see guide) |
| [smappee](guides/smappee.md) | Smappee | Energy monitoring and EV charging | No (see guide) |
| [sweepbright](guides/sweepbright.md) | SweepBright | Real estate CRM | No (see guide) |
| [whise](guides/whise.md) | Whise | Real estate CRM | No (see guide) |
| [zenchef](guides/zenchef.md) | Zenchef | Restaurant reservations | No (see guide) |

## Trust

Guides link a source for every fact. Lines marked **unverified** were not confirmed on a primary source; check them
before acting on them. Never put customer data, real IDs or keys in this repo.
