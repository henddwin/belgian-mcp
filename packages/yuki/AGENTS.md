# Yuki for agents

What an AI agent should know before using the `yuki_*` tools. Everything here is read-only: you can look, never book.

## The data model in plain words

* **Domain**: the top container in Yuki, usually one accountant's client or one group of companies. Contacts
  (customers and suppliers) live at domain level and are shared by its administrations.
* **Administration**: one company's set of books (one legal entity, one VAT number). This server is bound to one
  administration through `YUKI_ADMINISTRATION_ID`. `yuki_get_administration` shows which one, and which others the
  key could see.
* **General ledger (GL) accounts**: the chart of accounts. Every booking hits one or more GL accounts by code.
  `yuki_list_gl_accounts` lists them; `yuki_get_gl_balances` gives a balance per account on a date;
  `yuki_list_gl_transactions` lists the bookings on one account.
* **Open items (outstanding items)**: invoices that are not yet fully paid. Debtor items = receivables (customers
  owe the company), creditor items = payables (the company owes suppliers). Yuki matches bank payments to these
  items; once matched, the item disappears from the open list. `yuki_check_invoice_status` checks one reference.
* **Archive (documents)**: every scanned or uploaded invoice, receipt and bank statement, in folders (purchase,
  sales, bank, ...). Yuki's back office processes many of them. A booking can point to its document; open items
  carry a `documentId` you can pass to `yuki_get_document` for a temporary download link.
* **Back office questions**: when Yuki's processing team or the accountant cannot book something (missing receipt,
  unclear payment), they leave a question. `yuki_list_open_questions` lists them: a good "what blocks my books" view.

## Belgian specifics

* **Chart of accounts: PCMN / MAR** (*Plan Comptable Minimum Normalisé* / *Minimumindeling van het
  Algemeen Rekeningenstelsel*). Codes are usually six digits; the first digit is the class:
  * 1 equity and long-term provisions, 2 fixed assets, 3 stock, 4 short-term receivables and payables,
    5 cash and investments, 6 costs, 7 revenue.
  * **40** trade receivables (customers, `400000`), **44** trade payables (suppliers, `440000`),
    **45** tax and social liabilities (`451` VAT payable), **41** other receivables (`411` VAT recoverable),
    **55** bank accounts (`550000` and up), **57** cash, **60** purchases of goods, **61** services and other goods,
    **62** wages, **70** turnover.
  * Prefix filters work well: `codePrefix: "55"` for bank, `"6"` for all costs, `"70"` for turnover.
* **Signs**: debit is positive, credit is negative. So revenue (class 7) and equity show as negative amounts,
  costs and receivables as positive. On a bank account, positive means money came in.
* **VAT numbers** look like `BE0123.456.749` or `BE0123456749`; the enterprise number (KBO/BCE) is the same
  ten digits without `BE` (shown as `companyNumber` on contacts and the administration). Keep them as text.
* **Fiscal year (boekjaar)**: most Belgian companies use the calendar year, but any 12-month year is allowed
  (a first year can be longer). Check `startDate` from `yuki_get_administration` and ask the user when a question
  depends on it ("this year" may mean the fiscal year). `fiscal: true` on `yuki_get_gl_balances` returns Yuki's
  fiscal balances (after fiscal corrections) instead of the commercial ones.
* **VAT returns** are monthly or quarterly. For a VAT period, look at accounts `411` and `451` over that period.
* **Peppol**: e-invoicing between Belgian companies is mandatory since 2026. Peppol invoices still end up as
  documents and open items in Yuki; this server does not send or receive Peppol messages.
* Amounts are in EUR unless a document says otherwise.

## Limits and caching

* Yuki allows **about 1000 webservice calls per day** per domain by default. Each tool call costs one to a few
  Yuki calls (plus one `Authenticate` per server process). `yuki_list_bank_transactions` without
  `bankAccountCode` costs one call per bank account (max 5) plus one for the chart.
* Identical calls are cached for `YUKI_CACHE_SECONDS` (default 300). Filters such as `contains`, `overdueOnly`,
  `codePrefix` and `direction` are applied locally, so changing them reuses the cached answer for free.
* Prefer one broad call and filter, over many narrow ones. Do not loop over every customer.
* `yuki_list_gl_transactions` with `detailed: true` pages by 1000 at most; use `page` for more.
* `yuki_search_contacts` returns at most 100 per page.

## Gotchas

* "No open item found" for an invoice means paid, not booked yet, or a different reference. It does not prove
  payment; confirm in `yuki_list_bank_transactions` with `contains`.
* Aging uses the due date, or the document date when there is no due date.
* Balances are on a date, not over a period. For "costs in Q3", use `yuki_list_gl_transactions` per account, or
  compare two balance dates for balance-sheet accounts.
* The back office may be behind: the newest documents are often not booked yet. Mention this when numbers for the
  last weeks look low.
* "Domain has no active database" means the wrong region (`YUKI_REGION`). "Invalid access key" means a wrong key or
  a key without the needed web services ticked.
* Download links from `yuki_get_document` expire; fetch them again rather than storing them.

## Good first questions

1. "Which company is this connected to?" → `yuki_get_administration`
2. "Who owes us money, and what is more than 60 days overdue?" → `yuki_list_open_receivables` with `overdueOnly`
3. "What do we have to pay this month?" → `yuki_list_open_payables`
4. "Is invoice 2026-0153 paid?" → `yuki_check_invoice_status`, then `yuki_list_bank_transactions`
5. "What came in and went out on the bank last month?" → `yuki_list_bank_transactions`
6. "What is our turnover so far this year compared to last year?" → `yuki_get_net_revenue` twice
7. "What is the accountant still waiting for from us?" → `yuki_list_open_questions`
8. "Show me the invoice from supplier X." → `yuki_search_documents`, then `yuki_get_document`
