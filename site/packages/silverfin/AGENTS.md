# Silverfin: what an agent should know

Silverfin is a cloud platform that accounting firms use to close the books of their clients: it pulls the ledger from
the client's bookkeeping package, and the firm does reconciliations, working papers, adjustments, annual accounts and
tax files on top. API reference: <https://developer.silverfin.com/reference>.

The user of this server is someone at an **accounting firm** (accountant, bookkeeper, partner, reviewer). Everything
is scoped to that one firm.

## The data model in plain words

- **Firm**: the accounting office. Every call carries the firm id; this server takes it from the login.
- **Company**: one client file of the firm (a company, a sole trader or a person). It has a name, VAT number, legal
  form (`organisation_form`), the firm's own `file_code`, a currency, a `year_end`, `periods_per_year` (1, 4 or 12),
  groups, and a link to the bookkeeping package it syncs from. `company_type` is `regular`, `analytical`,
  `consolidation`, `sole_trader` or `personal`.
- **Period**: one closing date of a company (month end, quarter end or year end), inside a fiscal year. Silverfin
  also calls it a ledger. A period can be `public` (visible to external users such as the client) and `locked`.
  Almost everything else hangs under a period.
- **Account**: one ledger account with a `number` and `name` as Silverfin shows them, the `original_number` and
  `original_name` from the bookkeeping package, and an `account_type`: `asset`, `liability`, `income`, `expense` or
  `equity`.
- **Balance**: the value of an account at a period end, plus `adjustments_internal_value` and
  `adjustments_external_value`. Values are decimal strings such as `"-2500.0"`.
- **Adjustment**: a correction entry the firm books in Silverfin on top of the synced ledger. It has lines
  (`transactions`) with an account, a value and a description. It does not go back to the client's bookkeeping package.
- **Workflow**: a closing file of the company in a period (for example annual accounts or corporate tax), created from
  a **firm workflow** template. Each has one current **status**, with names in English, Dutch and French.
- **Reconciliation**: one working paper (a template filled for this company and period), identified by a `handle`.
  It can be starred, and it has **results**: named values the template calculates.
- **Preparation and review**: every account and reconciliation in a period is `prepared` or `not_prepared`
  (one preparer), and `reviewed`, `previously_reviewed` (data changed after the last review) or `not_reviewed`.
- **Remark**: a note or question on a period, attached to an owner (an account, the company, a reconciliation, a
  report, a document). A remark can be a **to-do** with `done_at` and `done_by`. Remarks have followers and comments.
- **Report**: a reporting template for a period, with named **results**.
- **Permanent documents**: the folder tree of long-lived files of a company (articles of association, contracts).
  Folder `0` is the root.
- **People**: directors and shareholders of a company.
- **Client meeting**: a completed meeting with the client, with a title, a summary and counts.
- **User**: a person with a Silverfin login. `external: true` means someone outside the firm, usually the client.

Typical path: `silverfin_search_companies` gives a company id, `silverfin_list_periods` gives a period id, and then the
period tools answer the question.

## Belgian specifics

- **VAT and enterprise number**: the company's `vat` field holds the VAT number. A Belgian VAT number is `BE` plus the
  10-digit enterprise (KBO/BCE) number. The `vat_number` filter of `silverfin_search_companies` matches the **exact**
  stored text, so try the format the firm uses (`BE0123456749`, with or without dots and spaces) and fall back on a
  name search. See [guides/belgium.md](../../guides/belgium.md) for the checksum.
- **Chart of accounts (PCMN/MAR)**: Belgian companies use the standard chart, where the first digit of the account
  number is the class: 1 equity and long-term debt, 2 fixed assets, 3 stock, 4 receivables and payables up to one
  year, 5 cash and investments, 6 costs, 7 income. `silverfin_get_trial_balance` gives `total_per_class` on that first
  digit. For a non-Belgian client file the first digit means something else; check `country` on the company.
- **Fiscal year**: most Belgian companies close on 31 December, but not all. Use `fiscal_year_start` and
  `fiscal_year_end` from `silverfin_list_periods`, not the calendar year. "Year-end 2026" is the period whose
  `end_date` equals the fiscal year end.
