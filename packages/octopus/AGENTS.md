# Octopus for agents

What an AI agent should know before using the `octopus_*` tools. By default you can look and not change anything.
Two write tools exist only when the operator set `OCTOPUS_ALLOW_WRITE=1`; their description starts with "Writes:".

## The data model in plain words

* **Dossier**: one company's set of books (one legal entity, one VAT number). An accounting firm's login usually
  opens many dossiers, a company's login one or a few. Every tool except `octopus_list_dossiers` works inside one
  dossier: the server's default, or the `dossierId` you pass.
* **Bookyear**: one fiscal year, with an ID you must look up (`octopus_list_bookyears`); do not assume the ID equals
  the calendar year. A bookyear is cut into numbered **periods** (months, quarters or one year). Reports take a
  bookyear and period range, not calendar dates, so translate dates to periods with the bookyear list first.
* **Journals**: where documents are booked. The key is a letter plus a number: **A** purchases (aankoop), **V** sales
  (verkoop), **F** financial (one per bank account or cash book), **D** miscellaneous (diverse verrichtingen).
  Journals belong to a bookyear. A document is identified by bookyear, journal key and document number.
* **Accounts**: the general ledger accounts of a bookyear, with names in up to four languages and default VAT codes.
* **Relations**: customers and suppliers in one list. A relation can be a client, a supplier or both. It has Octopus's
  own relation ID and, optionally, an external ID from another system.
* **Bookings**: a purchase or sales booking has a header (relation, dates, total, reference) and lines (account, base
  amount, VAT code, VAT amount). A financial or miscellaneous booking only has lines, each of type account (A),
  client (C) or supplier (S). Octopus also has invoices with article lines (the invoice module); this server reads
  and writes bookings, not invoices.
* **Open items**: customer or supplier documents that are not fully matched with a payment. The open reports
  (`octopus_list_open_receivables`, `octopus_list_open_payables`) give relation IDs; `octopus_list_unbalanced_invoices`
  and `octopus_list_reminders` give relation names.

## Belgian specifics

* **Chart of accounts: PCMN / MAR.** Account numbers are usually six digits; the first digit is the class: 1 equity,
  2 fixed assets, 3 stock, 4 receivables and payables, 5 cash, 6 costs, 7 revenue. Useful prefixes: `400` customers,
  `440` suppliers, `411` VAT recoverable, `451` VAT payable, `55` bank, `57` cash, `60` purchases, `61` services and
  other goods, `62` wages, `70` turnover. `octopus_list_accounts` takes a `prefix`.
