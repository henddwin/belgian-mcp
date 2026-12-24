# Shiftbase for agents

What an AI agent must know before using the `shiftbase_*` tools.

Sources: the [Shiftbase API reference](https://developer.shiftbase.com) and its OpenAPI document
(`openapi/reference/shiftbase-core.json`), read on 24 December 2026. Anything not confirmed there is marked
**unverified**.

## The data model in plain words

* **Account**: the one company this key belongs to, with a country, locale and time zone (`shiftbase_get_account`).
* **Location** and **department**: a department is a site or unit where people are scheduled (a restaurant, a shop).
  Each department belongs to a location and has its own timesheet rules (clock rounding, break calculation, approval).
* **Team**: a group inside a department; every roster and timesheet carries a `team_id`.
* **User** (employee): a person with a Shiftbase user id. `UsersGroup` links a user to departments with a permission
  group; the server turns that into `department_ids`.
* **Shift**: a template (code, name, start and end time). A **roster** is one scheduled shift for one user on one
  date. Recurring rosters share an `id`; `occurrence_id` (`<id>:<date>`) is unique per date.
* **Open shift**: a shift without an employee yet, with `instances_remaining` places left.
* **Timesheet**: the hours actually worked for one user on one date, with clock times, break, `total` hours, surcharges
  and a `status` of `Approved`, `Declined` or `Pending`.
* **Absentee** (absence): leave, sickness or another absence type (`absentee_option_id`, see
  `shiftbase_list_absence_types`) from `startdate` to `enddate` with `hours`, `days`, a status and `AbsenteeDay`
  hours per date (in the documented sample; **unverified** whether it is always returned). `open_ended` absences have no end date yet.
* **Contract**: the agreed hours per weekday (`mo` to `su`), their sum `contract_hours`, a start and end date (`null`
  is indefinite) and the hourly `wage`.

All ids are strings of digits. Rosters, timesheets and absences point at the employee with `user_id`.

## Belgian specifics

Shiftbase is Dutch software (Shiftbase B.V.); nothing in the API is specific to Belgium. It does not store Belgian
enterprise numbers, Dimona declarations or joint committees (paritair comité / commission paritaire), and it does not
calculate Belgian payroll: hours go to the social secretariat or payroll package through an export or a marketplace
link (Shiftbase lists one with SD Worx). For Belgian payroll rules read [guides/belgium.md](../../guides/belgium.md)
and [guides/social-secretariats.md](../../guides/social-secretariats.md). Whether many Belgian companies use Shiftbase
is **unverified**: Shiftbase's own pages do not say so.

## Rate limits

180 requests per minute per key. Over the limit Shiftbase answers 429 with a `Retry-After` header; the tool returns
that error with the wait time. Do not loop over days one call at a time: ask for a date range in one call.

## Gotchas

* **No dates means today.** Rosters, timesheets, absences and open shifts return only today when `min_date` and
  `max_date` are left out. Always pass the range you mean.
* **Times are local** to the account's time zone (`time_zone` in `shiftbase_get_account`), written as `HH:MM:SS`.
  Hours are decimal hours, often as strings (`"6.500000"`), not minutes.
* **Break** in a roster or timesheet is unpaid break minutes; `paid_break` is separate.
* **Unpublished rosters** (`published: false`) are drafts the employees have not seen.
* **Permissions shape the answer.** The key only sees departments and fields its permissions allow. A missing field or
  a 403 is a permission question, not missing data. Contracts need `View contracts` and `View salary`.
* **Plan gates.** Absences, the absence review and open shifts need at least the Basic plan; above the plan the API
  answers 426.
* **Trimmed personal data.** Employee answers never include birth date, social security number, bank account, passport,
  address or nationality, and timesheets drop clock-in GPS and IP fields. Do not tell the user Shiftbase lacks them.
* **No paging is documented** for these lists; a long date range returns everything in one answer (**unverified**
  whether Shiftbase caps it).

## Before you write

This server has no write tools. To approve hours or leave, or to change the schedule, the user does it in Shiftbase.
`shiftbase_check_absence_request` only runs Shiftbase's checks; it approves nothing.

## Good first questions

* "Is the Shiftbase connection working, and what time zone is the account in?"
* "Who is scheduled in the restaurant this Saturday?"
* "Who is clocked in right now?"
* "Which timesheets of last week are still pending?"
* "Who is off next week, and which leave requests still wait for approval?"
* "Which open shifts are left for the coming weekend?"