- **Languages**: Silverfin holds names in Dutch, French and English. Set `SILVERFIN_LANGUAGE` (`nl`, `fr`, `en`) to get
  labels in one language. Workflow statuses always come in all three.
- **Workflow and reconciliation names are the firm's own.** Belgian firms typically run workflows for the annual
  accounts (filed with the National Bank) and corporate tax, but names and handles differ per firm. List them, do not
  guess them.

## Rate limits and pagination

- **One call in progress per company id.** A second call for the same company is rejected with HTTP 429
  ([API usage limits](https://developer.silverfin.com/reference/api-limits)). This server queues calls per company and
  retries a 429 after a short wait, so an agent can fire tools in parallel, but calls for one company still run one
  after the other. Calls for different companies run in parallel.
- Lists use `page` and `per_page`. This server asks the documented default page size (200, or 10 for users, people
  and client meetings) and reads further pages until `limit`. Every list answer has `truncated: true` when it stopped
  early; raise `limit` if you need the rest.
- A question across all clients ("which files are not reviewed yet") costs at least two or three calls per company.
  For a firm with hundreds of files, narrow down first (a group, a name, a file code) or tell the user it will take a
  while.

## Gotchas

- **Balances are as fresh as the last sync** from the bookkeeping package. Silverfin does not hold invoices or bank
  lines; for those, use the bookkeeping system itself.
- **Amounts are strings.** Do not sum them as floats; use the totals the tools return. The reference does not state
  the sign convention (**unverified**); read it from the data, for example whether income accounts are negative.
- `silverfin_get_trial_balance` leaves out accounts with value 0 unless `include_zero` is true, but the totals cover
  all accounts read.
- The preparation and review fields need **full access to the company** for the logged-in user. Without it Silverfin
  answers 403. `silverfin_list_reconciliations` can run with `include_review: false`; `silverfin_list_account_reviews`
  cannot.
- A workflow filter on accounts answers 422 when the workflow has no account list yet; a user creates that list by
  opening the workflow in Silverfin.
- Reconciliation and report **results differ per template**. The keys are whatever the firm's template defines.
- `silverfin_list_open_transactions` only has data when the bookkeeping package syncs open items, and needs the
  `financials:transactions:read` scope. Its row shape is not documented (**unverified**).
- Document `download_url` values expire. Fetch the file right away or ask for the folder again.
- A 403 with a scope message means the OAuth application lacks that scope. Scopes are set by Silverfin on the
  application, not by this server.
- Remarks use different owner type names when reading (`ReconciliationText`, `Report::Template`, `BudgetSet`) and
  when creating (`Reconciliation`, `Report`, `Budget`).
- **Writes**: a remark or comment is visible to everyone with access to the client file, which can include external
  users at the client, and followers can be notified. An adjustment changes the firm's closing figures. Confirm the
  exact text or lines with the user first. The server never repeats a write after a network or server error; check
  with a read tool before trying again.
- Refresh tokens are single use and expire after 60 days. If you see "refresh token rejected", the user has to run
  `npm run auth` again.
- A login error about the sign-in host usually means the firm needs another OAuth host: `SILVERFIN_AUTH_URL` is
  `https://connect.getsilverfin.com` by default, `https://live.getsilverfin.com` for firms not on Visma Connect, or the
  firm's SSO subdomain.

## Good first questions

- "Which firm are we connected to?" (`silverfin_get_current_user`)
- "Find the file of Bakkerij Voorbeeld. What is its year end and which bookkeeping package does it sync from?"
- "Show the trial balance of <company> at 31 December 2026, with totals per class."
- "What is on the 61 accounts of <company> this year compared with last year?" (two periods, `number_prefix: "61"`)
- "Which reconciliations of <company> for year-end 2026 are not reviewed yet, and who prepared them?"
- "Where does the annual accounts workflow of <company> stand?"
- "Which to-dos are still open on <company> this period, and who wrote them?"
- "Which adjustments did we book on <company> in Q4, and what do they add up to per account?"
- "Who are the directors and shareholders of <company> according to our file?"
- With writes on: "Add a to-do on the bank reconciliation of <company>: bank certificate for 31/12 is missing."
