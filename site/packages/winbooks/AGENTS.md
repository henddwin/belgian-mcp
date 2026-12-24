# WinBooks on Web: what an agent must know

WinBooks on Web is Belgian accounting and invoicing software, used by SMEs and by accounting firms for their clients.
This server reads it through the REST API. Read [guides/belgium.md](../../guides/belgium.md) first for VAT numbers, the
PCMN chart of accounts and VAT returns.

## Data model in plain words

- **Folder** (dossier): one company's books. Every request names a folder code. One licence usually holds many
  folders; an accounting firm has one per client. The default comes from `WINBOOKS_FOLDER`, and every tool takes a
  `folder` argument. There is no documented way to list folders, so ask the user for the code.
- **Third**: a third party (a company or person) with name, VAT number, addresses, contacts and bank accounts.
- **Customer** and **Supplier**: the accounting role of a third party. They are found by **code** (for example
  `BEBOP`), and the code normally equals the code of the third party. A customer has a default VAT code, a payment
  code (`PayCode`, for example `30` for 30 days), a central account (usually `400000`) and a default sales account.
- **GLAccount**: a general ledger account, found by code (for example `700000`).
- **Journal**: sales, purchase, bank or miscellaneous journal, found by code (for example `VERKP`). Journals belong to
  a book year, so the same code exists once per book year.
- **BookYear** and **BookPeriod**: the fiscal year and its months. Period number 0 is the opening period.
- **GLTransHeader**: one accounting document (an invoice, a bank statement, a miscellaneous entry) with journal,
  document number, book date and due date. Its lines are **GLTrans** records (`GLTransactions`).
- **GLTrans**: one line: account, optional customer or supplier, VAT code, amount, comments, and a `GLMatch` when the
  line was matched (an invoice against its payment).
- **DocumentHeader**: a document of the invoicing (logistics) module: order, delivery note, invoice or credit note,
  inside a logistics journal (`JournalLog`). Lines are `Details`, each with a `Row` that names the item. A document
  has no code, only an id. Folders that only do accounting have no documents.
- Every object has an `Id` (GUID). Foreign keys end in `_Id` (`Journal_Id`), and most have a readable twin that ends
  in `Code` (`JournalCode`, `CustomerCode`, `VatCode`).

## Reading amounts

- Amounts on lines are **signed: debit is positive, credit is negative**. A sales invoice of 1,210 shows +1,210 on the
  customer line, -1,000 on the sales account and -210 on the VAT account.
- For open items this means: a positive customer amount is money the company still has to receive, a negative
  supplier amount is money it still has to pay. Credit notes have the opposite sign.
- `VatBaseAmount`, `TurnOverAmount` and `VatTaxAmount` sit on the customer or supplier line and carry the same sign
  logic.
- Amounts are in the folder currency (usually EUR). `CurrencyAmount` and `CurrencyRate` are filled for foreign
  currency lines.
- Dates come back as `YYYY-MM-DD`. The API sends Microsoft JSON dates; the server converts them.

## Belgian specifics

- Account codes follow the PCMN/MAR: `400000` customers, `440000` suppliers, `451000` VAT payable, `6...` costs,
  `7...` revenue. `winbooks_list_gl_accounts` with `code_prefix` is the quick way to a class.
- VAT numbers are stored on the third party, in `VatNumber`, with the country in a separate field
  (`VatCountryCode`). The documentation's samples show the number without the `BE` prefix.
- `VatApplicable` on a customer: 1 subject to VAT, 2 exempt, 3 not subject.
- VAT codes are folder settings (for example `21`). Use `winbooks_list_vat_codes` instead of assuming a rate.
- Bank lines can carry CODA details (`IsCoda`), and a bank line has a `ValueDate` that can differ from the book date.
- Journal codes and book period names are in the language the folder was set up in (`VERKP`, `Mar 2018`,
  `Exercice 2018`). Do not guess them: list the journals.

## Rate limits and size

- No rate limit is documented. Be modest: accounting firms share the platform.
- The API handles 100 objects per call and continues with a `ContinuePath` header. The server follows it for you, but
  large reads are slow. Always filter (dates, journal, code) and keep `limit` low.
- `max_level` controls how deep nested objects are returned. Level 1 is the object itself. Higher levels grow fast.
- Lists return `truncated: true` when more rows exist than the limit. Totals then cover only the rows returned; say so.

## Gotchas

- The public API documentation dates from 2018. The README lists what could not be confirmed on a WinBooks page, such
  as the `Like` wildcard and the exact meaning of "open". If a tool fails on one of those points, report the error
  text; do not invent data.
- `winbooks_list_open_items` treats a line as open when it sits on the party's central account (for example
  `400000`) and has no match. Both filters are unverified against a live folder (see the README). Compare the total
  with the customer or supplier balance in WinBooks before you present it as the receivables figure.
- Every line of a sales or purchase entry can carry the `CustomerCode` or `SupplierCode`, not only the line on
  400000/440000. In `winbooks_query_records`, filter on the account as well, or totals per party come out as zero.
- An unset foreign key comes back as `00000000-0000-0000-0000-000000000000`, not as null.
- Temporary entries (`is_temporary`) are simulations and are not final bookings.
- Plural names in URLs are the singular plus "s", even when that looks odd (`GLTranss`, `Addresss`, `Currencys`).
  `winbooks_query_records` builds them for you: pass the singular name.
- In `winbooks_query_records`, the namespace matters: `Customer`, `Supplier`, `Third`, `Address`, `Currency` and `Country`
  have none; `GLAccount`, `Journal`, `BookPeriod`, `BookYear`, `GLTransHeader`, `GLTrans`, `VatAccount` and `PayCode`
  are `Accounting`; `DocumentHeader`, `DocumentDetail`, `DocumentRow`, `JournalLog` and `Item` are `Logistics`.
- A join in `winbooks_query_records` names the foreign key on the owning entity (`Journal_Id`). When the key sits on another
  joined entity, give that alias as `owner_alias`. Date values in conditions are `YYYY-MM-DDTHH:MM:SS`.
- In WinBooks, a POST with an existing code updates that object. `winbooks_create_customer` checks first and refuses,
  but do not use other means to post to an existing code.
- The exchange token reaches every folder the grant covers. Never read a folder the user did not name.

## Write tools

Off by default. With `WINBOOKS_ALLOW_WRITE=1` there is one: `winbooks_create_customer`. Confirm the code, name and VAT
number with the user before calling it. Do not ask the user to turn writing on to answer a read question.

## Good first questions

- "Does the connection to folder X work?" → `winbooks_check_connection`
- "Which customers still owe us money, and how much is overdue?" → `winbooks_list_open_items` (kind `customer`)
- "What do we still have to pay to suppliers?" → `winbooks_list_open_items` (kind `supplier`)
- "Show the statement of customer BEBOP for this year." → `winbooks_list_party_transactions`
- "What was booked on account 604000 since January?" → `winbooks_list_account_transactions`
- "List the sales invoices booked in March." → `winbooks_list_journals`, then `winbooks_list_entries`
- "Show me the lines of that entry." → `winbooks_get_entry`
- "Which months are closed, and is VAT done for them?" → `winbooks_list_book_periods`
- "What is the VAT number and address of supplier EDDYMERCKX?" → `winbooks_get_supplier`