* **VAT numbers** are stored as `BE0xxx.xxx.xxx` (Octopus's own format note). Search with that format first. The
  enterprise number (KBO/BCE) is the same ten digits. Keep them as text.
* **VAT codes** are Octopus codes such as `21`, `06`, `D21`, not percentages. `06` is a string; never turn it into a
  number. Look them up with `octopus_list_vat_codes` before reading or writing a booking.
* **VAT liability of a relation** (`vatType`): 1 Belgian VAT payer, 4 intra-community, 6 outside the EU, 7 to 9
  private persons, 10 not liable.
* **Structured payment references** look like `+++090/9337/55493+++` and sit in the `reference` field.
* **Peppol**: a relation carries a Peppol participant ID (`peppolParticipantId`, for Belgian companies `0208:` plus
  the enterprise number) and an invoice delivery method (3 = Peppol). This server does not send invoices.
* **Fiscal year**: most companies use the calendar year, but not all, and a first year can be longer. Check
  `octopus_list_bookyears` and ask the user what "this year" means when it matters.
* Languages: dossiers are Dutch or French in most cases. Names come back in the languages that are filled in; the
  tools pick the first non-empty of NL, FR, EN, DE as `name` and keep all of them in `names`.

## Rate limits and caching

Octopus sets a maximum number of calls per day per operation. They are low:

| Calls per day | Operations |
| --- | --- |
| 2 | chart of accounts, VAT codes, cost centres, the full relation list |
| 10 | one purchase or sales booking; one financial or miscellaneous booking (10 each) |
| 24 | bookyears, journals, journal balance, all open and history reports |
| 48 | modified bookings, account amounts, unbalanced invoices |
| 150 | dossier list, dossier token |
| 400 | relation search, reminders, write operations |

* The server caches read answers for 10 minutes and the four 2-per-day lists for 12 hours. Filters such as `prefix`,
  `contains`, `kind`, `overdueOnly` and `limit` are applied locally, so changing them costs nothing.
* The report tools first read the bookyear list (cached) to work out the period range. One report call with a wide
  range is better than several narrow ones.
* Never loop `octopus_get_booking` over a list of documents: ten calls and the day is over. Use
  `octopus_list_modified_bookings` (lines of a whole journal type) or a history report instead.
* Never call `octopus_list_relations` to find one relation; use `octopus_search_relations`.
* Octopus can mail the integration's contact when a limit is exceeded, expects the integration to be adjusted, and
  reserves the right to switch off a software house ID that misuses the webservice.

## Gotchas

* A 404 from Octopus on a list means "nothing found". The tools return an empty list with Octopus's message in `note`.
  The exception is `octopus_list_unbalanced_invoices`: Octopus documents no 404 there, so it comes back as an error.
* Open item rows have no relation name. Collect the relation IDs you need and resolve them with
  `octopus_search_relations` (`relationId`), or use `octopus_list_unbalanced_invoices`, which has names.
* The open reports cover the bookyear range you give. The default is the bookyear that contains today. For older
  unpaid documents pass `fromBookyearId`; it is not confirmed that Octopus carries them into a later range.
* Amount signs are not documented by Octopus. Reports give separate debit and credit amounts; rely on those.
  For `octopus_list_account_balances` it is not documented whether a value is the movement of the period or a running
  balance: check one account against `octopus_list_account_history` before you add periods up.
* `octopus_search_relations` matches relations that meet at least one of the values you give (OR, not AND) and
  includes inactive relations.
* `octopus_list_modified_bookings` wants one bookyear and one journal type per call. Use `bookyearId: -1` with
  `journalType: "all"` only for a short recent window.
* Tokens last 10 minutes and are renewed by the server. A 401 that persists means a wrong user, password or software
  house ID, or a login without the webservice module. A 403 on the dossier means the user may not open it.
* Error messages come in the dossier's language unless `OCTOPUS_LOCALE_ID` says otherwise.

## When writes are on

* `octopus_upsert_relation`: prefer `relationId` for updates. Octopus warns that updating by external ID can damage
  the books when the ID points at the wrong relation. Without any ID, or with an ID Octopus does not find, a new
  relation is created.
* `octopus_create_booking`: purchase (A) and sales (V) journals only. Look up the bookyear, the period that contains
  the document date, the journal and its `lastBookedDocumentNr`, the accounts and the VAT codes first. For a credit
  note the total is negative and the line amounts stay positive. Octopus refuses the booking when the journal is
  closed or open on another user's screen (403). Show the user the full booking and get a yes before you call it.
* Do not ask the user to turn writes on to answer a read question.

## Good first questions

1. "Which companies can you see?" → `octopus_list_dossiers`
2. "Which bookyear are we in, and is last year closed?" → `octopus_list_bookyears`
3. "Who owes us money, and what is more than 90 days late?" → `octopus_list_open_receivables`
4. "What do we still have to pay, and to whom?" → `octopus_list_unbalanced_invoices` with `journalPrefix: "A"`
5. "What did customer X buy and pay this year?" → `octopus_search_relations`, then `octopus_list_customer_history`
6. "What is on account 613 this quarter?" → `octopus_list_account_history`
7. "What was booked in sales since Monday?" → `octopus_list_modified_bookings`
8. "Does the bank journal match the statement?" → `octopus_list_journals`, then `octopus_get_journal_balance`
9. "Who should get a payment reminder?" → `octopus_list_reminders`
