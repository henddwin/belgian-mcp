# Banqup: what an agent should know

Banqup (formerly Billtobox, built by Unifiedpost, now Banqup Group) is an e-invoicing and payment platform. Belgian
SMEs use it to create and send sales invoices, receive purchase invoices over Peppol, by email or by upload, approve
and pay them, and share everything with their accountant. Accounting firms use it as a partner to manage many clients.
Documentation: <https://docs.btx.banqup.com>. This server covers the current Banqup platform, not the older
Billtobox "v4" API.

Read [guides/belgium.md](../../guides/belgium.md) and [guides/peppol.md](../../guides/peppol.md) first for the Belgian
background.

## The data model in plain words

- **Entity**: a legal organisation (a company) or a natural person registered on Banqup.
- **Space**: the workspace of an entity. Invoices, business partners, products and users all live in a space. One
  company can have several spaces (branches, departments). A **business space** belongs to a company; a **partner
  space** belongs to an accountant or other partner that manages client spaces. Every tool works inside one space;
  `banqup_list_spaces` shows which ones the app can reach.
- **Document**: an invoice, credit note, quote, purchase order, delivery note, receipt, statement or plain file. It has
  a **folder** (`SALES`, `PURCHASES`, `DRAFTS`, `INBOX`, `STATEMENTS`, `FILES`) and a **category** (`INVOICE`,
  `CREDIT_NOTE`, `SELF_BILLED_INVOICE`, `QUOTE`, `PURCHASE_ORDER`, `DELIVERY_NOTE`, `RECEIPT`, `STATEMENT`, ...).
  The business content sits in `metadata`: number, issue and due date, supplier, customer, totals, VAT per rate and
  payment means.
- **Three statuses per document**:
  - `document`: `DRAFT`, `AWAITING_VALIDATION`, `VALIDATING`, `VALIDATED`, `INVALID`, `FULLY_APPROVED`, `REFUSED`,
    `DISPUTED`, `CANCELED`. For a purchase invoice, `VALIDATED` means the data is correct and it waits for approval;
    `FULLY_APPROVED` means it can be paid.
  - `pay`: `UNPAID`, `PLANNED_PAID`, `PARTIALLY_PAID`, `FULLY_PAID`, `IN_TRANSIT` (authorised, not final),
    `WONT_BE_PAID` (refused).
  - `delivery` (sales only): `READY_TO_SEND`, `SENDING`, `SENT`, `RECEIVED`, `DELIVERY_FAILED`, `DELIVERY_REJECTED`.
- **Representation**: a file form of a document, for example the PDF or the UBL XML. **Attachment**: an extra file
  added to a document (a timesheet, a contract).
- **Business partner** (called **connection** in the API): a customer or supplier, with relation types
  (`CUSTOMER`, `SUPPLIER`, ...), identifiers, addresses and bank accounts.
- **Delivery channel** (called **connector** in the API): how documents reach a partner. Banqup lists Peppol,
  email and KSeF; the API names the first two `peppol` and `email`. When a document is sent, Banqup picks the first viable channel unless one is forced.
- **Balance offset**: a payment matched to a document, in full or in part, with a match status (`PROPOSED`,
  `AUTO_CONFIRMED`, `USER_CONFIRMED`, `REJECTED`).
- **Product catalogue**: products and services with a price (`NET` or `GROSS`), a VAT percentage and a unit code.
- **Client** (partner spaces only): a company managed by the accountant, with its own business space.

## Belgian specifics

- **Identifiers** are keyed by country: `be:en` is the enterprise number (KBO/BCE, 10 digits, for example
  `0400282475`), `be:vat` is the VAT number (`BE0400282475`), and `global:participantId` is the Peppol id. Belgian
  Peppol ids use scheme `0208` plus the enterprise number (`0208:0400282475`); scheme `9925` plus the VAT number also
  occurs. The server checks the modulo 97 control digits before it sends an enterprise number.
- **Peppol**: since 1 January 2026 Belgian VAT-registered companies must exchange structured e-invoices with each other
  (Peppol BIS Billing 3.0). A sales invoice with delivery status `SENT` reached the customer's access point, which is
  the guaranteed step; `RECEIVED` means the customer's system fetched it and may never arrive for some receivers.
  `DELIVERY_FAILED` or `DELIVERY_REJECTED` means the customer did not get it.
