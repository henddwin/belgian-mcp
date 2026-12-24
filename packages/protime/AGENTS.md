# Protime for agents

What an AI agent must know before using the `protime_*` tools.

Sources: the [Protime API documentation](https://documentation.myprotime.eu/protimeapi/) and its
[OpenAPI document](https://documentation.myprotime.eu/protimeapi/swagger/swagger.json), and the
[Protime home page](https://www.protime.eu/), read on 24 December 2026. Anything not confirmed there is marked
**unverified**.

## The data model in plain words

* **Tenant**: one Protime customer, reached at `https://<tenant>.myprotime.eu`. Everything below belongs to exactly
  one tenant; no call crosses tenants.
* **Person**: an employee with an integer Protime `id`, an `employeeNumber`, in-service and out-of-service dates. Protime
  returns `externalReferences` (for example the payroll number) only when a request asks for them, and this server
  never does. Clockings, absences and totals point at
  `person.id`; use `protime_get_person` to put a name on it.
* **Department**, **shift definition**, **absence definition**: reference lists with an id, a code and a name with
  translations (`name.default` plus `translations` such as `NL`, `FR`, `EN`).
* **Clocking**: one registration on a terminal or app on a `date`, at `timeOfDayInMinutes` (minutes since midnight,
  documented as between -1440 and 2880, so a time can fall on the day before or after `date`). `kind` is `InOut` (in or out), `Reason` (with an absence reason), `Activity` or `ActivityEnd` (`NotSupported` for kinds the API does not expose), and `status` is `Active`, `Deleted` or `Unknown`. `calculatedTimeOfDayInMinutes` is the
  time after corrections, and `originalTimeOfDayInMinutes` only appears when someone edited the clocking.
* **Absence** (absence instance): one absence of one person on one `date`, with the requested and the resulting
  absence definition, `durationInMinutes`, `dayPart` and `approvalLevel` (`AwaitingApproval`, `Approved`,
  `NotApproved`, `NotApprovedByPriorities`, `NotApprovedByCalculations`, `Unknown`). `status` says how it was registered
  (`Manual`, `Auto`, `Calendar` and others), not whether it was approved.
* **Calculated totals**: Protime's own day result per person: normal time, time present, calculated presence, weekly
  and pay-period hours, flextime of the day and the running `flextimeBalanceInMinutes`.
* **Assignment**: a planned period of work for a person (from and until date, start and end time, break), optionally
  on activities.
* **Hours-to-validate request**: a request to have extra hours validated, with the durations asked for, a `status`
  (`Requested`, `Approved`, `Refused`, `Deleted`, `Uninitialized`), who asked and a comment thread.
* **Contract**: the work-time contract (or an `Addendum` with a `parentContract`), with a `contractPercentage`,
  `contractHoursInMinutes` and `fullTimeEquivalentInMinutes` per contract period of `numberOfDaysInContractPeriod`
  days.

## Belgian specifics

Protime is based in Mechelen and part of the SD Worx group (footer of protime.eu). It registers time and absences; it
is not the payroll: worked hours and absences go to the social secretariat. Absence codes are the employer's own and
usually follow Belgian leave types (the reference sample has `ANCIËNNITEIT`, seniority days), with names in Dutch,
French and English. Protime does not store enterprise numbers, Dimona or joint committees in these collections. For
Belgian payroll rules read [guides/belgium.md](../../guides/belgium.md) and
[guides/social-secretariats.md](../../guides/social-secretariats.md).

## Rate limits

Application rate limiting is "not currently active", but infrastructure throttling can still answer 429, and the
guide warns that "excessively broad requests" are throttled (Reference > Responses; How-to > Fetch resources). Filter
on people and keep date ranges short. Each dated list allows at most one year per request (assignments: no documented
maximum).

## Gotchas

* **Minutes, not hours.** Every time and duration is in minutes. 480 is 8 hours; a time of 855 is 14:15.
* **Pages.** Every list returns one page and a `next_link`. A page with an empty list and a `next_link` is not the
  end: keep going until `next_link` is null. With a person filter, pages are cut per 100 people; if the people change
  between pages Protime answers 409 and you start again.
* **Soft-deleted clockings are included** with `status: "Deleted"`. Leave them out when you count hours.
* **A date range is required** for clockings, absences, totals, assignments and validation requests. Departments,
  absence definitions and shift definitions take no filter at all.
* **Approval is `approvalLevel`**, not `status`, on absences.
* **Scopes shape the answer.** A 403 (and, per the collection pages, sometimes a 401) means the credentials lack the
  read scope for that collection;
  `protime_get_status` shows the granted scopes.
* **Trimmed personal data.** Person answers never include national register or social security number, bank account,
  passport, PIN, badge, birth date, address or hourly rate, and clockings drop GPS. Do not tell the user Protime lacks
  them.
* The value 9999 for `timeOfDayInMinutes` appears in the reference samples on deleted and reason clockings; its meaning
  is not documented (**unverified**: treat it as "no time").

## Before you write

This server has no write tools. To correct a clocking, approve an absence or change planning, the user does it in
myProtime.

## Good first questions

* "Is the Protime connection working, and which scopes do we have?"
* "Show the clockings of person 31 last week, without deleted ones."
* "What is everybody's flextime balance at the end of last month?"
* "Who has an absence awaiting approval next week, and of which type?"
* "Which hours-to-validate requests are still open this month?"
* "What is the contract percentage of each part-timer?"
