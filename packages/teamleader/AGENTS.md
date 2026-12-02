# Teamleader Focus: what an agent should know

Teamleader Focus is a Belgian (Ghent) all-in-one tool for small and medium businesses: CRM, deals, quotations,
invoicing, projects, time tracking, calendar. Many Belgian agencies, consultancies, installers and service companies run
their whole sales-to-cash flow in it. API reference: <https://developer.focus.teamleader.eu/docs/api>.

## The data model in plain words

- **Company**: an organisation you sell to or work with (customer, prospect, supplier). Has a VAT number, an enterprise
  (KBO/BCE) number, addresses, emails, phones, tags, a responsible user, a payment term and an e-invoicing (Peppol) address.
- **Contact**: a person. Can be linked to one or more companies with a position ("CFO") and a decision-maker flag.
  A contact can also be a customer on its own (consumers, sole traders).
- **Customer** in the API is always `{ type: "company" | "contact", id }`. Deals, invoices, projects all point to one.
- **User**: a member of *your* team (who owns deals, tracks time, attends meetings). Not a customer.
- **Department** (`department`, also "company entity"): *your own* legal entity. An account can have several; invoices
  and their numbering belong to one department.
- **Deal**: a sales opportunity for a customer. Has an estimated value, a probability, a weighted value
  (value x probability), an expected closing date, a status (`open`, `won`, `lost`) and a current **phase**.
- **Pipeline / phase**: deals move through the ordered phases of a pipeline ("New" > "Offer sent" > "Negotiation").
  An account can have several pipelines. Each phase has a default probability.
- **Quotation**: an offer (offerte/devis) attached to a deal. Status `open`, `accepted`, `refused`, `expired`.
- **Invoice**: status `draft` (not booked, no number yet), `outstanding` (booked, not fully paid) or `matched` (fully paid).
  `total.due` is what is still to be paid. Credit notes are separate objects.
- **Project** (new Projects module, "projects-v2"): work for one or more customers, with a billing method
  (time and materials, fixed price, non billable), time budget, tracked time, price, amount billed and margin.
  Older accounts may still run **legacy projects** (milestones), which this server does not read.
- **Time tracking**: entries of a user with a duration in seconds, optionally linked to a customer (`subject`) and a
  project (`relates_to` type `nextgenProject`), invoiceable or not, and the invoice it was billed on.
- **Event**: a calendar item (meeting, call, task) with an activity type, attendees and links to a company, contact or deal.
- **Note**: free text on the timeline of a company, contact, deal, invoice, quotation or project.

## Belgian specifics

- **VAT number**: `BE` + the 10-digit enterprise number, e.g. `BE0123456789`. `teamleader_search_companies` strips spaces
  and dots, so `BE 0123.456.789` works too. Searching by VAT is the reliable way to avoid duplicate companies.
- **KBO/BCE enterprise number**: the same 10 digits without `BE`. Teamleader stores a company registration number in
  `national_identification_number`; for Belgian companies this is normally the enterprise number (check on your account,
  it is a free field). Look companies up in the public KBO register at <https://kbopub.economie.fgov.be>.
- **Peppol e-invoicing**: since 1 January 2026, invoices between Belgian VAT-registered businesses must be structured
  e-invoices sent over Peppol ([FPS Finance](https://einvoice.belgium.be)). Teamleader can send invoices over Peppol
  (API action [`invoices.sendViaPeppol`](https://developer.focus.teamleader.eu/docs/api/invoices-send-via-peppol), not
  exposed by this server). The customer's Peppol identifier is `invoicing_preferences.electronic_invoicing_address`
  (shown as `peppol_address`); an empty value on a Belgian B2B customer is worth flagging.
- **Structured payment reference** ("gestructureerde mededeling", OGM/VCS): invoices carry `payment_reference` like
  `+++084/2613/66074+++`. Bank payments with that reference are matched automatically. Search it with the `term`
  filter of `teamleader_list_invoices`.
- **Invoice numbers** are per department and fiscal year, written `2026 / 12`.
- **Languages**: Belgian customers usually have `language` `nl`, `fr`, `de` or `en`. Use it when drafting mails.
- **Amounts** are `{ amount, currency }`, `tax_exclusive` (excl. VAT) and `tax_inclusive` (incl. VAT). Belgian VAT rates
  are 21, 12, 6 and 0 %; `invoices.info` gives the split per rate.

## Rate limits and pagination

- **200 requests per minute** per integration per account, sliding window
  ([general principles](https://developer.focus.teamleader.eu/docs/general-principles)). Over it you get HTTP 429 with
  `x-ratelimit-reset`; the client waits until then and retries.
- Lists are paged with `{ page: { size, number } }`, 1-based, default size 20. This server asks 100 per page. A summary
  over 1,000 deals or invoices costs about 10 calls. Every tool answer says `truncated: true` when it stopped early; raise
  `max_read` / `max_deals` / `limit` if needed.
- User names, pipelines and phases are cached for 5 minutes per server process.

## Gotchas

- **Refresh tokens are single use.** Each refresh returns a new refresh token. Two machines refreshing from one copied
  token file will log each other out. Run `npm run auth` again if you see "refresh token rejected".
- `teamleader_get_pipeline_summary` reads deals with `status: open`. The deals.list response documents an extra status
  `new`, which the filter does not offer; such deals may not be counted.
- The quotations API only filters by id. Status filtering happens after reading, and "quotations of a customer" means:
  find the customer's deals, then the deal's quotations.
- `teamleader_list_open_invoices` excludes drafts. `outstanding` includes partly paid invoices; use `due`, not the total.
- "Days overdue" is counted from `due_on` to today (Europe/Brussels date).
- Time is in **seconds** in the API; tools convert to hours (2 decimals).
- Date filters for time tracking and events take timestamps; tools accept `YYYY-MM-DD` and convert (start of day / end
  of day, UTC).
- On list endpoints custom fields only come back with `includes=custom_fields`, which the search tools do not request.
  `teamleader_get_company` returns them (companies.info includes them by default).
- Projects: accounts on the legacy module get an explicit error from `teamleader_list_projects`.
- Updating collections (emails, addresses) in Teamleader *replaces* the whole list. This server has no update tools for
  that reason.
- Write scopes are chosen on the integration in the Marketplace. If a write tool returns 403, the integration lacks that scope.

## Good first questions

- "Who are we connected as?" (`teamleader_get_current_user`)
- "What is in our pipeline per phase, and which deals are past their closing date?"
- "Which invoices are more than 30 days overdue, and how much is that in total?"
- "Give me everything on <company>: people, open deals, unpaid invoices."
- "Find the company with VAT BE0123456789. Does it have a Peppol address?"
- "How many hours did each of us track last month, and how much of it is invoiceable?"
- "Which running projects are over budget?" (`teamleader_list_projects` with `status: over_budget`)
- "What meetings do I have with customers next week?"
- With writes on: "Create a deal 'Maintenance 2027' for <company> at 12,000 EUR in phase Offer sent, and add a note
  with what we discussed."
