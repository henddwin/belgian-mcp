# Staff cost vs revenue

**Question:** "What was our staff cost as a share of turnover last month, per location and per day, and on which
days were we overstaffed?"

Typical for restaurants, bars and shops that plan in Strobbo and sell through Lightspeed.

## Servers and why

| Server | Why |
|---|---|
| [strobbo](../packages/strobbo/AGENTS.md) | Planned and clocked hours, labour cost per workspace, staffing per time slot. |
| [lightspeed](../packages/lightspeed/AGENTS.md) | Turnover per business day, excluding VAT. |
| [officient](../packages/officient/AGENTS.md) (optional) | For office staff not in Strobbo: estimated monthly employer cost per person. |

## Steps

1. `strobbo_list_workspaces` and `lightspeed_list_businesses`. Map each Strobbo workspace to a Lightspeed business
   location. There is no shared key: match on name and confirm the mapping with the user once.
2. Labour cost: `strobbo_get_cost_overview` with `dateFrom: "2026-11-01"` and `dateTo: "2026-11-30"` (hours and cost
   per workspace). If the reporting module is on, `strobbo_get_report` with `report: "revenue"` gives staff cost
   percentages per day directly; a 403 means the module is off.
3. Hours worked per day: `strobbo_list_time_registrations` with the same period. Note `open` and unvalidated
   clockings; they make the month incomplete.
4. Turnover: `lightspeed_get_sales_summary` with `business_location_id`, `from: "2026-11-01"`, `to: "2026-11-30"`. Use
   the turnover excluding VAT per day. Periods over 62 days need several calls.
5. Overstaffing per hour: `strobbo_get_staffing_report` with `durationInMinutes: 60` for the worst days, next to
   `lightspeed_list_sales` for those days (or `lightspeed_get_aggregated_sales` with `group_by: ["staff"]`).
6. Optional, for staff paid outside Strobbo: `officient_list_people`, then `officient_get_wage` per person for the
   estimated monthly employer cost.

## Joining the data

- Day key: Strobbo `businessDate` ↔ Lightspeed business day (YYYY-MM-DD). Both are Belgian days, but Lightspeed's day
  runs from the location's start-of-day hour, so a shift after midnight belongs to the previous business day in both.
- Location key: the mapping from step 1.
- People across Strobbo and Officient: match on `employeeNumber` or work e-mail, never on national number.

## Belgian gotchas

- Use turnover excluding VAT. Belgian restaurant prices include VAT at mixed rates.
- Tips are not turnover and are not wage cost in these figures.
- Strobbo's cost per hour is what the company entered, not a payslip. Officient wages are HR estimates of employer
  cost. The real cost (employer social security, holiday pay, end-of-year bonus) comes from the social secretariat; say
  the ratio is an estimate.
- Students (statute `Student`) and flexi-jobs carry much lower social charges; a shift change from students to regular
  staff moves the ratio without any change in hours.
- Strobbo hides national numbers and bank data by default. Do not ask to switch that on for this question.

## What to show

Per location: turnover excl. VAT, labour cost, ratio, hours, turnover per hour worked, for the month and per day. Mark
the five days with the highest ratio and show their hourly staffing next to hourly sales. Footnote: data period,
open clockings, and that costs are estimates from Strobbo (and Officient).

## Never without asking

- Do not import revenue into Strobbo (`strobbo_import_daily_revenue`): it changes what managers see.
- Do not create or delete open shifts (`strobbo_create_open_shift`, `strobbo_delete_open_shift`).
- Keep individual wages out of the answer unless the user asked for them and is entitled to see them.
