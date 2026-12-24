# Check a supplier's annual accounts trend

**Question:** "Our main supplier wants a 30 % advance on a large order. Is it getting weaker? Show me five years of
its annual accounts."

## Servers and why

| Server | Why |
|---|---|
| [nbb-cbso](../packages/nbb-cbso/AGENTS.md) | Filed annual accounts at the National Bank: figures per year, raw rubrics, directors, shareholders, PDF. |
| [kbo](../packages/kbo/AGENTS.md) | Confirm the enterprise number, legal form and juridical situation first. |
| [companyweb](../packages/companyweb/AGENTS.md) (optional) | Score, RSZ summonses and payment behaviour on top of the filed figures. |
| Your ledger (optional): [yuki](../packages/yuki/AGENTS.md), [exact-online](../packages/exact-online/AGENTS.md), [octopus](../packages/octopus/AGENTS.md) | How much you buy from them, to size the exposure. |

## Steps

1. `kbo_get_enterprise` with `number`. Stop if the juridical situation shows bankruptcy, dissolution or judicial
   reorganisation, and report that first.
2. `nbb_cbso_list_filings` with `enterprise_number`. Note the model per year (`m02` full, `m01` abbreviated, micro), the
   deposit type and which filing is flagged `latestAccounts` per exercise.
3. `nbb_cbso_get_figure_history` with `enterprise_number` and `years: 5`.
4. Where a headline is `null`, read the rubric directly: `nbb_cbso_get_rubrics` with `reference` and `codes: ["10/15",
   "17/49", "42/48", "54/58", "9900", "9904", "40", "440/4"]`. `nbb_cbso_explain_code` with `kind: "rubric"` explains a code.
5. For exercises without JSON (PDF filings, or filed before April 2022): `nbb_cbso_get_filing_pdf` with `reference`,
   and read the figures from the PDF.
6. `nbb_cbso_list_administrators` and `nbb_cbso_list_shareholders` for the latest filing; compare with the year before.
7. Optional: `companyweb_get_financial_health` with `vat_number`.
8. Optional exposure: `yuki_search_contacts` / `exact_online_search_accounts` / `octopus_search_relations` by VAT
   number, then the supplier history (`octopus_list_supplier_history`, `exact_online_list_purchase_entries` with
   `supplier_id`) for what you bought this year.

## Ratios worth computing

From the rubrics, per year: equity (`10/15`) and its trend; solvency = equity / total assets (`20/58`); current
ratio = current assets (`29/58`) / short-term debts (`42/48`); cash (`54/58`); result for the period (`9904`); gross
margin (`9900`) or turnover (`70`) where disclosed; supplier debts (`440/4`) against the year before; staff FTE.

## Joining the data

- Everything joins on the 10-digit enterprise number. NBB years are the calendar year in which the exercise ended.
- `N` is the exercise, `NM1` the previous one in the same filing. When a later filing restates a year, prefer the
  later filing's own `N` figures and say so.

## Belgian gotchas

- Abbreviated and micro models often hide turnover. Compare gross margin, not turnover, across those years.
- A switch of model (for example from `m02` to `m01`) changes which rubrics exist; do not read a missing rubric as zero.
- A `Correction` filing replaces the earlier figures for that exercise.
- Accounts are filed up to 7 months after year end: on 24 December 2026 the 2025 accounts of a calendar-year company
  should be in, the 2026 ones not yet.
- Negative equity in a BV triggers the alarm-bell procedure; for an NV, equity below half the capital does. Mention it
  as a signal, not as a legal conclusion.
- Exempt entities and late filers have no filings. "No filings" is a red flag to check, not proof of anything.

## What to show

A five-year table (equity, solvency, current ratio, cash, result, gross margin or turnover, FTE) with arrows for the
trend, the model per year, and a plain verdict in two or three sentences. Cite each column by filing reference
(`2025-00012345`) and give the PDF route for years without data.

## Never without asking

- Nothing here writes. Do not pay the advance or change payment terms with the supplier; this answer informs the
  user's decision.
