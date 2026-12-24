# Officient: what an agent should know

Officient (now Exact Officient) is a Belgian HR platform, owned by Exact since 2020. Small and medium companies keep
their employee files, time off, wages, contracts, assets and company cars in it, and it passes payroll input to a
social secretariat. API reference: <https://apidocs.officient.io/reference>.

## The data model in plain words

- **Account**: one company in Officient. `company_id` identifies the account. It is not a person id.
- **Person**: an employee, freelancer or intern. Integer `id`, valid only inside this account. A person can be
  archived (`archived` in the list, `deleted` in the detail); archived people are hidden from lists by default.
  There is no single call that returns everything about a person: profile, calendar, wage, contracts, assets and
  documents are separate calls.
- **Team**: a flat list of id and name. A person has one team, shown in the person detail. The teams list does not
  return members, and the people list does not return the team.
- **Role**: the function title of a person, with a start date. **Manager** is `current_reports_to` in the person detail.
- **Calendar**: per person, one entry per day with `scheduled_minutes` (what the weekly schedule says) and a list of
  events. An event has an `event_type` (`sick_day`, `education`, or `custom` for the account's own types), a `type`
  (`time_off` subtracts from the schedule, `overtime` adds to it), a `working` flag (0 for holiday and sickness, 1 for
  overtime, education, remote work), a status (`approved` or `pending`), a start time and a duration, both in minutes.
  `company_days_off` are the public and company holidays.
- **Event types and limits**: each account defines its own types per year (for example "Verlof", "ADV", "Overuren").
  A limit per person and year says how much of a type is allowed: in days, in minutes, unlimited, or leave accrual.
- **Calendar request**: a request by an employee that waits for approval (`pending`) or is handled (`closed`); each
  requested day has its own outcome (`pending`, `accepted`, `declined`).
- **Wage**: a record with a start and end date, a type (`employee_paid_monthly`, `employee_paid_hourly`,
  `freelancer_paid_hourly`, `freelancer_paid_monthly`, `freelancer_paid_daily`, `intern_not_paid`), a rate, an
  estimated monthly employer cost split in components, and the weekly schedule in minutes per weekday. A person has
  a history of these records; the current one is the contract in force.
- **Contract**: a document to sign (employment contract, addendum, policy), with signatures and dates. It is the
  paperwork. Pay and working time are in the wage record.
- **Asset**: equipment handed to a person (laptop, phone, keycard). **Vehicle**: a car, motorbike or bicycle in the
  fleet, with fuel, CO2, contract type (`buy`, `hire`, `op_lease`, `fin_lease`), catalogue value and yearly cost.
- **Document**: a file attached to a person, asset or vehicle. This server returns metadata only.
- **Expense**: a claim by an employee with an amount or a kilometre allowance, a status and a payout method.
- **Custom fields**: accounts add their own fields to people, assets, vehicles and contracts. They come back in the
  detail calls as `custom_fields` with name, type and value. Lease end dates and badge numbers usually live here.

## Belgian specifics

- **Officient is not the payroll engine.** Payslips, withholding tax and social security are calculated by a social
  secretariat (SD Worx, Acerta, Securex, Liantis, Partena and others). `linked_payroll_provider` on a person tells
  which one. Wage amounts in Officient are HR estimates of the employer cost, not what is on a payslip. Do not present
  them as net pay.
- **National number** (rijksregisternummer / numéro de registre national): 11 digits, often written
  `YY.MM.DD-XXX.CC`. It is sensitive under GDPR and Belgian law restricts its use. `officient_get_person` hides it
  unless `include_sensitive` is true. Do not copy it into answers unless the user asks for that exact field.
- **Dimona**: the electronic declaration to the RSZ/ONSS that must be filed before an employee starts (IN) and when
  they leave (OUT). `officient_list_dimonas` shows what Officient knows. A missing or `failed` IN for someone who
  starts soon is worth flagging. This server cannot file a Dimona.
- **Working time**: a Belgian full-time week is usually 38 hours, which Officient shows as 456 minutes per day
  (7 h 36). Companies that work 40 hours give ADV/RTT days as compensation; those show up as an event type with a limit.
- **Legal holidays**: full-time employees have 20 legal holiday days per year in a five-day week, based on work in
  the previous year. Extra days (seniority, sector, ADV) are separate event types. Names are free text per account,
  often in Dutch or French ("Verlof", "Wettelijke vakantie", "Congé légal", "Ziekte").
- **Public holidays**: Belgium has 10. They are in `company_days_off`, not in a person's events.
- **Company cars**: the benefit in kind depends on catalogue value, CO2, fuel and the date of first registration,
  all of which `officient_get_vehicle` returns. The yearly reference CO2 values change; look them up, do not guess.
- **Meal vouchers, eco vouchers and similar benefits** appear as `custom_components` in the estimated monthly cost
  of a wage, with the description the company typed.
- **Languages**: `preferred_language_code` is per person (`nl`, `fr`, `en`, ...). Write to an employee in that language.
- General Belgian background: [guides/belgium.md](../../guides/belgium.md).

## Rate limits

Officient allows 30 calls per 5 seconds and answers an empty HTTP 429 above that
([rate limiting](https://apidocs.officient.io/docs/rate-limiting)). This server keeps itself to 25 calls per 5 seconds
and retries a 429 after one window, so you do not have to pace your tool calls. `officient_list_absences` makes one
call per person per month: 100 people over one month take about 20 seconds.

Lists come in pages of 30. The list tools fetch pages for you up to `max` and say `truncated: true` when more exist.

## Gotchas

- **Durations are minutes, dates are `YYYY-MM-DD`.** The tools add `duration_hours` and a clock time where it helps.
  `start_time_minutes` is approximate: Officient does not always know the real start time.
- **Scopes decide what works.** A token without `wages:read` makes `officient_get_wage` fail with a 400 or 403 while
  the rest works. Report the missing scope to the user; do not try another route to the same data.
- **Leave balances are not a ready-made number.** The API gives the limit per type and the calendar gives what is
  booked. `officient_get_leave_balances` puts both side by side. For a limit in days, count booked days against
  `max_yearly_amount_days`, and remember half days: compare `booked_approved_minutes` with the person's daily
  schedule. Pending requests are listed separately. For `leave_accrual` and `unlimited` types there is no fixed total.
- **Expenses are filed by approval date.** An expense from May that was approved in June is in the June list. Only
  approved expenses are returned.
- **The change log goes back one week at most.**
- **Contracts have no person filter in the API.** `officient_list_contracts` with `person_id` reads the whole list
  and filters. On large accounts raise `max` if `truncated` is true.
- **PDF and document links expire.** The contract PDF link is valid for 30 seconds. Ask for it only when the user
  will open it now.
- **Archived people** stay searchable: `officient_search_people` can return `deleted: true` records. Check the flag
  before treating someone as a current employee.
- **`employment.last_employment_date`** is null for people who are still employed. Use `first_employment_date` for
  seniority and start dates.
- **Write tools change the calendar that feeds payroll.** Officient locks a person's calendar in months that payroll
  has already processed ([unlock calendar](https://apidocs.officient.io/reference/lockunlock-calendar)); an add or
  delete in such a month is expected to be refused (the exact error message is **unverified**). This server cannot unlock a month.
- **Writes are not retried after a server error.** If a write tool fails with a 5xx or a network error, check in
  Officient whether the change was made before you try again. Confirm with the user before every write. Requesting a
  contract signature sends an email to a real person.
- **Privacy**: answer the question asked. "Who is off next week" needs names and dates, not the reason for someone's
  sick leave to people who should not see it. When in doubt, ask the user who the answer is for.

## Good first questions

- "Who is off next week?" (`officient_list_absences`)
- "How many holidays does Sofie have left this year?" (`officient_search_people`, then `officient_get_leave_balances`)
- "Which leave requests are waiting for approval?" (`officient_list_leave_requests`, then `officient_get_leave_request`)
- "How many sick days did the team have in November?" (`officient_list_absences` with the month as range)
- "Who started this year, and was their Dimona IN accepted?" (`officient_list_people`, `officient_get_person`, `officient_list_dimonas`)
- "What equipment and which car does Tom have? He leaves on Friday." (`officient_list_assets`, `officient_list_vehicles`)
- "Which company cars are diesel, and what is their CO2?" (`officient_list_vehicles`, then `officient_get_vehicle`)
- "Which contracts are still waiting for a signature?" (`officient_list_contracts`, then `officient_get_contract`)
- "What did we approve in expenses in November, per person?" (`officient_list_expenses`)
- "Which personal details changed this week?" (`officient_list_people_changes`)
