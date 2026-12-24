# Dexxter

## What it is

Online bookkeeping for Belgian sole traders (eenmanszaken), run by Let's App BV with its team in Mechelen
([terms](https://dexxter.be/algemene-voorwaarden/)). It is explicitly not for companies
(vennootschappen) ([pricing](https://dexxter.be/prijzen/)). One subscription covers invoices and quotes, Peppol
e-invoicing, digital daily receipts, expenses, social contributions, deadline reminders, VAT returns (on the VAT-liable plan), the personal
income tax return, a mobile app and a bank link ([pricing](https://dexxter.be/prijzen/)). There are two plans, chosen
by VAT status: not liable or exempt from VAT at 220 euro per year or 23 euro per month, and liable to VAT at 290 euro
per year or 30 euro per month, all excluding VAT. The yearly plans link at most two bank accounts; the page does not
give the number for the monthly plans ([pricing](https://dexxter.be/prijzen/), checked 24 December 2026). The app runs at
[go.dexxter.be](https://go.dexxter.be/).

## Why there is no server here

Dexxter publishes no API for its users, so there is nothing a customer can obtain access to.

- Dexxter's own community pages say so. On a question about creating sales invoices from a webshop, the answer reads
  that "there is, as far as known, currently no open API or webhook" with which a webshop can create sales invoices
  in Dexxter, and a user quotes an earlier answer that "no API is available for users yet"
  ([community, January 2025](https://dexxter.be/communityvraag/integratie-webhook-voor-webshop/)).
- A July 2026 question asks for an API key to connect Stripe, Mollie, Zapier or n8n. The answer does not confirm any
  of them and sends the user to support
  ([community, July 2026](https://dexxter.be/communityvraag/api-of-koppeling-tussen-dexxter-stripe-mollie-zapier-en-n8n-bestaat/)).
- No developer portal, API reference or OpenAPI file was found. The hosts `api.dexxter.be`, `developers.dexxter.be`
  and `docs.dexxter.be` do not resolve, and `dexxter.be/api`, `dexxter.be/developers/` and `dexxter.be/integraties/`
  return 404 (checked 24 December 2026). The site map of [dexxter.be](https://dexxter.be/sitemap_index.xml) lists no
  developer or integrations page. Its [partners](https://dexxter.be/partners/) page is about banks, accountants, social
  insurance funds and business organisations and does not mention an API.
- The web app at go.dexxter.be necessarily talks to a private backend. That backend is undocumented, carries no
  stability promise and is not offered to customers, so this library does not wrap it. The [terms](https://dexxter.be/algemene-voorwaarden/) do not
  mention scripts, scraping or an API. They do limit use to the purposes the service is meant for (article 9.3), let
  the provider block access on a suspected breach (article 9.5), and name the export functions as the way to retrieve
  data (article 7.5). Whether automated access to the private backend is allowed is therefore **unverified**; ask
  Dexxter before trying.
- Whether Dexxter gives API access to selected partners on request is **unverified**. Nothing public describes such a
  programme.

What would change this: Dexxter publishing API documentation and a way for a customer to create a key. The community
answers tell users to ask through the support button (the question mark icon in the app) and to describe the link
they need ([community](https://dexxter.be/communityvraag/api-of-koppeling-tussen-dexxter-stripe-mollie-zapier-en-n8n-bestaat/)).

## Official docs

There are no API docs. The useful public sources are:

- Product and pricing: [dexxter.be/prijzen](https://dexxter.be/prijzen/)
- Taxes and VAT features: [dexxter.be/belastingen-en-btw](https://dexxter.be/belastingen-en-btw/)
- Peppol: [dexxter.be/peppol](https://dexxter.be/peppol/)
- Accountant portal: [dexxter.be/accountants](https://dexxter.be/accountants/)
- Community questions with answers (public, Dutch, French and English): linked throughout this guide.

## Auth

None for machines. People sign in to the web app or the mobile app. An accountant gets access when the sole trader
enters the accountant's email address under Settings > Accountant; the accountant can then log in, export data and
download reports ([community](https://dexxter.be/communityvraag/koppelen-boekhoudkantoor/)). Accounting firms get a
free portal with one overview of all their clients and can log in as a client
([accountants](https://dexxter.be/accountants/)).

## MCP servers

No official or community MCP server found (web search, 24 December 2026; the projects named "Dexter" or "Dex" are unrelated).

## The realistic route for an agent

1. **Exports from the app.** The yearly personal income tax report is exportable and bundles income, costs and
   investments ([taxes and VAT](https://dexxter.be/belastingen-en-btw/)). Users report a "user data" download button
   under account info; the terms say data can be retrieved through export functions
   ([terms](https://dexxter.be/algemene-voorwaarden/), article 7.5); a later answer says the options in the app change and that support can send all data files of
   the bookkeeping on request ([community](https://dexxter.be/communityvraag/export-van-alle-data/)). The exact file
   formats of these exports are **unverified**. Ask the user to export and hand the files to the agent.
2. **The accountant.** If an accounting firm follows the file, the firm can export data and download reports from its
   portal ([community](https://dexxter.be/communityvraag/koppelen-boekhoudkantoor/)).
3. **Bank data from the bank side.** Dexxter reads bank transactions through open banking (PSD2) every morning
   ([community](https://dexxter.be/communityvraag/codabox/)), but does not pass them on. For live transactions an
   agent needs its own bank connection, for example [Ponto](ponto.md).
4. **Payments from Mollie.** Dexxter can put a Mollie payment link on a sales invoice and tracks whether it was paid
   ([community](https://dexxter.be/communityvraag/mollie-integratie/)). The payment itself is readable in Mollie; see
   [mollie.md](mollie.md).
5. **Invoices over Peppol.** Dexxter sends and receives e-invoices over Peppol and registers the user in a few clicks
   ([Peppol](https://dexxter.be/peppol/)). The invoices are standard Peppol documents, but they can only be read at
   the access point that receives them, and that is Dexxter's. See [peppol.md](peppol.md).
6. **Webshop sales.** There is no automatic import. Dexxter's advice is to upload each webshop invoice under
   Income > Sales invoices > Upload invoice, or to enter one daily receipt with the day's total for sales to private
   customers ([community](https://dexxter.be/communityvraag/integratie-webhook-voor-webshop/)). An agent can prepare
   those totals from the webshop or payment provider; a person enters them.

## Data model in plain words

Taken from the public feature pages; field names are not published.

- **Sales invoices and quotes.** Created in Dexxter or uploaded. An accepted quote can be turned into an invoice. VAT
  rate is set per invoice line ([taxes and VAT](https://dexxter.be/belastingen-en-btw/),
  [Peppol](https://dexxter.be/peppol/)).
- **Daily receipts (dagontvangsten).** One total per day for sales to private customers, used instead of an invoice
  per sale ([community](https://dexxter.be/communityvraag/integratie-webhook-voor-webshop/)).
- **Expenses.** Purchase invoices and receipts, each in a cost category. Social contributions are booked as a cost
  under Expenses > Costs ([taxes and VAT](https://dexxter.be/belastingen-en-btw/)).
- **Investments.** Shown apart from costs in the yearly report ([taxes and VAT](https://dexxter.be/belastingen-en-btw/)).
- **Bank transactions.** Imported every morning from the linked accounts (at most two on a yearly plan) and matched to invoices, for example an
  incoming Peppol invoice to its payment ([community](https://dexxter.be/communityvraag/ponto-integratie/),
  [pricing](https://dexxter.be/prijzen/)).
- **Returns and listings.** VAT return, annual customer listing, intra-community (IC) listing, advance tax payments
  and a prepared personal income tax return with the amount and tax code per box
  ([taxes and VAT](https://dexxter.be/belastingen-en-btw/)).
- **Timeline.** All tax deadlines of the user with reminders ([taxes and VAT](https://dexxter.be/belastingen-en-btw/)).

## Belgian specifics

- **Single-entry bookkeeping.** A sole trader keeps simplified books: there is no general ledger with PCMN accounts,
  no balance sheet and no trial balance to ask for. Bank statements are a help for follow-up, not something that
  must be booked ([community](https://dexxter.be/communityvraag/ponto-integratie/)). Questions phrased for a
  double-entry package such as [Yuki](../packages/yuki) do not translate one to one.
- **VAT status decides what exists.** A sole trader under the VAT exemption files no periodic VAT return, and the
  plan differs ([pricing](https://dexxter.be/prijzen/)). Ask the status first.
- **VAT return from the app.** A user liable to VAT can file the return directly from Dexxter, as well as the
  customer listing and the IC listing ([taxes and VAT](https://dexxter.be/belastingen-en-btw/)).
- **Personal income tax, not corporate tax.** The owner's profit is taxed in the personal return. Dexxter shows a
  live estimate for the current year and prepares the figures per box
  ([taxes and VAT](https://dexxter.be/belastingen-en-btw/)).
- **Reverse charge (medecontractant).** Dexxter applies the mention and the right VAT box when a customer or supplier
  is marked as co-contractor ([taxes and VAT](https://dexxter.be/belastingen-en-btw/)).
- **Peppol.** Structured e-invoicing between Belgian businesses is mandatory since 1 January 2026; sending and
  receiving are included in every Dexxter plan with no cost per invoice ([Peppol](https://dexxter.be/peppol/)). See
  [belgium.md](belgium.md) and [peppol.md](peppol.md).
- **The user stays responsible.** Also when an accountant files, the sole trader answers for the return
  ([community](https://dexxter.be/communityvraag/koppelen-boekhoudkantoor/)).

## Rate limits

Not applicable: there is no API.

## Gotchas

- Do not script the web app with a user's password. There is no documented interface, a change in the app breaks it
  without notice, and it can file returns with the tax authority on the user's behalf.
- An export is a snapshot. Note its date and do not present it as live figures.
- A mixed private and business bank account makes the automatic matching in Dexxter much less reliable
  ([community](https://dexxter.be/communityvraag/ponto-integratie/)). Expect unmatched items in that case.
- Stripe and Mollie pay out net amounts. Dexxter's advice is to book the full sale as income and the transaction
  fees as a separate cost ([community](https://dexxter.be/communityvraag/api-of-koppeling-tussen-dexxter-stripe-mollie-zapier-en-n8n-bestaat/)).
  An agent that totals bank deposits will understate turnover.
- Uploaded documents were reported missing from the user data download
  ([community, 2024](https://dexxter.be/communityvraag/export-van-alle-data/)). Whether that is still so is
  **unverified**; keep the original PDFs.
- Which banks the bank link supports is not listed on a product page. A community answer names KBC, Belfius, BNP
  Paribas Fortis, Argenta and ING and says Dexxter connects directly with the bank through open banking (PSD2), without
  naming a third-party provider ([community](https://dexxter.be/communityvraag/codabox/)). A 2021 answer planned a link
  through Ponto ([community](https://dexxter.be/communityvraag/ponto-integratie/)); which provider is used today is
  **unverified**.

## Good first questions

These work on files the user exported from Dexxter, or with bank data from another source.

- "From this yearly report, what were my income, costs and investments, and which cost categories grew most?"
- "Which sales invoices in this export are still unpaid according to my bank transactions?"
- "What is the total of my webshop sales to private customers per day this month, so I can enter the daily receipts?"
- "How much did Mollie and Stripe keep in fees this quarter, so I can book them as a cost?"
- "Am I close to the turnover limit of the VAT exemption this year?" (The limit is in [belgium.md](belgium.md) or on
  the tax authority's site; it is not taken from Dexxter.)
