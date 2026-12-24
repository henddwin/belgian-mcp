# Twikey for agents

What an AI agent should know before using the `twikey_*` tools. Sources: the
[Twikey API reference](https://www.twikey.com/api/) and the
[core concepts guide](https://www.twikey.com/developers/usage-guidelines.html), checked on 24 December 2026.

## The data model in plain words

* **Creditor (merchant)**: the company that owns the Twikey account and collects money. Every tool works inside this
  one account.
* **Customer**: the person or company that pays, identified by **your own customer number** (`customerNumber`). A
  customer can have several mandates, invoices and payment links.
* **Mandate** (also "agreement", "contract" or "document"): the customer's signed permission to debit their bank
  account. It has a **mandate number** (`mndtId`, for example `MNDT123`), a type (**CORE** for consumers and most
  businesses, **B2B** for business-to-business, **CREDITCARD** for recurring card payments), an IBAN and a state.
  Twikey returns mandates in a bank-style structure (`Mndt`, `Dbtr`, `DbtrAcct`); the tools turn that into plain
  field names.
* **Template / profile** (`ct`): the model a mandate, invoice or payment link is based on. It decides the mandate type,
  the signing methods and the payment options. Write tools ask for it as `template_id`.
* **Transaction**: one direct debit on a mandate, with an amount and a message. It waits in Twikey until a
  **collection** sends it to the bank. States: `OPEN` (not yet sent, or sent without bank feedback), `PAID`, `ERROR`.
* **Collection** (batch): the file of transactions Twikey sent to the bank on one day for one template.
* **Subscription**: a recurring amount on a mandate (`1w`, `1m`, `3m`, ...). Twikey creates a transaction for each run.
* **Invoice**: a document with a number, amount and due date. With an active mandate Twikey collects it by direct
  debit; otherwise the customer pays through the invoice URL. States: `BOOKED` (open), `PENDING` (payment in
  progress), `PAID`, `EXPIRED` (past its due date), `ARCHIVED`.
* **Payment link**: a one-off online payment (Bancontact, cards and other methods of the connected payment provider).
  States: `created`, `started`, `pending`, `declined`, `paid`, `expired`.
* **Feed**: a queue of changes per object type (mandates, transactions, invoices, invoice payments, payment links). A
  read returns the changes since the previous read **with the same API key**, then moves on.

## Mandate states

`PREPARED` (invited, not signed), `SIGNED`, `EXPIRED`, `CANCELLED`, and for B2B: `SIGNED_PENDING_DEBTOR_BANK` (the
customer's bank still has to accept it), `REFUSED_BY_DEBTOR_BANK`, `PRINT`. Also `REQUIRES_MORE_SIGNATURES` and
`PENDING_MERCHANT_APPROVAL`. A signed mandate can still be **suspended**: `twikey_get_mandate` returns
`collectable: false` and `twikey_search_mandates` shows `suspended: true`. Only a signed, collectable mandate can be
debited.

## Reading a failed transaction

* `state: ERROR` with `final: false` means Twikey is still trying (dunning: a new attempt, a notification, a payment
  link). `state: ERROR` with `final: true` means nothing more happens by itself and a person has to act.
* `state: PAID` is normally final, but the bank can still reverse a paid direct debit when the customer disputes it.
  The transaction then turns into `ERROR`.
* `bkerror` is the bank's reason code and `bkmsg` its text. Codes in Twikey's samples: `AM04` insufficient funds,
  `AC04` account closed, `MS03` no reason given.
* `bkamount` is what has been paid so far (partial payments are possible); `admincharge` is a fee added after a failure.
* `link` is the payment link Twikey created for the customer during dunning.

## Belgian specifics

* **Structured message (OGM / gestructureerde mededeling)**: in a transaction `message` or an invoice `remittance`,
  a value of exactly 12 digits with a valid checksum is treated by Twikey as a Belgian structured message. Pass the 12
  digits without `+++` and slashes. The last two digits are the first ten modulo 97, or 97 when that gives 0
  (general Belgian banking rule, **unverified** against Twikey's own validation).
* **Free-text messages** on a direct debit may only use SEPA characters: letters, digits, space and
  `/ - ? : ( ) . , ' +`. Accents and symbols such as `&` or `€` are refused with `err_invalid_sepachars`.
* **Enterprise number**: Twikey's `coc` field holds the KBO/BCE number (10 digits, for example `0899784660`); `vatno`
  holds the VAT number (`BE0899784660`). Keep both as text so the leading zero survives.
* **Peppol**: a customer can have a Peppol address (`peppol`, for example `9925:BE0899784660`) and a delivery
  preference. `twikey_send_invoice_action` with `peppol` sends the invoice over the Peppol network. A Peppol invoice
  needs invoice lines with VAT rates (21, 12, 6 or 0 percent in Belgium).
* **Languages**: `nl` and `fr` are Belgian Dutch and French; `nl_nl` and `fr_fr` are the Dutch and French variants for
  the Netherlands and France. Pick the customer's language for invites, invoices and payment links.
* **Creditor identifier**: Belgian accounts show a SEPA creditor id such as `BE81ZZZ...` (`creditorSchemeId`). It
  identifies the company towards banks and is not a bank account.
* **Amounts** are EUR with a decimal point (`49.95`), not cents.
* **B2B mandates** must be accepted by the customer's bank before they can be used. Do not create a transaction on a
  mandate in `SIGNED_PENDING_DEBTOR_BANK`.

## Rate limits

* Twikey rate-limits the lookup calls behind `search`, `get`, `list` and `export` tools per minute, because it wants
  integrations to use feeds for bulk work. Tool answers include `rateLimit.remainingThisMinute` when Twikey sends it.
  On HTTP 429 the error says how many seconds to wait. The exact limits are not published (**unverified**).
* Do not loop over hundreds of customers with lookup tools. Ask the user to narrow the question, or use the feed tools
  when they are enabled.
* Login is also limited: repeated failed logins block the key for a while (`err_not_authorised`).

## Gotchas

* **Feeds consume.** With `TWIKEY_ENABLE_FEEDS=1`, each `twikey_read_*_feed` call hands out changes once. Keep calling
  until the answer is empty, and keep the `last` value if you may need to read the same changes again
  (`resume_after`). If the feed tools are missing, feeds are switched off on purpose; do not ask the user to turn them
  on to answer a single lookup.
* **A feed is not a history.** It answers "what changed since last time", not "all invoices of 2026". Twikey has no
  call that lists all invoices or all payment links; look them up one at a time by number or reference.
* `twikey_search_mandates` returns only `SIGNED` mandates unless you pass a state. To find a cancelled or unsigned
  mandate, pass `state`.
* `twikey_get_mandate` on an unsigned mandate needs `include_unsigned: true`.
* The mandate feed reports a mandate that was signed and cancelled between two reads only as cancelled.
* Creating an invoice with a number that already exists returns the existing invoice; it does not create a second one.
* A zero-amount invoice is marked paid at once. A credit note is an invoice with a negative amount.
* Paying a payment link that was created for an invoice marks the invoice as paid, also when the link was for part of
  the amount.
* `reoffer` on an invoice creates a new transaction; it still has to go to the bank with the next collection.
* A cancelled mandate cannot be reopened. The customer has to sign a new one.
* The beta environment (`api.beta.twikey.com`) is for testing: payments and signing are simulated and no real letters
  go out (a copy goes by email to the user who triggered it). Emails are off by default in a new beta environment, but
  once its email integration is switched on, emails do reach real addresses. `twikey_check_connection` says which
  environment you are on.

## Before you write

Write tools exist only with `TWIKEY_ALLOW_WRITE=1`. Before calling one, tell the user exactly what will happen and get
a yes:

* `twikey_create_transaction` and `twikey_create_invoice` (with an active mandate) lead to money being debited from
  the customer's bank account.
* `twikey_create_mandate_invite` and `twikey_create_payment_link` with `send_invite`, and every
  `twikey_send_invoice_action`, make Twikey send an email, SMS, Peppol document or paper letter to the customer.
* `twikey_cancel_mandate` cannot be undone.

Check the mandate first (`twikey_get_mandate`: `state` is `SIGNED` and `collectable` is true), and when you retry a
failed call reuse the same `idempotency_key`.

## Good first questions

* "Is the Twikey connection working, and is this production or the test environment?"
* "Does customer 10482 have a signed mandate, and on which IBAN?"
* "Which debits on mandate MNDT123 failed, and why?"
* "Is invoice 2026-118 paid, and by which method?"
* "Was the payment link with reference ORDER-771 paid?"
* "Which subscriptions does customer 10482 have, and when is the next run?"
* "What did we send to the bank between 1 and 15 December, and for how much?"
* With feeds on: "Which mandates were cancelled since the last check, and what reason was given?"
