# Bancontact Payconiq (Bancontact Pro) for agents

What an AI agent should know before using the `bancontact_payconiq_*` tools. By default you can only look. Tools whose
description starts with "Writes:" exist only when the operator turned them on, and they move real money or change what a
customer can pay: confirm with the user before calling one.

## Names

*Payconiq by Bancontact* was the Belgian mobile payment product: a customer scans a QR code and confirms in an app. In
2026 the Payconiq brand was retired in Belgium. The merchant side is now called **Bancontact Pro**, the consumer app is
**Bancontact Pay**, and the same QR codes also accept **Wero**. Users still say "Payconiq". The API is the same
Payment V3 API on new host names. This is not the Bancontact card on a payment terminal, and not Bancontact through a
payment provider such as Mollie; those payments are not visible here.

## The data model in plain words

* **Merchant**: the company with the Bancontact Pro contract. It has a merchant ID.
* **Product (payment profile)**: one way of accepting payments, for example the QR code on the till screen, the sticker
  on the counter, the QR code on invoices or the web shop. Each product has a payment profile ID (PPID) and **its own
  API key**. This server holds one key, so it sees one product. If the user says a payment is missing, it may belong to
  another product.
* **Payment**: one request to pay, with an amount, an optional description and an optional merchant **reference**
  (order or invoice number, at most 35 characters). It has a 24-character payment ID and a status.
* **Statuses**: `PENDING` (created, nobody scanned yet), `IDENTIFIED` (scanned), `AUTHORIZED` (bank approved, not final),
  then one final status: `SUCCEEDED` (paid), `AUTHORIZATION_FAILED` (bank refused, often insufficient funds or a
  limit), `FAILED`, `CANCELLED`, `EXPIRED`. Two more exist only for products with the *void* feature:
  `PENDING_MERCHANT_ACKNOWLEDGEMENT` (customer paid, merchant still has to accept) and `VOIDED`. Results carry
  `final: true` once a status cannot change. Only `SUCCEEDED` means the merchant gets the money.
* **Payer (debtor)**: only a first name and a masked IBAN. The full IBAN comes from
  `bancontact_payconiq_get_refund_iban`, and only for a succeeded payment.
* **Payout**: the bank transfer from Bancontact to the merchant's IBAN. By default all succeeded payments of a day are
  paid out together on the next working day as one line (a *bulked* payout); invoice products are paid out one payment
  at a time. A `bulkId` given at creation splits the payouts into groups.
* **Refund**: money back to the payer. Either the merchant transfers it by bank using the payer's IBAN, or the refund
  API does it and deducts it from the next payout. Refund statuses: `PENDING`, `REFUNDED`, `FAILED`.

## Belgian specifics

* **Amounts are integer euro cents** in every request: `1250` is EUR 12.50. Results carry both `amountCents` and
  `amountEur`. Only EUR exists. Never pass a decimal amount.
* **VAT**: a payment amount is what the customer paid, VAT included. The API knows nothing about VAT rates or invoices.
  Turnover and VAT figures belong to the bookkeeping system.
* **Structured communication** (*gestructureerde mededeling*, `+++123/4567/89002+++`): for invoice QR codes the
  reference is the 12 digits without plus signs and slashes. `bancontact_payconiq_build_qr_link` and
  `bancontact_payconiq_check_reference_paid` do this conversion and check the modulo 97 check digits.
* **Bank statement text**: a bulked payout arrives as `YYYYMMDD-<payoutId>-<bulkId or NONE>-PQ-BulkRecon-<merchantId>`.
  The second part is the payout ID to pass to `bancontact_payconiq_list_payout_payments`. An individual payout line
  starts with `Payconiq <paymentId> <merchant name> <reference> <description>`.
* **Days**: `bancontact_payconiq_summarize_payments` groups by the calendar day in Belgium (Europe/Brussels). A date
  given as `YYYY-MM-DD` in `from` or `to` is a UTC day, so it starts at 01:00 Belgian time in winter and 02:00 in
  summer. For an exact Belgian day pass full date-times, for example `2026-12-14T23:00:00.000Z` to
  `2026-12-15T22:59:59.999Z`.
