# SEPA direct debit failures

**Question:** "Which direct debits failed this month, why, and which of those invoices are now overdue in the books?"

## Servers and why

| Server | Why |
|---|---|
| [twikey](../packages/twikey/AGENTS.md) | Mandates, debit transactions with their bank error code, collections, invoices. |
| One accounting server: [yuki](../packages/yuki/AGENTS.md), [exact-online](../packages/exact-online/AGENTS.md) or [octopus](../packages/octopus/AGENTS.md) | Whether the invoice behind the debit is still open. |
| [ponto](../packages/ponto/AGENTS.md) | Reversals and collection credits on the bank account. |

## Steps

1. `twikey_check_connection`: production or beta, and whether feed tools are enabled.
2. Find the failures, depending on what is available:
   - Feeds on: `twikey_read_transaction_feed` until it returns nothing. **This consumes the feed**: keep the `last`
     value from each answer so the same changes can be read again with `resume_after`, and tell the user another
     process reading the same feed will no longer see them.
   - Feeds off: `twikey_list_collections` with `from: "2026-12-01"` to see the batches, then
     `twikey_list_transactions` with `mandate_number` for the customers in question and `state: "ERROR"`; or
     `twikey_export_transactions` with `from_id` = the first transaction id of the month.
3. Per failure, read `bkerror` and `bkmsg` (`AM04` insufficient funds, `AC04` account closed, `MS03` no reason given),
   `final` (false: Twikey is still dunning; true: a person must act) and `link` (the payment link sent during dunning).
4. Mandate state: `twikey_get_mandate` with `mandate_number`. `collectable: false` or a cancelled mandate means no
   further debits will work.
5. The invoice behind it: `twikey_get_invoice` with `invoice` (number) when Twikey holds invoices; otherwise the
   transaction `reference` is usually your invoice number.
6. In the books: `yuki_check_invoice_status` with `reference`, or `exact_online_list_receivables` with `account_id`, or
   `octopus_list_open_receivables` with `relationId`.
7. On the bank: `ponto_search_transactions` with `text` = the Twikey creditor or collection description, `from` = the
   collection date. A failed debit after a collection often appears as a separate reversal line with the opposite
   sign.

## Joining the data

- Twikey transaction `reference` / invoice number ↔ ledger invoice number or OGM.
- Twikey `customer_number` ↔ your CRM or ledger customer code; when that is not shared, use the VAT or enterprise
  number on the Twikey customer (`twikey_get_customer`: `coc` = enterprise number, `vatno` = VAT number).
- Mandate IBAN ↔ bank counterpart IBAN for reversals.

## Belgian gotchas

- B2B mandates must be accepted by the debtor's bank (`SIGNED_PENDING_DEBTOR_BANK` until then); a debit on them fails.
- A `PAID` debit can still be reversed later when a consumer disputes it (CORE mandates allow that for weeks); the
  transaction then turns into `ERROR`.
- The books may show the invoice as paid if the collection was booked as a whole and the reversal was not booked yet.
- Messages use SEPA characters only; a 12-digit value with a valid checksum is treated as an OGM.
- Lookup calls are rate limited per minute. Do not loop over hundreds of mandates; narrow the question.

## What to show

Per failed debit: customer, invoice, amount, collection date, bank reason in plain words, final or still in dunning,
mandate state, open in the books yes/no, and the next sensible step (wait for dunning, ask for a new mandate, send a
payment link, call the customer). Cite Twikey transaction ids and the ledger used.

## Never without asking

- No new debit (`twikey_create_transaction`), invoice re-offer (`twikey_send_invoice_action` with `reoffer`), payment
  link with `send_invite`, or mandate cancellation (`twikey_cancel_mandate`, which cannot be undone). Each moves money
  or reaches the customer; confirm amount, customer and channel, and reuse the same `idempotency_key` on a retry.
- Do not ask the user to enable feeds just to answer one lookup.
