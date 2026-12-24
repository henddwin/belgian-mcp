# Admisol

Checked on 24 December 2026 against admisol.be and its manual (the "wiki").

## What it is

Belgian online accounting software, sold since 2000, for entrepreneurs and for accounting firms, fully in the cloud
([admisol.be](https://admisol.be/)). Product lines include Office (bookkeeping and invoicing), Accountancy (for
firms: bookkeeping with their clients, file and task management, time registration), Stock, Retail (till), Vrij
beroep (liberal professions), Immo and Elektro (for Cebeo customers) ([admisol.be](https://admisol.be/)). Admisol has
been part of the Visma group since 2020 ([job page](https://admisol.be/ai-native-full-stack-software-engineer)); the
site footer gives Kortrijksesteenweg 180, 9830 Sint-Martens-Latem and info@admisol.com.

Prices for entrepreneurs start at €36 per user per month plus €54 per 1,000 booking lines; firms have their own price
scheme ([prijzen](https://admisol.be/prijzen)).

## Why there is no server in this library

There is no public API documentation. The manual mentions, in one sentence, that "webservices" can send XML files
to Admisol directly ([XML import](https://admisol.be/nl/wiki/import-en-beschrijving-xml-bestanden)), but no page on
admisol.be documents those webservices: no endpoint, no authentication, no access steps. The integrations page lists
ready-made links with partners and asks anyone with another tool to get in touch ("Aanvraag integratie?")
([integraties](https://admisol.be/integraties)). Building tools would mean guessing, so this stays a guide.

To ask about API access, write to info@admisol.com (the only address on the site). Whether Admisol gives webservice
access to customers, only to partners, or not at all: **unverified**.

## Official docs

- Manual: [admisol.be/nl/wiki](https://admisol.be/nl/wiki) (also in French at `admisol.be/fr/wiki`).
- XML import format: [Import en beschrijving XML-bestanden](https://admisol.be/nl/wiki/import-en-beschrijving-xml-bestanden).
- Integrations: [admisol.be/integraties](https://admisol.be/integraties).
- No developer portal or API reference found on admisol.be (sitemap checked 24 December 2026).

## Auth

Not documented. The web app signs in at `login.admisol.be` ([admisol.be](https://admisol.be/)).

## MCP server

No official server: admisol.be does not mention MCP, and the official MCP registry returned nothing for "admisol"
(24 December 2026). No community server found either.

## How data gets in and out today

All from the manual and the integrations page:

- **Integrations** named by Admisol: Silverfin, Lucy (by Yuki), Maventa (Peppol access point), Partena, Isabel (bank
  transactions), Liantis, SD Worx, Securex, Acerta, Cebeo, Desco, Rexel, Omni-Term, Scrada, Billit, OkiOki, Billtobox,
  Robaws, Furoo, Bright Analytics and Teamleader ([integraties](https://admisol.be/integraties)). For an agent, the
  practical route is often one of these: [Silverfin](../packages/silverfin), [Teamleader](../packages/teamleader),
  [Billit](billit.md) or [Banqup](../packages/banqup) (Billtobox) hold copies of part of the data.
- **Silverfin Sync** pushes the bookkeeping to Silverfin after a Silverfin admin logs in from Admisol's settings
  ([Silverfin](https://admisol.be/nl/wiki/hoe-silverfin-koppelen)).
- **XML import** (Bijkomende functies, Import dagboek) for addresses, invoices, financial lines and timesheets: root
  element `<ADMISOL>`, tag names in capitals, no accented or special characters. An `<ADDRESS>` needs `AT_ID`
  (`CUST` or `VEND`), `AD_ID` and `AD_NAME`; an `<INVOICE>` has one `<HEAD>` (with `DT_ID`, `AT_ID`, `AD_ID` and the
  VAT-inclusive `AMOUNT`) and optional `<LINE>` elements whose net plus tax must equal the head amount
  ([XML import](https://admisol.be/nl/wiki/import-en-beschrijving-xml-bestanden)).
- **Excel import and export** of customers and suppliers; never change column names or order
  ([klanten en leveranciers importeren](https://admisol.be/nl/wiki/klanten-en-leveranciers-importeren)). The chart of
  accounts imports from a template too ([rekeningstelsel](https://admisol.be/nl/wiki/rekeningstelsel-importeren)).

## Belgian specifics

- **Peppol**: Admisol uses scheme `0208` with the enterprise number, so a Peppol ID reads `0208:<enterprise number>`.
  On a customer card the Peppol ID is optional and defaults to that; another scheme, such as a GLN with `0088`, can be
  entered by hand ([wat is mijn Peppol ID](https://admisol.be/nl/wiki/wat-is-mijn-peppol-id),
  [Peppol ID op de klantenfiche](https://admisol.be/nl/wiki/wat-moet-ik-invullen-bij-peppol-id-bij-de-klantenfiche)).
  When a Peppol send fails "for a valid reason", Admisol mails the invoice instead through its provider Maventa
  ([facturen verzenden via Peppol](https://admisol.be/nl/wiki/hoe-facturen-verzenden-via-peppol)).
- **VAT numbers** in the XML format: Belgian as `123456789` or `BE-123.456.789`, foreign as `XX-1111111111111`
  ([XML import](https://admisol.be/nl/wiki/import-en-beschrijving-xml-bestanden)). See [belgium.md](belgium.md) for the
  checksum.
- **Default accounts** on a new customer: concentration account `400000` and counter account `702000`, depending on
  the file's settings ([klanten en leveranciers importeren](https://admisol.be/nl/wiki/klanten-en-leveranciers-importeren)).
- **CODA**: bank statements arrive by CODA for KBC, CBC, Fortis, Fintro, ING, Belfius, Bank Van Breda, Recordbank,
  bpost, Nagelmackers, Crelan and Beobank; the bank sends them each night and Admisol processes them the next working
  day before noon ([CODA aanvragen](https://admisol.be/nl/wiki/financi%C3%ABle-dagboeken-aanmaken-en-codas-aanvragen)).
  KBC mandates are done fully in KBC's apps; for the other supported banks the mandate is signed by hand and mailed to
  info@admisol.be; Argenta and Keytrade are not supported for this
  ([CODA volmacht](https://admisol.be/nl/wiki/hoe-geef-ik-een-coda-volmacht)).
- **Languages**: the app runs in Dutch, French or English; each file has output language codes (French, Dutch,
  English and German by default) and more can be added ([taal instellen](https://admisol.be/nl/wiki/taal-instellen)).
- The manual covers Belgian outputs such as the customer listing, the VAT return, Intrastat and form 281.50
  (see the [manual](https://admisol.be/nl/wiki)).

## Rate limits

Not documented.

## Gotchas

- Bank data has two documented routes: the integrations page says the Isabel integration reads bank transactions in,
  and the manual describes CODA files by bank mandate. How the two relate inside one file is **unverified**.
- CODA statements are booked by the user after import ("je boekt ze zelf"), so recent bank lines may not be in the
  ledger yet ([CODA volmacht](https://admisol.be/nl/wiki/hoe-geef-ik-een-coda-volmacht)).
- XML is case-sensitive and rejects special characters; when you send XML, turn off automatic customer numbering
  ("automatische sleutel") and manage the numbers yourself, as the manual advises.
- Users whose account is managed by their accountant may not see the integration settings
  ([Silverfin](https://admisol.be/nl/wiki/hoe-silverfin-koppelen)).

## Good first questions

These assume the data reached a system an agent can read (Silverfin, a Peppol access point, an export):

- "Which customers have no Peppol ID other than the default 0208 one?"
- "Which bank journals have a CODA mandate that is still waiting?"
- "Which sales invoices of last month were sent by e-mail because Peppol failed?"
