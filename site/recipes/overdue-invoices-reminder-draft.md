# Overdue invoices with a reminder draft

**Question:** "Which invoices are more than 30 days overdue, are they really unpaid, and can you draft a reminder for
each customer?"

## Servers and why

| Server | Why |
|---|---|
| [teamleader](../packages/teamleader/AGENTS.md) | Invoices made in Teamleader, the customer's language and contact person. |
| One accounting server: [yuki](../packages/yuki/AGENTS.md), [exact-online](../packages/exact-online/AGENTS.md) or [octopus](../packages/octopus/AGENTS.md) | The books decide what is open; invoicing tools can lag behind. |
| [ponto](../packages/ponto/AGENTS.md) | Last check that no payment arrived since the books were updated. |

If invoicing happens in the accounting package itself, skip Teamleader and take contacts from there.

## Steps

1. Overdue list from the invoicing tool: `teamleader_list_open_invoices` with `overdue_only: true`. Keep rows where
   `days_overdue` is at least 30. Use `due`, not the invoice total: partly paid invoices are `outstanding` too.
2. Confirm in the books:
   - Yuki: `yuki_list_open_receivables` with `overdueOnly: true`, or `yuki_check_invoice_status` with `reference`.
   - Exact Online: `exact_online_list_receivables` with `min_days_overdue: 30`.
   - Octopus: `octopus_list_reminders` (overdue invoices and reminders already made, per relation).
3. Last bank check per invoice: `ponto_search_transactions` with `structured_communication` = the invoice's
   `payment_reference`, `direction: "in"`, `from` = invoice date. Drop every invoice that has a match and list it
   apart as "paid, not yet booked" (see [paid but still open](paid-but-still-open.md)).
4. Per remaining customer: `teamleader_get_company` with `id` (language, emails, payment term, other open invoices) and
   `teamleader_search_contacts` with `company_id` to find the person who handles invoices.
5. Draft one reminder per customer, not per invoice: all their overdue invoices in one message, with number, date,
   amount due, due date and the structured communication to pay with. Write it in the customer's `language` (`nl`,
   `fr`, `de`, `en`).

## Joining the data

- Teamleader invoice ↔ ledger item: invoice number (Teamleader writes `2026 / 12`; ledgers often store `2026/12` or
  `202612`) and, better, the OGM `payment_reference` (compare the 12 digits).
- Ledger item ↔ bank: OGM first, then amount and customer name.
- Customer across systems: VAT number / enterprise number.

## Belgian gotchas

- The books are the truth for "open". Teamleader marks an invoice `matched` only when the payment is matched there.
- Invoice numbers are per department and fiscal year in Teamleader; two departments can have the same number.
- For consumers, Belgian law (Book XIX of the Code of Economic Law) requires a free first reminder and a waiting
  period before costs may be charged (unverified here; check before adding any cost). For B2B, only add interest or
  a fixed fee if the user's terms and conditions provide it; ask, do not invent a clause.
- Tone: Belgian B2B reminders are short and polite. A first reminder assumes an oversight.
- Use the customer's language. In Brussels and around the language border, do not guess from the address; use the
  `language` field.

## What to show

A table of overdue invoices (customer, number, due date, days overdue, amount due, bank check result), the total, and
the list of "paid, not yet booked". Then one draft per customer, clearly marked as a draft. Cite Teamleader invoice ids
and the ledger used.

## Never without asking

- Do not send anything. Drafts stay in the answer. Sending tools exist outside this library (Billit's "Send payment
  reminders", Twikey's `twikey_send_invoice_action`) and in the user's mail client; each needs an explicit yes per
  customer.
- Do not log the reminder as a note (`teamleader_add_note`) or schedule a follow-up call (`teamleader_schedule_call`)
  unless the user asks.
