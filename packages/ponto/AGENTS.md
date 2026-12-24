# Ponto: what an agent should know

Ponto is the open-banking service of Isabel Group (Belgium). An organisation links its business bank accounts to
Ponto once, and Ponto keeps a synchronized copy of balances and transactions that software can read. This server talks
to the Ponto API of a **custom integration**: one organisation, its own accounts
([API reference](https://documentation.myponto.com/api),
[custom integrations](https://documentation.myponto.com/developers/custom-integrations)).

## The data model in plain words

- **Account**: one bank account. `reference` is normally the IBAN (`reference_type` says so). It has a
  `current_balance` (booked) and an `available_balance` (what can be spent now, pending items included), each with a
  reference date. An integration only sees the accounts its owner selected for it.
- **Financial institution**: the bank of an account, with capability flags (payments, bulk payments, future-dated
  payments, accepted payment product types) and maintenance information. The documented object has no flag for
  pending transactions.
- **Transaction**: one booked line on an account. `amount` is positive for money received and negative for money paid.
  `counterpart_name` and `counterpart_reference` (their IBAN) say who, `remittance_information` is the communication,
  `description` and `additional_information` are whatever the bank adds. Booked transactions do not change.
- **Pending transaction**: a line the bank has not finished processing. It already counts in the available balance. It
  is informative only: its id changes when it becomes a booked transaction and the two cannot be linked. Never book or
  reconcile on it. Not every bank provides them.
- **Synchronization**: one refresh of an account from the bank, for balances (`accountDetails`) or for transactions
  (`accountTransactions`; syncs Ponto runs itself can show `accountTransactionsWithUnsettled`). Status goes `pending`, `running`, then `success` or `error` with the bank's errors.
- **Payment** and **bulk payment**: a SEPA credit transfer, or a batch of up to 1000, prepared from an account.
  Status starts at `unsigned`. A person must sign it with the bank in Ponto. After that the status is the bank's:
  `accepted-settlement-completed`, `accepted-settlement-in-process`, `pending`, `waiting-for-signature` (more signers
  needed), `rejected`, `cancelled`, `partial-acceptance` (bulk only), and a few other `accepted-*` values.
- **Payment request**: the reverse direction. A link (`signingUri`) that someone else opens to pay an amount into one of
  the organisation's accounts. `signedAt` is filled when it was paid.

## Belgian specifics

- **Structured communication** ("gestructureerde mededeling", OGM/VCS): Belgian invoices carry a 12-digit payment
  reference written `+++090/9337/55493+++`. The last two digits are the first ten modulo 97 (97 when the remainder is 0).
  Banks deliver it in `remittance_information`, with `remittance_information_type` `structured`, usually as 12 bare
  digits. The server shows it again as `structured_communication` in the `+++` form, and
  `ponto_search_transactions` matches it with or without `+++` and slashes, also when a payer typed it into free text.
  Match an incoming payment on this reference first, then on amount, then on counterpart.
- **IBAN**: Belgian IBANs are `BE` plus 14 digits. Filters ignore spaces. A customer can pay from a different account
  than the one on file, so an IBAN mismatch is not proof that a payment is missing.
- **Dates**: banks send booking and value dates as timestamps at midnight, in UTC or in Belgian time depending on the
  bank. The server converts them to Belgian calendar dates (`date`, `value_date`), and the `from` and `to` filters use
  those.
- **Amounts** are plain numbers in the account currency, almost always EUR. Payments and payment requests through this
  server are always in EUR.
- **Who can use Ponto**: it is a service for organisations; payment initiation is only switched on after Isabel has
  verified the organisation and its legal representatives
  ([custom integrations](https://documentation.myponto.com/developers/custom-integrations)).
- Bank data has no VAT numbers or enterprise numbers. To know who a counterpart is, look the name or IBAN up in the
  bookkeeping or CRM system, or the company in KBO (see [guides/kbo.md](../../guides/kbo.md)).

## Freshness, limits and paging

- **Data is a copy.** Every answer reflects the last successful synchronization. `synchronized_at` on the account says
  when that was. Ponto synchronizes all accounts four times a day in the background. Say the time when you report a
  balance.
- **Manual synchronization** (`ponto_start_synchronization`, write tool) is only allowed while the user is present, and
  Ponto requires that user's real IP address. Never invent an address and never start one from a scheduled job. Ponto
  refuses a new synchronization when one of the same kind was created recently for that account by any integration (the
  API reference says 30 minutes for most banks, the custom integrations guide says 5 minutes; 10 seconds in the sandbox).
- **Bank authorization expires.** Under PSD2 the user must renew access at the bank from time to time.
  `authorization_expires_at` and `days_until_authorization_expires` show when. After it expires the account keeps its
  old data and stops updating. `ponto_list_account_issues` finds these accounts; the user renews in the Ponto dashboard.
- **Access tokens** last 30 minutes. The server requests a new one by itself.
- **Paging**: lists are cursor based with at most 100 rows per page. The transaction list has **no date or text
  filter**: the server reads pages and filters itself. `scanned` says how many rows it read and `truncated: true` means
  it stopped before the end. Raise `max_scan` (up to 5000 per account) for older periods. The order of the list is not
  documented (**unverified**); the server sorts its answers newest first.
- **Rate limits** are not documented by Ponto (**unverified**). The server retries on HTTP 429. Avoid loops that read
  the full history of every account repeatedly; use `ponto_list_synchronization_updates` to read only what one
  synchronization changed.

## Gotchas

- **Transfers between own accounts** appear twice: as money out on one account and money in on the other.
  `ponto_summarize_cash_flow` reports them under `own_account_transfers` so you can leave them out of revenue or cost.
- **Card and payment-provider payouts** (Bancontact, Mollie, Worldline and similar) arrive as one lump sum per day with
  the provider as counterpart, not per customer. Reconcile those against the provider's own report.
- **Direct debits** carry `mandate_id` and `creditor_id`; refunds and reversals come as separate lines with the opposite
  sign.
- `counterpart_name` can be empty, and its spelling varies per bank. Search on several words or on the IBAN.
- `digest` (in `ponto_get_transaction`) is not guaranteed unique: two identical transactions on the same day and
  account have the same digest. Use the transaction `id` as the key.
- A **payment created here has moved no money**. Tell the user it waits for their signature in Ponto, and check
  `ponto_get_payment` for the result. A payment created with a `redirect_uri` is not visible in the dashboard until it
  is signed; it must be signed through the `redirect_link`.
- Write calls are sent once. After an error on `ponto_create_payment`, do not call it again before checking whether the
  payment exists, or the supplier may be paid twice once both are signed.
- Names and communications in payments accept only unaccented letters, digits, spaces and `/ - ? : ( ) . , ' +`. Write
  "Cafe Noel", not "Café Noël".
- The integration sees only the accounts its owner ticked. A missing account is usually not an error: it has to be
  added to the integration in the Ponto dashboard.
- Sandbox and live share one API address; the credentials decide. Sandbox data is fake.

## Read-only and write mode

Without `PONTO_ALLOW_WRITE=1` only read tools exist. Do not ask the user to turn writes on for a question that only
reads. With writes on, confirm every payment (payee, IBAN, amount, communication, date), every payment request, every
deletion and every manual synchronization with the user before calling the tool.

## Good first questions

- "What is our balance on each account, and how old is that information?"
- "Has the invoice with reference +++090/9337/55493+++ been paid?"
- "Which payments above 5,000 euro went out last month?"
- "How much came in and went out per week since 1 October?"
- "Who were our ten largest payers this quarter?"
- "Which bank accounts need to be re-authorized soon?"
- "What is still pending on the main account?"
