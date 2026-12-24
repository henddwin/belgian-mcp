# Month-end cash position

**Question:** "How much cash do we have at the end of the month, what comes in and goes out in the next weeks, and do
the bank balances agree with the books?"

## Servers and why

| Server | Why |
|---|---|
| [ponto](../packages/ponto/AGENTS.md) | Real balances per bank account, pending items, cash flow by week or month. |
| One accounting server: [yuki](../packages/yuki/AGENTS.md), [exact-online](../packages/exact-online/AGENTS.md) or [octopus](../packages/octopus/AGENTS.md) | Bank balance as booked (class 55), open receivables and payables with due dates. |
| [mobility-be](../packages/mobility-be/AGENTS.md) (optional) | Working days left, when a due date falls on a holiday. |

## Steps

1. `ponto_list_accounts`: `current_balance`, `available_balance`, `balance_reference_date` and `synchronized_at` per
   account, plus totals per currency.
2. `ponto_list_account_issues` with `within_days: 14`: accounts whose bank authorization expired or soon expires, or
   whose last sync is stale. Their balance is old; say so.
3. `ponto_list_pending_transactions` with `account_id` for the main accounts: already in the available balance, not
   booked yet.
4. `ponto_summarize_cash_flow` with `from` = first day of the month three months back and `group_by: "month"`. It
   lists `own_account_transfers` apart; leave those out of in and out.
5. Booked bank balance on the same date:
   - Yuki: `yuki_get_gl_balances` with `date: "2026-12-31"` and `codePrefix: "55"`.
   - Exact Online: `exact_online_get_trial_balance` with `year`, `period_from` and `period_to` = the month and
     `code_prefix: "55"`; or `exact_online_list_bank_entries` for the closing balance per statement.
   - Octopus: `octopus_list_journals` (find the F journals), then `octopus_get_journal_balance` with `bookyearId` and
     `journalKey: "F1"` per bank journal.
6. What is due:
   - Yuki: `yuki_list_open_receivables` and `yuki_list_open_payables`.
   - Exact Online: `exact_online_get_outstanding_overview` (one call), then `exact_online_list_payables` for detail.
   - Octopus: `octopus_list_open_receivables` and `octopus_list_open_payables` (or `octopus_list_unbalanced_invoices`
     with `journalPrefix: "A"` for names).
   Bucket them into "overdue", "due before month end", "due next month".
7. Optional: `mobility_be_count_working_days` from today to month end; payments due on a holiday or weekend move.

## Joining the data

- Bank account in Ponto (`reference`, normally the IBAN) ↔ bank ledger account in the books (55xxxx) or Octopus F
  journal. Ask the user for the mapping once if the account names do not make it obvious.
- Open items join on nothing here; they are summed per due-date bucket.

## Belgian gotchas

- PCMN class 55 = bank, 57 = cash in hand. In Yuki debit is positive, so a positive 55 balance is money on the bank.
- The difference between Ponto and the books is usually timing: statements not yet booked, or booked on suspense
  account 499. Show it, do not "fix" it.
- VAT payable (451) and withholding tax and social security on wages (453, 454) are real cash out, often due around
  the 20th of the month (monthly VAT return) or the quarter. Read them from the balances; do not guess the amount.
- Card and Bancontact takings of the last days of the month are paid out a working day or more later.
- "End of month" can be the end of the fiscal year. Check `octopus_list_bookyears`,
  `exact_online_list_financial_periods` or Yuki's `startDate` before assuming the calendar year.

## What to show

1. Cash today: per account and total, with "bank data as of `<synchronized_at>`".
2. Bank vs books: per account, the difference and the likely reason.
3. Next 30 days: expected in (open receivables by due date), expected out (open payables, VAT, wages if known), and
   the resulting low point. Mark which figures are certain (booked balances) and which are expectations (due dates).

## Never without asking

- No payments. `ponto_create_payment` and `ponto_create_bulk_payment` only prepare transfers that a person signs, but
  even preparing them needs the user's explicit yes on payee, IBAN, amount and date.
- No `ponto_start_synchronization` without the user present and their real IP address.