- **VAT**: `vatDetails` on a document lists net and VAT per rate. Belgian rates are 21, 12, 6 and 0 percent. The
  category is the EN 16931 code: `S` standard, `Z` zero rated, `E` exempt, `AE` reverse charge (btw verlegd), `K`
  intra-community supply. `banqup_summarise_invoices` groups by rate and category, which helps prepare a VAT return
  but does not replace the accounting ledger.
- **Invoice type codes** (`invoiceType`): `380` invoice, `381` credit note, `389` self-billed invoice.
- **Structured communication**: the Belgian payment reference (printed as `+++001/4037/32870+++`) sits in
  `paymentMeans[].paymentReference` with type `STRUCTURED` and scheme `OGM_VCS`. Banqup's sample stores the value
  without the plus signs (`001/4037/32870`). It is returned as `payment_reference`.
- **Amounts** are strings in the API (`"18.02"`); the tools return numbers. They are in the document currency,
  almost always EUR. Credit notes carry positive amounts; the summary and open-item tools count them negative.
- **Units** are UN/ECE Recommendation 20 codes (`H87` piece, `HUR` hour, `DAY` day).
- **Retention**: every document has a `retentionTime`, the date until which Banqup keeps it.

## Rate limits

Production allows 100,000 requests per hour and 500,000 per 12 hours; non-production environments allow 10,000 and
50,000 ([source](https://docs.btx.banqup.com/docs/api-resources/api-fundamentals/api-authentication)). Above the limit
Banqup answers 429 Too Many Requests with error `RESOURCE_EXHAUSTED`
([source](https://docs.btx.banqup.com/docs/api-resources/api-fundamentals/error-handling)). The server waits and
retries a few times on 429; if the limit is still exceeded, the tool returns the 429 and Banqup's message. Lists return at most 200 items per page; the tools page for you
and say `truncated: true` when there is more than they returned.

## Gotchas

- Banqup is an invoicing platform, not a general ledger. There are no ledger accounts, journals or balance sheet here.
  Bookkeeping happens in the accountant's software.
- A 403 nearly always means access, not a bug: the API is not enabled for the app on the Developer Portal, the app was
  not added under Settings > External applications in that space, or its role is too narrow.
- "Open" in the open receivables and payables tools means the payment status is not `FULLY_PAID` or `WONT_BE_PAID`.
  For a `PARTIALLY_PAID` invoice the amount shown is still the full payable amount; use
  `banqup_list_document_payments` to see what was already matched.
- Drafts can sit in the `SALES` or `PURCHASES` folder with document status `DRAFT`. The open
  item and summary tools leave out `DRAFT`, `CANCELED` and `INVALID` documents; the plain list tools show them.
- A purchase invoice received as a scanned PDF goes through data extraction. Until that is checked it has status
  `AWAITING_VALIDATION` and its amounts can be wrong or missing.
- Actions (approve, refuse, dispute, resolve, send) are accepted asynchronously (HTTP 202). The tool answers at once; the status changes a little
  later, so read the document again before telling the user it is done.
- `banqup_send_document` only works on a document with status `VALIDATED` (409 otherwise). It reaches a real
  customer over Peppol or email and cannot be recalled. A sent Belgian invoice is
  corrected with a credit note, not by cancelling it.
- `banqup_mark_document_paid` only records a payment made elsewhere. It moves no money.
- Several endpoints are labelled "Preview" by Banqup, so field names can still change. The README lists what could not
  be verified against a live account.
- Dates are `YYYY-MM-DD`. Timestamps are ISO 8601 date-times, for example `2026-04-16T12:09:08.058444Z` in Banqup's
  recipes.

## Good first questions

- "Which Banqup spaces can you see?"
- "Which customers still owe us money, and how much is more than 30 days overdue?"
- "What do we still have to pay this month, and which of those invoices are not approved yet?"
- "Was invoice 2026-0101 delivered to the customer over Peppol?"
- "Show me the purchase invoices that are waiting for validation or approval."
- "What was our turnover per month in Q4, and how much VAT per rate?"
- "Who were our five largest suppliers this year?"
- "Is enterprise number 0400.282.475 registered on Peppol?"
- "Which IBAN do we have on file for supplier X?"
- "Give me the UBL of purchase invoice F-77."
- For an accountant: "List my clients and, for client A, all purchase invoices issued in November."
