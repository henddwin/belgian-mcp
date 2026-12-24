# Exact Online: what an agent should know

Exact Online is cloud accounting and ERP software from Exact (Netherlands). In Belgium it runs on its own environment,
`start.exactonline.be`, and is used by SMEs and by accountancy firms that keep the books of many clients in it.
REST reference: <https://start.exactonline.be/docs/HlpRestAPIResources.aspx>.

## The data model in plain words

- **Division**: one company ("administratie", "dossier") inside an Exact Online account. Almost every API path is
  `/api/v1/{division}/...`. A business owner usually has one division; an accountant sees their own and those of their
  clients. Every tool takes an optional `division` number. Without it the server uses `EXACT_ONLINE_DIVISION`, else
  the division Exact reports as current for the logged-in user. **Always confirm which company the user means when
  `exact_online_list_divisions` returns more than one.**
- **Account** (relation): a customer, supplier or both, in one table. `customer_status` is C (customer), P (prospect),
  S (suspect) or A (none); `is_supplier` marks suppliers. Has a code, VAT number, chamber of commerce number, address,
  language, payment conditions and a Peppol identifier. Do not confuse with a G/L account.
- **G/L account**: a line of the chart of accounts, with a code, balance type (B balance sheet, W profit and loss) and
  a type (bank, accounts receivable, VAT, revenue, costs, ...).
- **Journal**: a book in which entries are made: sales, purchase, bank, cash, general. Each has a code.
- **Sales entry / purchase entry**: the booking of one sales or purchase invoice (or credit note) in the ledger:
  header with relation, date, total including VAT, plus lines per G/L account with VAT code. Every Exact package has these.
- **Sales invoice**: an invoice made in Exact's invoicing module, with item lines. Status 10 draft, 20 open,
  50 processed. Processing an invoice creates the sales entry. A company whose bookkeeper only enters totals has sales
  entries but no sales invoices.
- **Transaction line**: one ledger line from any journal. The lines of one booking share an entry number.
- **Receivable / payable item**: an open payment term of a customer or supplier invoice: amount still open and due date.
- **Reporting balance**: totals per G/L account, reporting year and period, cost center and cost unit. The trial
  balance tool adds these up.
- **Bank entry / bank entry line**: a booked bank statement (opening and closing balance) and its movements.
- **Item**: a product or service with sales price, cost price, VAT code and, for stock items, quantity in stock.
- **VAT code**: defined per division. The same code can mean something else in another company.
- **Financial period**: the periods of the financial year with start and end date.

## Belgian specifics

- **Chart of accounts**: Belgian divisions follow the minimum chart PCMN/MAR, where the first digit is the class:
  1 equity and long-term debt, 2 fixed assets, 3 stock, 4 receivables and debts within one year, 5 cash, 6 costs,
  7 revenue. `exact_online_get_trial_balance` totals per class on that first digit. A division set up with another
  chart (for example a Dutch one) does not follow these classes; check a few account names first.
- **VAT number**: `BE` plus the 10-digit enterprise number. `exact_online_search_accounts` removes spaces and dots and
  upper-cases the input, then matches exactly. How the number was typed into Exact is up to the user, so when a VAT
  search finds nothing, try the name before concluding the relation does not exist.
- **Enterprise (KBO/BCE) number**: Exact has a "chamber of commerce" field (`chamber_of_commerce`). On Belgian
  relations it normally holds the enterprise number, but it is a free field.
- **VAT codes map to the grids of the Belgian VAT return**, and G/L accounts carry a `vat_gl_account_type` that Exact
  describes as deciding the VAT box for purchases. Read `exact_online_list_vat_codes` instead of assuming that a code
  means 21 %. VAT percentages on lines are fractions when Exact returns them that way (0.21 = 21 %).
- **Peppol**: Belgian B2B invoices must be structured e-invoices over Peppol since 1 January 2026. A relation has a
  `peppol_identifier`; an empty one on a Belgian business customer is worth flagging. This server does not send invoices.
- **Structured payment reference** ("gestructureerde mededeling", `+++123/4567/89012+++`): look for it in
  `payment_reference` on invoices and entries and in the description of bank lines.
- **Financial year**: often the calendar year, but not always. Use `exact_online_list_financial_periods` before
  translating "this quarter" into period numbers.
- **Languages**: relations have a language code (NL, FR, DE, EN). Descriptions of G/L accounts and items are returned
  in the language Exact picks for the user.

## Rate limits and paging

- Exact documents a page size of **60 rows** for the resources used here. The server follows the next-page link until
  the limit you ask for, so 600 rows cost 10 calls.
- Exact's [API limits](https://support.exactonline.com/community/s/article/All-All-DNO-Simulation-gen-apilimits)
  are **60 calls per minute and 5,000 per day** per app per division (30,000 per day with a Premium licence). Calls to
  `/api/v1/current/Me` do not count towards the daily limit. On HTTP 429 the client waits until the next clock minute
  and retries up to three times; when the daily limit is used up it stops and says so.
