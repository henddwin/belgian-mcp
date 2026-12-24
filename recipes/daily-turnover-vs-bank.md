# Daily turnover vs what reached the bank

**Question:** "Yesterday the restaurant sold X according to the till. Did all the card, Bancontact and cash money
actually reach the bank?"

## Servers and why

| Server | Why |
|---|---|
| [lightspeed](../packages/lightspeed/AGENTS.md) | Turnover per business day, split per payment method, tips, cash rounding. |
| [bancontact-payconiq](../packages/bancontact-payconiq/AGENTS.md) | Bancontact Pro QR payments and their payouts. |
| [ponto](../packages/ponto/AGENTS.md) | The payout lines and cash deposits on the bank account. |
| [mobility-be](../packages/mobility-be/AGENTS.md) (optional) | Which days are bank working days, to know when a payout is due. |

## Steps

1. `lightspeed_get_day_summary` with `date: "2026-12-20"`. Read `total_incl_vat`, the split per payment method,
   `total_tips`, `total_cash_rounding` and `data_complete`. For a week use `lightspeed_get_sales_summary` with `from`
   and `to`.
2. `lightspeed_list_payment_methods` once, to see which method codes are cash, Bancontact card, credit card, QR,
   vouchers.
3. Bancontact Pro (QR) for the same Belgian day: `bancontact_payconiq_summarize_payments` with
   `from: "2026-12-19T23:00:00.000Z"`, `to: "2026-12-20T22:59:59.999Z"` (winter) and `statuses: ["SUCCEEDED"]`.
4. Its payout: `bancontact_payconiq_list_payouts` with `date` = the next working day, then
   `bancontact_payconiq_list_payout_payments` with `payoutId`. These need signed requests; if the tool says they are
   not set up, skip to step 5 and match on the bank text.
5. On the bank: `ponto_search_transactions` with `direction: "in"`, `from` = the business day, `to` = four working days
   later, and `text` per provider: `"PQ-BulkRecon"` for Bancontact Pro bulk payouts, the card acquirer's name
   (for example `"Worldline"`) for card payouts, and the cash deposit description the bank uses.
6. Card fees, if the restaurant uses Lightspeed Payments: `lightspeed_list_payment_fees` with `from` and `to`.
7. Optional: `mobility_be_check_date` on the payout day; payouts skip weekends and legal holidays.

## Joining the data

- Business day in Lightspeed ↔ Belgian calendar day in Bancontact: they differ for sales after midnight, which belong
  to the day the service started (`next_start_of_day`).
- Bancontact payout ↔ bank line: the statement text `YYYYMMDD-<payoutId>-<bulkId or NONE>-PQ-BulkRecon-<merchantId>`
  carries the payout id.
- Card payouts ↔ bank: one lump sum per day per acquirer, net of fees. Match on date and amount; the per-transaction
  detail is in the acquirer's own report, not here.

## Belgian gotchas

- Lightspeed figures include VAT. Several VAT rates mix on one receipt; read `vat_breakdown`, never guess.
- Tips are not turnover, and cash rounding to 5 cents explains small differences on cash.
- "Bancontact" can mean three things: the card on a terminal (paid out by the acquirer), Bancontact Pro QR (paid out
  by Bancontact, visible in this server), or Bancontact through Mollie. Only the second shows up in
  `bancontact_payconiq_*`.
- Weekend takings reach the bank on Monday or Tuesday.
- The figures here are management figures. The legal Z report comes from the certified cash register (GKS/SCE).

## What to show

Per day: till total per payment method, expected payout per provider, what arrived on the bank (date, amount,
Ponto transaction id), the difference and a likely reason (fees, timing, refunds, tips). Say when the day is not
complete (`data_complete: false`) or the bank sync is old.

## Never without asking

- No refunds (`bancontact_payconiq_create_refund`) and no cancellations; they move real money.
- Do not change items or prices in Lightspeed (`lightspeed_update_item` goes live on the POS at once).
