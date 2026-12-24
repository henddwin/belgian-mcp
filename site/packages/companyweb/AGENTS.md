# Companyweb for agents

What an AI agent should know before using the `companyweb_*` tools. Read [guides/belgium.md](../../guides/belgium.md)
first for enterprise numbers, legal forms and the fiscal year.

## The data model in plain words

* **One company, one lookup.** Companyweb answers a lookup with one large record that holds every section the
  customer's contract includes: identity, address, score, credit limit, directors, annual accounts, publications and
  more. All `companyweb_get_*` and `companyweb_list_*` tools that take a `vat_number` read from that one record, and
  the server caches it (15 minutes by default). Asking three questions about the same company costs one call.
* **Sections and the package.** Companyweb sells data per section. Every section in the answer carries a flag saying
  whether it is enabled for this customer. A tool lists sections that are not in the package under
  `notIncludedInYourPackage`. Say so plainly ("your Companyweb package does not include payment behaviour"); do not
  report it as "no data". An included section can still be empty: an empty list or `null` means Companyweb has
  nothing for that company.
* **Identifying a company.** For Belgium, give the VAT or enterprise number (`vat_number`). The server checks the
  mod-97 control digits and sends ten digits. When you only have a name, call `companyweb_search_companies` and
  pass the `registrationNumber` of the right hit as `vat_number` (for Belgian companies the two are the same).
  `registration_number` with another `country_code` is for foreign companies and works only if the contract covers
  that country.
* **Score and credit limit.** `score` is Companyweb's health indicator (`asInt`, `asDecimal`, and a text `info`).
  `creditLimit.limit` is the amount Companyweb advises as maximum outstanding credit. Both are Companyweb's opinion,
  not a guarantee; quote `info` with the number and say it comes from Companyweb.
* **Payment behaviour.** `paymentExperience` gives the share of invoices paid within 30 days, 30 to 60 days and so on.
  It is a separate paid section and often not in the package.
* **Annual accounts.** `companyweb_get_annual_accounts` returns one entry per fiscal year with the period, the date
  the accounts were filed and `figures` as key/value pairs under Companyweb's own key names. Do not rename or guess
  what a key means beyond its name; amounts are in `currency` (normally EUR).
* **Directors.** `currentManagement` lists people and companies with a mandate in this company. When a company holds
  the mandate, `companyRepresentedBy` is the natural person who acts for it. `externalManagement` lists mandates this
  company holds in other companies.
* **Group structure.** `parentCompanies` and `subsidiaryCompanies` come from filed participations (with share
  percentages). `kycLinkedEntities` is Companyweb's ownership graph for KYC: linked companies with link type and
  share, and natural persons with the `chain` of enterprise numbers that leads from this company to them. It helps
  with UBO-style questions but is not the official UBO register.
* **Alert list.** Companyweb can follow companies for you and report changes (address, status, score, credit limit,
  warnings, bankruptcy). `companyweb_list_alert_changes` reads the next page and confirms nothing, so the same changes
  should return until they are confirmed (inferred from the WSDL element names; unverified, see README). Confirming
  (`companyweb_confirm_alert_changes`) exists only when the operator set `COMPANYWEB_ALLOW_WRITE=1`. This server cannot
  add companies to the alert list; the user does that in the Companyweb web app.

## Belgian specifics

* **Enterprise number (KBO/BCE).** Ten digits, often written `0123.456.749`; the VAT number is `BE` plus the same
  digits. The last two digits are 97 minus the first eight modulo 97. Old nine-digit numbers get a leading zero.
* **Dates.** Companyweb sends dates as integers, read as `YYYYMMDD` (unverified, the format the OCA connector uses); the server turns them into `YYYY-MM-DD` and turns `0` into
  `null` (for example an `endDate` of `null` means the company has not ended).
* **Joint committees** (paritair comité / commission paritaire) decide which sector wage rules apply to staff.
* **Social security summonses** are summonses by the RSZ/ONSS (national social security office) for unpaid
  contributions. Together with a judicial reorganisation (WCO/PRJ), a bankruptcy or appointed curators they are strong
  warning signs.
* **Peppol.** Belgian B2B invoices must be sent as structured e-invoices from 1 January 2026, usually over Peppol.
  `companyweb_get_einvoicing_identifiers` shows whether a customer is registered (participant ID, often scheme
  `0208` with the enterprise number) and which document types it accepts.
* **Language.** `language` (NL, FR or EN) only changes descriptions such as function names and activity texts.

## Costs, limits and gotchas

* Companyweb does not publish rate limits or per-call prices. Assume each uncached lookup counts against the
  customer's contract. Do not loop over long lists of companies without the user asking for it.
* Search returns at most `limit` hits (default 25) and says when it truncated. Narrow with `postal_code_or_city`.
* A non-zero Companyweb status comes back as an error with the status code and Companyweb's message. Status 101 or
  302 usually means the login, password, integrator or login hash is wrong (unverified, see README).
* Links in the answers (report, detail page, publications) may require a Companyweb login to open.
* Directors and sole traders are natural persons. Use their data only for the question at hand and respect
  `directMarketing.optOut`.

## Good first questions

* "Is BE0123.456.749 a healthy company? What credit limit does Companyweb advise?"
* "Who are the directors of this supplier, and since when?"
* "Show equity and gross margin of this customer over the last three years."
* "Is this customer registered on Peppol, and can it receive invoices?"
* "Which companies on our alert list changed, and what changed?"
* "Which sections does our Companyweb package include?" (`companyweb_list_available_sections`, a good connection test)
