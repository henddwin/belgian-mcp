# Test fixtures

Every file is a sample from the official Ticketmatic API documentation at https://apps.ticketmatic.com/docs/api/,
read on 24 December 2026, shortened where the sample was long, unless it is listed under "made by hand". The names,
e-mail addresses and numbers are Ticketmatic's own placeholders ("John Doe", "developers@ticketmatic.com",
"BE123456789"). Nothing comes from a real account.

From the documentation (raw HTTP response example on each page):

* `account.json`: Get account information (`GET /tools/account`), unchanged.
* `events.json`: Get a list of events (`GET /events`), one event kept with its main fields; prices, seating plan and
  translation fields removed. `nbrofresults` added (the field comes from the official Go client's list type).
* `event.json`: Get a single event (`GET /events/{id}`), the same fields plus `prices` and `saleschannels`.
* `orders.json` and `order.json`: Get a list of orders and Get a single order. The sample's bank account, BIC and bank
  name under `deferredpaymentproperties` are replaced by plainly fake values (`BE00000000000000`, `TESTBEBB`,
  `Example Payments`), so no real IBAN sits in this repo.
* `contacts.json` and `contact.json`: Get a list of contacts and Get a single contact, unchanged.
* `saleschannels.json`: Get a list of sales channels, unchanged.
* `query.json`: Execute a query on the public data model (`POST /tools/queries`), unchanged.
* `remark.json`: Create a remark (`POST /contacts/{id}/remarks`), unchanged.

Made by hand, because the page lists the result fields but shows no response sample:

* `tickets.ndjson`: Get all tickets for an event. Two tickets, one per line, built from the documented example values
  of the result fields. The one-object-per-line format follows the official Go client's stream reader.
* `logs.json`: Get the log history for an order, one item from the documented example values.
* `statistics.json`: Get statistics on the tickets processed, two periods; the first uses the documented example
  values, the second is made up.
* `error-unauthorized.json`: an error body in the shape the official Go client reads (`code`, `message`).