- Exact also blocks an app for an hour after **10 errors** (400, 401, 403, 404) per endpoint, user and division in one
  hour. Do not repeat a call that failed with one of these; change the question first.
- Exact does not allow parallel calls. Call tools one after the other.
- Exact Online and its API are unavailable every day between 4:00 and 4:30 CET.
- So prefer the cheap tools: `exact_online_get_outstanding_overview` (1 call), `exact_online_get_aging`,
  `exact_online_get_profit_loss_overview` (1 call). Use the list tools with a date range, a relation or a period.
- `exact_online_get_trial_balance` over a full year can cost dozens of calls on a large ledger. Limit it with
  `period_from` / `period_to` or `balance_type`.
- Every list answer has `truncated`. When it is true, totals cover only what was read: say so, or narrow the question.

## Gotchas

- **Wrong company is the most expensive mistake.** State the division name in your answer when more than one exists.
- **Default period**: sales invoices, sales and purchase entries, transaction lines and bank lines read the **last 90
  days** when you give no dates. The answer echoes `date_from`. Give explicit dates for anything else.
- **Sales invoices versus sales entries**: revenue questions belong to `exact_online_list_sales_entries` (complete in
  every package). `exact_online_list_sales_invoices` only has invoices made in the invoicing module, including drafts
  and open invoices that are not booked yet.
- **Amount signs** are returned as Exact gives them. Do not flip them. Credit notes and payables may be negative.
  On the trial balance use `debit` and `credit` when the sign of `balance` is unclear.
- **Open items** (`list_receivables`, `list_payables`) are payment terms, not invoices: one invoice paid in parts or
  with several due dates gives several rows. `days_overdue` counts from the due date to today (Europe/Brussels).
- **Age groups** in `exact_online_get_aging` are the four groups configured in Exact; read their descriptions. The
  buckets in the receivables and payables tools (1-30, 31-60, 61-90, over 90) are computed by this server.
- **Trial balance**: the tool sums what the ReportingBalance service returns for the year and periods. Exact's page
  does not say how opening balances of balance sheet accounts appear, so check the bank or equity accounts against a
  known figure before presenting a balance sheet. Profit and loss classes (6 and 7) are movements of the year.
- **Transaction lines**: Exact filters on financial year and period only together. Status 20 is open (not yet
  processed), 50 processed; both count in the reports.
- **Account codes** are stored padded to 18 characters with leading spaces. The search tool pads for you and returns
  trimmed codes.
- **Searching by part of a name** uses the OData `substringof` function (**unverified** for Exact). If Exact rejects
  it you get its error message; search by VAT number or code instead.
- **Mandatory filters**: relations (`crm/Accounts`), items, transaction lines and sales invoices only accept a
  request with a filter. The tools always add one (a date range, a status or what you search for) and refuse a search
  with no criterion at all.
- **Empty is not always empty**: when the user has no rights on something, Exact answers a read with an empty list
  instead of an error.
- **Scopes and rights**: the app registration and the user's role decide what is readable. A 403 on, say,
  receivables means that scope or right is missing, not that there are no receivables.
- **Access tokens live 10 minutes**, a new one can only be requested 570 seconds after the previous one, and every
  refresh returns a new refresh token while the old one stops working. Refresh tokens expire after 30 days without
  use. Two machines refreshing from a copied token file log each other out.
- **Write tools**: `exact_online_create_sales_invoice` creates an open invoice. It is not printed, sent or booked;
  someone processes it in Exact. `exact_online_create_account` does not check for duplicates: search by VAT number first.
- A failed POST is never retried automatically, so a timeout cannot create two invoices. Check with a list tool
  before trying again.

## Good first questions

- "Which company am I connected to?" (`exact_online_get_current_user`, `exact_online_list_divisions`)
- "How much is outstanding from customers and how much of it is overdue?" (`exact_online_get_outstanding_overview`)
- "Which customer invoices are more than 60 days overdue?" (`exact_online_list_receivables` with `min_days_overdue: 60`)
- "What do we have to pay suppliers in the coming weeks?" (`exact_online_list_payables`)
- "Give me everything on the customer with VAT BE0123456789, including what they still owe."
- "What was our revenue and result this year compared to last year?" (`exact_online_get_profit_loss_overview`)
- "Show costs per account in class 61 for periods 1 to 9." (`exact_online_get_trial_balance` with `code_prefix: "61"`)
- "What was booked on account 613000 in October?" (`exact_online_list_transaction_lines`)
- "What is the last booked balance of our bank journal, and which lines have no relation linked?"
- "Which purchase invoices from supplier X did we book this quarter?"
- With writes on: "Create customer Garage Peeters with VAT BE0123456789, then an invoice for 2 hours of item CONSULT."
