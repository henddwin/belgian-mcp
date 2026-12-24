# Ticketmatic for agents

What an AI agent must know before using the `ticketmatic_*` tools. Sources: the
[Ticketmatic API documentation](https://apps.ticketmatic.com/docs/api/), read on 24 December 2026, and the official Go
client [ticketmatic/tm-go](https://github.com/ticketmatic/tm-go) where noted. Lines marked **unverified** were not
confirmed on a primary source.

## The data model in plain words

* **Account**: one Ticketmatic customer (a venue, festival or organisation), identified in every URL by its short name
  ([Get account information](https://apps.ticketmatic.com/docs/api/tools/account/)).
* **Event**: one performance or session with a start and end time (`startts`, `endts`), a location, an optional
  production it belongs to (`productionid`) and a status: 19001 draft, 19002 active, 19003 closed
  ([Event type](https://apps.ticketmatic.com/docs/api/types/Event/)). By default the list returns active and closed
  events ([EventFilter](https://apps.ticketmatic.com/docs/api/types/EventFilter/)).
* **Contingent / ticket type**: a block of tickets within an event (`contingents`, `tickettypeid`). **Availability**
  per ticket type counts `total`, `free`, `sold_paid`, `sold_unpaid`, `reserved`, `complimentary`, `locked_hard` and
  `locked_soft` ([Get a single event](https://apps.ticketmatic.com/docs/api/events/get/)). The short view in
  `ticketmatic_list_events` adds these up over all ticket types.
* **Prices** are set per contingent, per price type and per sales channel, with a service charge on top
  (`prices.contingents[].pricetypes[].saleschannels[]`).
* **Order**: what one customer bought, with `tickets`, `products`, `ordercosts` and `payments`. `totalamount` includes
  all costs and fees; `amountpaid` is what was paid. Status 21001 unconfirmed, 21002 confirmed, 21003 archived;
  payment status 0 incomplete, 1 fully paid, 2 overpaid; delivery status 2601 not delivered, 2602 delivered, 2603
  changed after delivery ([Get a single order](https://apps.ticketmatic.com/docs/api/orders/get/)). The order id
  field is `orderid`; the customer is `customerid`, a contact id.
* **Ticket**: one seat or entry within an order and an event, with `price`, `servicecharge`, a barcode, an optional
  ticket holder (`ticketholderid`, a contact) and `accesscontrolstatus` 0 not scanned, 1 entered, 2 exited
  ([Get all tickets for an event](https://apps.ticketmatic.com/docs/api/events/gettickets/)).
* **Contact**: a ticket buyer or relation, with names, e-mail, `company`, `vatnumber`, `addresses`, `phonenumbers`,
  `languagecode`, opt-ins and relationships ([Get a single contact](https://apps.ticketmatic.com/docs/api/contacts/get/)).
* **Sales channel**: where an order was placed (box office, website, ...); orders and prices refer to it by
  `saleschannelid`.

## Belgian specifics

* Contacts carry a `vatnumber` (the documentation's sample is `BE123456789`) and a `company`. Read
  [guides/belgium.md](../../guides/belgium.md) before treating it as an enterprise number: check and normalise it
  (BE0xxx.xxx.xxx) before joining with KBO data.
* Bank transfer orders have `deferredpaymentproperties` with the account, BIC and a Belgian structured reference
  (OGM, `+++xxx/xxxx/xxxxx+++`) in the documentation's sample. Use the OGM to match a bank payment to an order.
* Accounts can be multilingual (the documentation names en, nl, fr, ...). Translatable fields come back in the account's default language
  unless `TICKETMATIC_LANGUAGE` asks for another; untranslated fields fall back to the default language
  ([translations](https://apps.ticketmatic.com/docs/api/coreconcepts/translations/)).
* Amounts are decimals in the account currency (EUR for Belgian accounts), not cents.

## Rate limits

Ticketmatic answers 429 when "a rate limit configured for this account or for this API key" is exceeded, with a
`Retry-After` header in seconds ([errors](https://apps.ticketmatic.com/docs/api/coreconcepts/errors/)). No numbers are
published. The server returns the error with the wait time; do not loop. Prefer one `ticketmatic_run_query` over
many single lookups for totals.

## Gotchas

* Timestamps are `"YYYY-MM-DD hh:mm:ss"`. The documentation does not say which time zone event times use
  (**unverified**); the API's own clock call is in UTC.
* `limit` and `offset` page every list. When the response has `nbrofresults`, the tool gives `total` and
  `next_offset`; when it does not, keep paging until a page comes back shorter than `limit` (**unverified** which
  lists include it).
* `filter` on the list tools takes SQL that returns ids (for example `select id from tm.order where totalamount > 100`).
  Table and column names come from Ticketmatic's public data model, whose reference page did not open on 24 December
  2026 (**unverified**); start from the documented examples and read errors carefully.
* `ticketmatic_run_query` is for short queries. Ticketmatic stops queries that run too long or use too much memory
  ([queries](https://apps.ticketmatic.com/docs/api/tools/queries/)). Default 100 rows.
* `ticketmatic_list_event_tickets` reads the whole event; for a large hall cap it with `max_tickets` and say when the
  result is truncated.
* The `createdsince` order filter is documented as "orders older than the given timestamp" (**unverified** which way
  it works).
* A contact can be looked up by e-mail only through id 0 plus the e-mail address; `ticketmatic_get_contact` does that.

## Before you write

Write tools exist only with `TICKETMATIC_ALLOW_WRITE=1`. Before calling one, tell the user exactly what will happen
and get a yes.

* `ticketmatic_add_contact_remark` adds an internal remark to a contact. Box office staff will see it; a pinned remark
  is flagged as relevant for sales.
* `ticketmatic_send_order_tickets_email` e-mails the order's tickets to the customer with the chosen order mail
  template. The customer gets a real e-mail and it cannot be unsent.

Nothing in this server creates, cancels, refunds or pays.

## Good first questions

* "Is the Ticketmatic connection working?"
* "How many seats are still free for this weekend's events?"
* "Which confirmed orders from last month are not fully paid?"
* "How many people have scanned in for tonight's show?"
* "What has this buyer (by e-mail) ordered, and was it delivered?"
* "How many tickets did we process per month this year?"
