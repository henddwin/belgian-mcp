# Accountable

## What it is

A tax and bookkeeping app for the Belgian self-employed, made by Accountable SA in Brussels (VAT BE0682763303), part
of the Visma group ([terms](https://www.accountable.eu/en-be/terms/),
[press, July 2025](https://www.accountable.eu/en-be/press/direct-vat-filing/)). It covers invoices and quotes, Peppol
e-invoicing, expenses with receipt scanning, bank links, a daily sales book, VAT returns, the client and
intra-community listings, the income tax return and a built-in business account
([pricing](https://www.accountable.eu/en-be/pricing/)). There is a mobile app and a web app at
[app.accountable.eu](https://app.accountable.eu/).

The main audience is the sole trader. Companies (BV, management company, CommV) can use it for the day-to-day
together with an accountant, who keeps the annual accounts and the corporate tax return
([pricing FAQ](https://www.accountable.eu/en-be/pricing/)).

Plans for a natural person (sole trader), per month excluding VAT on a yearly plan
([pricing](https://www.accountable.eu/en-be/pricing/), checked 24 December 2026):

| Plan | Price | What it adds |
|---|---|---|
| Free Invoicing | 0 euro | Mobile app only, 1 bank account, Peppol sending and receiving, 5 booked expenses per month |
| Invoicing Plus | 9.90 euro | Invoicing on the web, quotes, recurring and instalment invoices |
| Bookkeeping | 19.90 euro | Full web access, 5 bank accounts, unlimited expenses, daily sales book |
| Taxes | 29.90 euro (20.90 euro when not subject to VAT) | VAT returns, client and intra-community listings, income tax return |
| Max | 59.90 euro | Personal tax coach, higher guarantee, 10 bank accounts |

The same page has a separate set of plans for companies: Free Invoicing at 0 euro, Invoicing Plus at 19.90 euro,
Bookkeeping at 29.90 euro and Taxes at 34.90 euro (VAT returns and company tax estimations, 10 bank accounts); the paid
ones include free access for the accountant. A monthly plan costs more; the pricing FAQ says the yearly plan gives a 25%
discount.

## Why there is no server here

Accountable already runs its own MCP server, and it publishes no API documentation that a second server could be
built on.

- **There is an official MCP server** at `https://app.accountable.eu/mcp`, in beta
  ([help article, updated 10 December 2026](https://www.accountable.eu/en-be/help-center/how-to-connect-accountable-to-claude-or-chatgpt-accountable-mcp/)).
  Use it. Details are under "MCP server" below.
- **No public API reference.** No developer portal, API reference or OpenAPI file was found. The hosts
  `api.accountable.eu`, `developers.accountable.eu`, `developer.accountable.eu` and `docs.accountable.eu` do not
  resolve, and `/api`, `/en-be/api/`, `/en-be/developers/` and `/en-be/integrations/` on www.accountable.eu return 404
  (checked 15 and 24 December 2026). The [help centre site map](https://www.accountable.eu/help_center-sitemap.xml) lists no
  article about an API or API keys; the only machine interface it documents is the MCP server.
- **The terms mention an API without describing one.** They speak of third-party services "which You decide to
  connect through our API, as part of the Service" ([terms](https://www.accountable.eu/en-be/terms/)). No page tells a
  customer how to get a key or which endpoints exist. Whether Accountable gives API access on request is
  **unverified**.
- **"Accountable Connect API" is a firm-side link, not a customer API.** Accounting firms can push a client's
  documents from Accountable into Horus, Yuki, Exact Online, Octopus or Odoo "by API", or by e-mail into WinBooks,
  WinAuditor, Clearfacts, Sage BOB 50, Expert/M and Adsolut
  ([help article](https://www.accountable.eu/en-be/help-center/accountable-connect-comment-exporter-par-e-mail-vers-votre-logiciel-de-comptabilite/)).
  It is configured inside Accountable for Accountants and exposes nothing to call.
- **The private backend of the web app is not wrapped.** It is undocumented and carries no stability promise.

What would change this: Accountable publishing an API reference and a way for a customer to create credentials, or
its MCP sign-in accepting other clients than the four it supports today.

## Official docs

There are no API docs. The useful public sources are:

- MCP server setup: [How to connect Accountable to Claude or ChatGPT](https://www.accountable.eu/en-be/help-center/how-to-connect-accountable-to-claude-or-chatgpt-accountable-mcp/)
- Data export: [Export your data](https://www.accountable.eu/en-be/help-center/export-your-data/)
- Export per VAT period and Intervat: [Exporting filings and submitting VAT returns via Intervat](https://www.accountable.eu/en-be/help-center/exporting-filings-and-submitting-vat-returns-via-intervat/)
- Accountant access: [How can I give my accountant access to my documents?](https://www.accountable.eu/en-be/help-center/how-can-i-give-my-accountant-access-to-my-documents/)
- Accountable Connect by e-mail: [help article](https://www.accountable.eu/en-be/help-center/accountable-connect-comment-exporter-par-e-mail-vers-votre-logiciel-de-comptabilite/)
- Plans: [pricing](https://www.accountable.eu/en-be/pricing/)
- Terms: [terms](https://www.accountable.eu/en-be/terms/)

## Auth

There is no API key. The MCP server uses OAuth 2.0 with the user's normal Accountable login and two-factor code
([help article](https://www.accountable.eu/en-be/help-center/how-to-connect-accountable-to-claude-or-chatgpt-accountable-mcp/)).

What the server publishes about itself (read from its public metadata on 24 December 2026, not from a help article):

- [Protected resource metadata](https://app.accountable.eu/.well-known/oauth-protected-resource/mcp): scopes
  `user.read`, `expense.read`, `expense.write`, `revenue.read`, `revenue.write`, `tax.read`, `tax.write`,
  `bank.read`, `bank.write`; bearer token in the header. What `tax.write` allows is not documented; the help article
  says the MCP server cannot submit tax returns.
- [Authorization server metadata](https://app.accountable.eu/.well-known/oauth-authorization-server): authorization
  code grant with PKCE (S256) and refresh tokens, public clients or `private_key_jwt`, client ID metadata documents
  supported. It lists no dynamic client registration endpoint, which matches the help article's warning that
  automatic registration (DCR) does not work.
- The authorization server also lists the scopes `accountant.read` and `workspace.client.read`. What they give
  access to, and whether the MCP server offers tools for accounting firms, is **unverified**.

## MCP server

**Official, beta**: `https://app.accountable.eu/mcp`
([help article](https://www.accountable.eu/en-be/help-center/how-to-connect-accountable-to-claude-or-chatgpt-accountable-mcp/)).
Everything in this section comes from that article.

- **Supported clients.** Claude (claude.ai and the desktop apps), ChatGPT (web), Claude Code and Codex. Any other
  app gets an "Unsupported app" page.
- **Claude.** Customize > Connectors > Add custom connector, paste the URL, keep OAuth and choose "Claude's OAuth
  client (CIMD)". Do not choose automatic registration (DCR).
- **ChatGPT.** Plugins > Add > Add custom MCP server, paste the URL, authentication OAuth, leave the advanced OAuth
  settings as they are.
- **Claude Code.** `claude mcp add --transport http accountable https://app.accountable.eu/mcp`, then `/mcp`,
  choose accountable, Authenticate.
- **Codex.** `codex mcp add accountable --url https://app.accountable.eu/mcp`, then `codex mcp login accountable`.
- **Permissions.** On Accountable's consent page the user sets each area to Off, View or Edit. The connection never
  gets more rights than the user has. To change the choice later, disconnect the connector fully and connect again.
- **It can write.** With Edit, an agent can add expenses, create and send invoices, quotes and payment reminders,
  add clients and price list items, link bank transactions to invoices, add daily sales and book assets.
- **It cannot** use the in-app AI Tax Advisor, submit tax returns, move money or change account settings.
- **What it covers.** Expenses (also recurring), invoices, credit notes and other revenue, quotes, clients, price
  list, bank transactions, daily sales book, tax deadlines and amounts, financial overview and income tax estimate,
  assets and depreciation, vehicles, expense categories, profile and plan.
- **Disconnection.** Changing the password or e-mail address, logging out everywhere or deleting the account
  disconnects every connected app.
- **Not every account is enabled.** A refusal on the consent page means the account does not have the MCP yet; the
  article says to contact support through the in-app chat. Which plans include it is **unverified**.

The tool names and their parameters are not published. An agent sees them after connecting.

To keep the read-only default of this library, grant View only on the consent page. If Edit is needed, set every
tool that creates or sends something to "Needs approval" in the client, as the article advises. Sending an invoice,
a quote or a reminder reaches a third party and cannot be taken back.

A competitor's blog post ([Norman Finance, 3 December 2026](https://norman.finance/de/en/blog/accountable-mcp-server.md))
says an unofficial Accountable MCP server has been on GitHub since October 2026, built on the app's undocumented
interfaces and licensed for non-commercial use only. The post names no repository, and none was found in a web search
on 24 December 2026, so its existence is **unverified**. Such a server would depend on the private backend described
above and is not recommended over the official one.

## Other routes for an agent

1. **Export from the app.** Web: More > Export your data. Mobile: Data export. The user picks a period and can
   attach the PDFs. On the web the ZIP lands in the downloads; on mobile it arrives by e-mail. The ZIP holds an .xlsx file with the bank transactions of the professional
   account, sales invoices, receipts and purchase invoices (with images) and the list of clients and suppliers
   ([help article](https://www.accountable.eu/en-be/help-center/export-your-data/)). The plan comparison also lists
   CSV export and PDF, UBL and CODA export ([pricing](https://www.accountable.eu/en-be/pricing/)); which plan
   includes which format is **unverified**.
2. **The accountant.** The user adds the accountant's e-mail address under "Share with your accountant" in the
   mobile app. The accountant then works in Accountable for Accountants, which is free for the firm, and can validate
   documents and generate returns
   ([help article](https://www.accountable.eu/en-be/help-center/how-can-i-give-my-accountant-access-to-my-documents/)).
3. **The firm's accounting package.** When the firm uses Accountable Connect, validated documents arrive in its own
   package as UBL 2.1 files with the PDF embedded (UBL.BE for Adsolut and Expert/M)
   ([help article](https://www.accountable.eu/en-be/help-center/accountable-connect-comment-exporter-par-e-mail-vers-votre-logiciel-de-comptabilite/)).
   An agent can then read them there, for example through the [Yuki](../packages/yuki),
   [Exact Online](../packages/exact-online), [Octopus](../packages/octopus) or
   [Clearfacts](../packages/clearfacts) servers in this library, or [Odoo](odoo.md).
4. **Bank data from the bank side.** For live transactions outside Accountable, an agent needs its own bank
   connection, for example [Ponto](../packages/ponto).

## Data model in plain words

Taken from the MCP help article and the pricing page. Field names are not published.

- **Revenue.** Sales invoices, credit notes and "other revenue" that has no invoice. Invoices can be recurring or
  paid in instalments, and reminders can be sent for overdue ones.
- **Quotes.** Offers to a client, created and sent from the app.
- **Clients and price list.** The customer list and reusable invoice lines with a price.
- **Expenses.** Receipts and purchase invoices, each in an expense category, some recurring. An expense can exist
  without its receipt. Purchase invoices also arrive over Peppol.
- **Bank transactions.** Imported from linked accounts or from the built-in business account. Each one is classified
  and can be linked to an invoice or expense.
- **Daily sales book.** One entry per day for cash sales to private customers, instead of an invoice per sale.
- **Assets and vehicles.** Investments with their depreciation, and the vehicles registered in the account.
- **Taxes.** Deadlines and amounts due, the financial overview (cash left after taxes) and an income tax estimate.
- **Profile.** VAT status and the Accountable plan.

Sources: [MCP help article](https://www.accountable.eu/en-be/help-center/how-to-connect-accountable-to-claude-or-chatgpt-accountable-mcp/),
[pricing](https://www.accountable.eu/en-be/pricing/).

## Belgian specifics

- **Sole trader books, not a general ledger.** The data is revenue, expenses, assets and bank transactions. Do not
  expect PCMN accounts, a balance sheet or a trial balance; questions written for a double-entry package such as
  [Yuki](../packages/yuki) do not translate one to one. See [belgium.md](belgium.md).
- **VAT status decides what exists.** The Taxes plan has a lower price for users who are not subject to VAT
  ([pricing](https://www.accountable.eu/en-be/pricing/)). Such a user has no periodic VAT return. Ask the profile for
  the VAT status first.
- **VAT returns go to Intervat from the app.** Accountable submits the VAT return directly to Intervat, with
  verification through itsme
  ([press, July 2025](https://www.accountable.eu/en-be/press/direct-vat-filing/)). The MCP server cannot submit
  returns, so filing stays a step the user takes in the app.
- **Personal income tax.** A sole trader's profit is taxed in the personal return. The estimate the MCP returns is an
  estimate, not an assessment.
- **Peppol.** Registration, sending and receiving are included in every plan, the free one too
  ([pricing](https://www.accountable.eu/en-be/pricing/)). Background on the mandate is in [peppol.md](peppol.md).
- **Documents belong to a year and to a VAT period.** The general export follows the calendar year of the document.
  A 2024 document linked to the first quarter of 2025 appears in the 2024 export; to export by VAT period, use the
  VAT return page
  ([help article](https://www.accountable.eu/en-be/help-center/exporting-filings-and-submitting-vat-returns-via-intervat/)).
- **Companies.** For a BV the annual accounts and corporate tax return are not made in Accountable
  ([pricing FAQ](https://www.accountable.eu/en-be/pricing/)). Ask the accountant's package for those.

## Rate limits

Not published. The MCP help article gives none.

## Gotchas

- The MCP server is in beta and Accountable says details may still change.
- Dynamic client registration is refused. A generic MCP client that is not one of the four supported apps cannot
  sign in.
- "Create an invoice and send it" is one request in Accountable's own examples. Sending goes to the customer, over
  Peppol or e-mail. Ask the user before any send.
- A tool that is missing after connecting usually means the area was set to Off or View on the consent page.
- The free plan books only 5 expenses per month ([pricing](https://www.accountable.eu/en-be/pricing/)), so expense
  totals of a free user can be incomplete.
- Only linked bank accounts are visible, and the number depends on the plan (1, 5 or 10).
- An export is a snapshot. Note its date and do not present it as live figures.
- Accountable Connect by e-mail sends at most 1,000 documents per export, skips files over 7.5 MB and never sends
  bank transactions
  ([help article](https://www.accountable.eu/en-be/help-center/accountable-connect-comment-exporter-par-e-mail-vers-votre-logiciel-de-comptabilite/)).
  A firm's package can therefore hold fewer documents than Accountable.
- Do not script the web app with a user's password. The account can file returns with the tax authority and holds a
  payment account.

## Good first questions

With the official MCP server connected in View mode:

- "Which invoices are overdue, and for how long?"
- "Which expenses have no receipt yet?"
- "Which bank transactions are not classified yet?"
- "When is my next VAT return due and how much will I pay?"
- "How much cash do I have left after taxes?"
- "What is my estimated income tax for this year?"
- "What is my VAT status, and which plan am I on?"

On an exported file:

- "From this export, what were my revenue and expenses per quarter, and which categories grew most?"
- "Which sales invoices in this export have no matching bank transaction?"
