# Strobbo for AI agents

Strobbo is the staff planning and time registration system of many Belgian restaurants, bars, hotels, event venues and
shops. A manager plans shifts, employees clock in and out on a terminal or the app, leave is requested and approved in
Strobbo, and at the end of the month Strobbo prepares the payroll lines for the social secretariat. Strobbo also does
the Dimona declarations and contracts ([strobbo.com](https://strobbo.com/be-nl/api/), menu "Dimona & contracten"),
but the public API has no Dimona endpoint, so this server cannot read or send Dimona declarations.

All facts below come from Strobbo's OpenAPI document (`owr-public-services` 1.104.0,
<https://services.strobbo.com/api/documentation>, read 24 December 2026) unless another source is linked.

## The data model in plain words

- **Workspace**: a location (one restaurant, one shop). Has an `id`, an `externalNumber` and a `name`. Most filters use
  the external number.
- **Work area**: a part of a workspace (kitchen, bar, floor). Shifts and clockings belong to one work area.
- **Employee**: a person employed by the company. Addressed by `employeeCompanyId`. Carries a **statute** (set per
  company; the statute's `linkedContractType` is `Student`, `OTH Day` or empty), a **paygrade** (CAT1 to CAT9), a
  contract start and end, hours per week, wage per hour and cost per hour, and `employmentType` (`blueCollarWorker`
  for workers, `whiteCollarWorker` for employees).
- **Planning**: a planned shift on a `businessDate` with a start, an end and break minutes. It can be confirmed or
  rejected by the employee.
- **Open worktime** (open shift): a shift that still needs a number of people (`requiredAmount`,
  `remainingAmount`), with status `AVAILABLE`, `NOT_AVAILABLE` or `SENT`.
- **Time registration** (clocking): what was really worked. `time` is the registered (possibly rounded) start and end,
  `timeActual` the real clock moments, `workedTimeInMinutes` the result. `validated` and `manual` flags matter before
  payroll.
- **Absence**: leave or sickness on a date, in minutes, for a full day (`dayPart` 0), morning (1) or afternoon (2), with
  status `REQUESTED`, `APPROVED` or `REJECTED`.
- **Payroll lines**: what goes to the social secretariat: per employee and date an amount (hours) with a `wageCode`,
  cost centre and type. **Payroll closures** are periods that are already closed.
- **Reporting module**: ready-made reports (planned vs clocked, revenue and staff cost %, wages, illness, payroll,
  leave balance, hourly revenue). Only available when the "new reporting" functionality is enabled; otherwise 403.

## Belgian specifics

- Payroll lines carry the national register number (INSZ/NISS) as `inss`, and reports as `socialSecurity`. This server
  hides those, bank accounts, birth data and GPS locations unless the operator set `STROBBO_INCLUDE_SENSITIVE=1`. Do not
  ask the user to switch it on for a question that names or numbers can answer.
- Workers (arbeiders) and employees (bedienden) are paid differently; `employmentType` tells which.
- Strobbo's revenue import splits amounts into `net`, `tax` and `gross`. The document does not define them or name a
  currency; net excluding VAT and gross including VAT is the likely reading (**unverified**). The revenue report shows
  staff cost percentages and productivity scores next to revenue.
- Business dates are Belgian dates. Strobbo's date-time filters take UTC timestamps (`YYYY-MM-DDTHH:mm:ss.sssZ`). Give
  this server `YYYY-MM-DD` and it sends local midnight to local midnight in Europe/Brussels, including on the
  daylight-saving days.

## How the API behaves

- Base URL `https://services.strobbo.com/api`, JSON, header `ApiKey`. A wrong or unauthorised key gives HTTP 401 with an
  empty body (checked against the live host on 24 December 2026 with a dummy key).
- Functional errors are HTTP 409 ("Functional error, check details in response body"). The document does not link a
  body schema to the 409 answers; its only error schema, `ExtErrorDto`, is `{code, message}` (**unverified** that 409
  bodies use it). The reporting endpoints answer 400 for validation errors and 403 when the module is off. The server
  passes the status and whatever message Strobbo sends through.
- Some lists are bare arrays (employees, planning, clockings, payroll, cost overview, reports), others are wrapped in
  `{items}` (workspaces, payroll closures, timeclock aggregation) or `{items, page}` (statutes, open worktimes).
- `GET /employees` has no paging or name filter in the API; this server filters the full list itself.
- `GET /absences` and `GET /cost-overview` take `page` and `limit`; the default page size is not documented. Ask for
  the next page while a page comes back full.
- `GET /timeclock-aggregation` takes plain dates; whether `dateTo` is inclusive is not documented (**unverified**; the
  example runs from 2024-01-01 to 2024-02-01).
- The reporting endpoints give their date format as `date, YYYY-MM-DDTHH:mm:ss.sssZ`. This server sends Belgian
  midnight as a UTC timestamp (for 1 December that is `2026-11-30T23:00:00.000Z`). If Strobbo reads only the date part,
  the period would start a day early (**unverified**); check the first and last date in the rows.
- No rate limit is documented (**unverified**). Prefer one call for a week over seven calls for one day.

## Gotchas

- `employeeCompanyId` addresses an employee. Planning, clockings and absences give an `employee` object with `id`,
  `employeeNumber` and external ids. The documentation does not say whether `employee.id` equals `employeeCompanyId`
  (**unverified**); match on `employeeNumber` when you combine sources.
- Planned hours are computed by this server as end minus start minus break. Strobbo's own reports may round
  differently.
- An open clocking has no end; `strobbo_list_time_registrations` counts those as `open`. Unvalidated or manual
  clockings are worth mentioning before a payroll question.
- `strobbo_get_payroll_data` amounts are hours per wage code, not euros (**unverified**: the field is called `amount`
  and the document does not give its unit).
- The answer of `strobbo_list_employments` has no published field list; read it as it comes.
- Writes are off by default. `strobbo_import_daily_revenue` changes the staff cost percentages managers see; confirm the
  day, the workspace and the amounts with the user first.

## Good first questions

- "Who works this Saturday at the brasserie, and how many hours are planned in total?"
- "Which shifts for Christmas Eve are still open?"
- "Who clocked in today and has not clocked out yet?"
- "How many hours did we plan versus clock last week, per employee?" (reporting module)
- "What was our staff cost percentage per day last month?" (reporting module)
- "Which leave requests are still waiting for approval?"
- "Is November already closed for payroll, and which lines go to the social secretariat?"

## Sources

- OpenAPI document: <https://services.strobbo.com/api/documentation>
- API request form: <https://strobbo.com/be-nl/api/>
- Help centre: <https://help.strobbo.com/nl>
