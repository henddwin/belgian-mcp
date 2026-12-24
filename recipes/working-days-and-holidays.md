# Belgian working days and holidays for planning

**Question:** "How many working days do we have in the first half of 2027, which public holidays fall on a weekend so
we need replacement days, and when are the school holidays our staff will want off?"

## Servers and why

| Server | Why |
|---|---|
| [mobility-be](../packages/mobility-be/AGENTS.md) | Working-day counts, legal holidays with weekday, school holidays per community, one-date checks. |
| [belgium](../packages/belgium/AGENTS.md) | The ten legal holidays computed offline, as a cross-check. |
| [officient](../packages/officient/AGENTS.md) or [strobbo](../packages/strobbo/AGENTS.md) (optional) | Leave already booked or requested in that period. |

## Steps

1. `mobility_be_count_working_days` with `from: "2027-01-01"` and `to: "2027-06-30"`. It subtracts legal holidays on
   weekdays and lists weekend holidays apart.
2. `mobility_be_list_public_holidays` with `year: 2027` (or `from` and `to`). Check `legalHolidaysMissingUpstream` is
   empty; if not, trust `belgium_list_public_holidays` with `year: 2027`.
3. School holidays: `mobility_be_list_school_holidays` with `community: "nl"` (or `fr`, `de`, `all`), `from` and `to`.
   Read `communitiesWithoutData`: no rows is not "schools are open".
4. A single date: `mobility_be_check_date` with `date: "2027-05-06"`.
5. Optional, existing leave: `officient_list_absences` with `from` and `to`, or `strobbo_list_absences` with `dateFrom`,
   `dateTo` and `status: ["REQUESTED", "APPROVED"]`.

## Joining the data

- Everything joins on the calendar date (YYYY-MM-DD, Belgian day).
- Staff to school calendar: by the language of their children's school, which the user knows, not by home region.

## Belgian gotchas

- Ten legal holidays: 1 January, Easter Monday, 1 May, Ascension Day, Whit Monday, 21 July, 15 August, 1 November,
  11 November, 25 December. Easter Sunday and Whit Sunday are Sundays, not extra days.
- A legal holiday on a Sunday (or another usual inactive day) must be replaced by a working day chosen by the joint
  committee, the works council or a company agreement; the employer posts the replacement days before 15 December of
  the year before. The tool does not subtract replacement days: ask the user which days their company uses.
- Some joint committees move holidays (steel, PC 104: 11 November moved to 1 December). Community holidays (11 July,
  27 September, 15 November) and company days off are not legal holidays; add them only if the user says so.
- Flemish and French-speaking schools have different spring and autumn breaks since the French community reform; in
  Brussels it depends on the school's language.
- School holiday data comes from OpenHolidays and is marked unverified per year; point the user to the education
  department's calendar before a hard commitment.

## What to show

The working-day count with the holidays it subtracted, the weekend holidays that need a replacement day, and the
school holiday periods per community as a short list or month grid. If leave data was read: busy weeks where many
people are already off.

## Never without asking

- Do not add company days off or leave to anyone's calendar (`officient_add_calendar_event`) without an explicit yes;
  it feeds payroll.
