# Customer paid, but the invoice is still open in the books

**Question:** "Which customers have already paid us, while their invoice still shows as open in accounting?"

Asked by bookkeepers before a reminder run and by owners who are about to chase a customer who already paid.

## Servers and why

| Server | Why |
|---|---|
| [ponto](../packages/ponto/AGENTS.md) | What actually arrived on the bank accounts (PSD2 copy of the bank). |
| One accounting server: [yuki](../packages/yuki/AGENTS.md), [exact-online](../packages/exact-online/AGENTS.md) or [octopus](../packages/octopus/AGENTS.md) | Which sales invoices are still open, with their payment reference. |
| [belgium](../packages/belgium/AGENTS.md) | Check and normalise OGM references and IBANs before matching. |

Use the accounting server the company really runs. Never mix two ledgers in one answer.

## Steps

1. Check freshness first: `ponto_list_accounts` (note `synchronized_at` per account) and `ponto_list_account_issues`.
   An account with an expired bank authorization has stopped updating; say so and leave it out of "not paid" claims.
2. Get the open sales invoices:
   - Yuki: `yuki_list_open_receivables` with `limit: 500` (optionally `asOfDate`).
   - Exact Online: `exact_online_list_receivables` with `limit: 500`. If `exact_online_list_divisions` returns more
     than one division, ask which company and pass `division`.
   - Octopus: `octopus_list_open_receivables` (rows have relation IDs, no names), or
     `octopus_list_unbalanced_invoices` with `journalPrefix: "V"`, which has names.
3. For each open item that carries a structured communication, look for the payment:
   `ponto_search_transactions` with `structured_communication: "+++090/9337/55493+++"`, `direction: "in"` and
   `from` set to the invoice date. Raise `max_scan` when the answer says `truncated: true`.
4. For open items without an OGM, search once per customer on name words and amount:
   `ponto_search_transactions` with `text: "<two distinctive words of the customer name>"`, `min_amount` and
   `max_amount` around the open amount, `direction: "in"`, `from` = invoice date.
5. For every candidate, confirm the item is still open in the books right now:
   - Yuki: `yuki_check_invoice_status` with `reference` (invoice number or payment reference).
   - Exact Online: `exact_online_get_account` with `account_id` and `include_open_items: true`.
   - Octopus: `octopus_list_customer_history` with `relationId` for the bookyear.
6. Optional cross-check on the ledger side: `yuki_list_bank_transactions` (`startDate`, `endDate`, `contains`) or
   `exact_online_list_bank_entry_lines` with `only_without_relation: true` shows bank lines the bookkeeper has not
   linked to a customer yet. Those are usually the cause.

## Joining the data

- **First key: OGM.** Compare the 12 digits only (strip `+++`, `/`, spaces). Ponto returns it as
  `structured_communication`; Exact as `payment_reference`; Yuki and Octopus in the item reference or description.
  Validate doubtful ones with `belgium_validate_ogm`: an invalid OGM on the bank line means the payer mistyped it.
- **Second key: amount + customer.** Match the exact open amount (EUR, two decimals), then the counterpart name.
- **Third key: IBAN.** `counterpart_reference` in Ponto against the bank account on the relation. A mismatch is not
  proof of non-payment: customers pay from other accounts.
- One payment can settle several invoices, and one invoice can be paid in parts. Exact returns one row per payment
  term, not per invoice.

## Belgian gotchas

- PCMN: customer receivables sit on class 40 (`400000`), bank on class 55. "Paid but open" usually means the bank
  line was booked on 499 (suspense) or not booked yet.
- Ponto data is as old as the last sync (four times a day). Yuki's back office can be days behind on bank statements.
- Card and Bancontact payouts arrive as one daily lump sum from the provider, never per customer. They cannot be
  matched to a B2B invoice this way; use [daily turnover vs bank](daily-turnover-vs-bank.md).
- Credit notes are open items too, with the opposite sign. Do not report a credit note as "paid".

## What to show

A table: customer, invoice number, open amount, bank date, amount received, counterpart name, how it matched (OGM,
amount + name, IBAN), and confidence. Below it, the bank sync time per account and the accounting system and
company used. Cite each row: "Ponto transaction `<id>` of `<date>`; Yuki open item `<reference>`".

## Never without asking

- Do not book, match or mark anything as paid. All servers here are read-only by default; if writes are on
  (`octopus_create_booking`, `banqup_mark_document_paid`), show the user the exact change and get a yes first.
- Do not start `ponto_start_synchronization`: it needs the present user's real IP address and their consent.