* **Closing time**: the payout day closes at 00:00 CET by default. Payments from Friday, Saturday and Sunday may reach
  the bank account only on Monday or Tuesday.
* **Personal data**: payer names and IBANs fall under the GDPR. Fetch the full IBAN only to prepare a refund, and do
  not copy it into other systems without a reason.

## Limits

* The vendor publishes no rate limit numbers. HTTP 429 means wait; the server reports it and does not retry by itself.
* Search returns at most 100 payments per page. `bancontact_payconiq_summarize_payments` reads up to `maxPages` pages
  (default 10, so 1000 payments) and sets `truncated: true` when the period holds more. Then shorten the period or
  raise `maxPages` (up to 50) before quoting totals.
* Without `from`, the API searches from yesterday only. Always pass `from` for anything older.
* Payout data for a day is available from the next day at 09:00 CET. Payout payment and refund lists cover at most
  30 days per call.
* A payment request lives 2 minutes in store and 20 minutes online, then it becomes `EXPIRED`.

## Gotchas

* The payout and refund tools need signed requests (JWS) that many merchants never set up. When they answer that
  variables are missing, say so and use the payment tools instead; do not ask the user to turn on writes.
* "No payment with this reference" does not prove non-payment: the customer may have paid by bank transfer or card, or
  the payment sits under another product. Check the bank or the bookkeeping before sending a reminder.
* Many expired and cancelled payments are normal: every QR code shown on a till that the customer did not scan in time
  leaves one. Count only `SUCCEEDED` as revenue.
* A succeeded payment cannot be cancelled. It needs a refund.
* `bancontact_payconiq_create_refund` returns an `idempotencyKey`. When the call fails or times out, retry with the
  same key; a new key creates a second refund.
* Refunds through the API are refused when the next payout does not hold enough money.
* The fees Bancontact charges per transaction are not in this API. Payout amounts are payments minus refunds.
* `bancontact_payconiq_build_qr_link` calls nothing and creates nothing; it only works for Invoice, On a Receipt and
  Top Up products. A top-up code stays valid and can be paid several times until it is revoked.
* QR codes printed with the old `payconiq.com` links were only guaranteed until 15 June 2026; after that date they may
  no longer work ([Payment link update](https://docs.bancontactpro.com/guides/general/payloadurlupdate)). If a customer
  says a printed code does not scan, a reprint with a `pay.bancontact.net` link from
  `bancontact_payconiq_build_qr_link` is the likely fix.
* Bancontact's developer portal says the **Invoice** and **Online Sales** products are no longer offered directly by
  Bancontact. Merchants who already have one keep using the same API; new merchants are sent to partners.
* `bancontact_payconiq_get_refund_iban` needs an API key with the `MERCHANT_REFUND` authority. A 403 there usually means
  the key lacks it, not that the payment is missing.
* Error messages carry a `traceId`. Give it to the user when they need to contact `devsupport@bancontact.com`.

## Good first questions

1. "Is the Bancontact connection working, and for which shop?" → `bancontact_payconiq_get_connection_status`
2. "Did the customer at the till just pay?" → `bancontact_payconiq_search_payments` (no filters, newest first)
3. "How much came in through the QR code last week, per day?" → `bancontact_payconiq_summarize_payments`
4. "Has invoice 2026-0153 been paid by QR code?" → `bancontact_payconiq_check_reference_paid`
5. "Which payments failed today, and why?" → `bancontact_payconiq_search_payments` with `statuses`
6. "What is inside the Bancontact payout of 15 December on my bank statement?" → `bancontact_payconiq_list_payouts`,
   then `bancontact_payconiq_list_payout_payments` and `bancontact_payconiq_list_payout_refunds`
7. "Give me a QR code for invoice 2026-0153 of EUR 242." → `bancontact_payconiq_build_qr_link`
8. "This customer paid twice, where do I send the money back?" → `bancontact_payconiq_get_refund_iban`
