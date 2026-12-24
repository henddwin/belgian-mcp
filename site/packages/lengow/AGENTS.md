# Lengow for agents

What an AI agent should know before using the `lengow_*` tools. Sources, all read on 24 December 2026: the
[Lengow API reference](https://api.lengow.io/docs/) ("the reference") and the help centre articles
[Getting started](https://help.lengow.com/hc/en-us/articles/360011980072),
[API - Overview](https://help.lengow.com/hc/en-us/articles/4412018074642),
[API - Orders](https://help.lengow.com/hc/en-us/articles/4412026155922) and
[API - Use cases](https://help.lengow.com/hc/en-us/articles/4412017814290).

## The data model in plain words

* **Account**: one Lengow account (a sub-account has its own API keys). Every call is scoped to the `account_id` that
  the login returns; the tools add it for you.
* **Marketplace**: a sales channel such as `amazon_fr`, `bol`, `zalando` or `laredoute`, named by a code. The code
  is the key used everywhere else; `lengow_list_marketplaces` lists them (reference, "Marketplace code").
* **Feed**: the link between a catalogue and one marketplace. An account can have several feeds on one marketplace;
  `feed_ids` on a marketplace lists the active ones (reference, `GET /v3.1/marketplaces/`).
* **Order**: imported from the marketplace by Lengow about every 15 minutes (reference, "Orders Workflow"). It has a
  `marketplace_order_id` (the marketplace's reference), an optional `merchant_order_id` (your own reference, once you
  set it), a normalised `lengow_status` and the raw `marketplace_status`, and `packages`, each with a `cart` of
  order lines and a `delivery` address with `trackings`.
* **Order action**: accept, refuse, ship, cancel, refund and a few others, sent on an order or one order line. It is
  queued and sent to the marketplace in the background (reference, `POST /v3.0/orders/actions/`).
* **Catalogue**: a product source with a `product_id_key` (for example `sku`). Products are identified by the value
  of that key, `product_id_value` (reference, Catalogues).

## Order statuses

The reference's "List of order statuses": `new`, `waiting_acceptance` (accept or refuse), `refused`, `accepted`,
`waiting_shipment` (ship, cancel or refund), `shipped` (refund), `closed`, `canceled` (refund), `refunding`,
`refunded`, `partial_refunded`, the eBay pickup statuses `pickup_to_prepare`, `to_pickup`, `pickup_completed`,
`pickup_canceled`, and `to_refund`. Filter on `lengow_status`, not on `marketplace_status`, which differs per
marketplace. Which actions a marketplace really allows, at which status and with which arguments, is in
`lengow_list_marketplaces` for that code.

## Belgian specifics

* The marketplace code names the channel and often the country store (for example `amazon_fr` or `amazon_uk` in the
  reference samples); `marketplace_country_iso2` gives the country. Which codes exist for bol or other stores used in
  Belgium is in `lengow_list_marketplaces`; this package does not list them from memory.
* Amounts are converted to the account currency by default; `set_currency` converts to another ISO 4217 currency and
  `original_*` fields keep the marketplace's own amounts (help centre, API - Orders). `total_tax` and line `tax` are
  whatever the marketplace sent and can be `0.00` when the marketplace does not report VAT; do not compute Belgian VAT
  from them.
* Addresses carry a `vat_number` field when the buyer is a company and the marketplace passes it. Check a Belgian
  enterprise number with the KBO server before relying on it; see [guides/belgium.md](../../guides/belgium.md).
* `commission` is the marketplace's fee on the order when the marketplace reports it: negative in the help centre's
  Amazon UK sample (`-56.47`, API - Orders), `null` in its La Redoute sample (API - Use cases).

## Rate limits

* The reference documents per-account limits for the catalogue API (600 reads and 250 writes a minute, refilling
  continuously) and per-route limits for other endpoints. `lengow_get_rate_limits` shows the account's real numbers.
* Every 429 carries `Retry-After` in seconds; the tool returns the error with that wait. Wait, then retry.
* The login is limited far more strictly; Lengow warns that a login per request can get the IP banned (help centre,
  API - Authentication). The local server reuses its session for 55 minutes.

## Gotchas

* Order data differs per marketplace: many fields are `null` on one marketplace and filled on another (reference,
  `GET /v3.0/orders/`). Say "not provided by the marketplace" instead of guessing.
* An action's result is not in the answer to sending it. `queued` true means waiting; `queued` false with
  `processed` true means the marketplace accepted it (an `errors` text is then only a warning); `queued` false with
  `processed` false means it failed and `errors` says why (reference, `GET /v3.0/orders/actions/`).
* Sending the same action again while it is pending saves nothing. On most marketplaces, once a pending action is
  more than two hours old without a result, an identical call creates a new action (reference,
  `POST /v3.0/orders/actions/`).
* Pages hold at most 100 orders or actions. `count` is the total; read `next_page` until it is `null`.
* Dates are ISO 8601, mostly in UTC with a `Z`.
* `lengow_get_order` returns buyer names, addresses, phone numbers and masked e-mails. Show only what the user needs.

## Before you write

The write tool exists only with `LENGOW_ALLOW_WRITE=1`. Before calling it, tell the user exactly what will happen and
get a yes.

* `lengow_send_order_action` sends one action to the marketplace through Lengow:
  * `accept` / `refuse`: the marketplace is told the order is taken or refused. A refusal cannot be
    undone. What the marketplace then does with the order and the payment is up to the marketplace (**unverified**).
  * `ship`: marks the order or one line shipped and sends the carrier and tracking number to the marketplace. Many
    marketplaces require arguments such as `carrier` and `tracking_number` (La Redoute does, in the help centre
    use case); check with `lengow_list_marketplaces` first.
  * `cancel`: cancels the order or one line. It cannot be undone; the reference lists refund as the next possible
    action on a `canceled` order.
  * Refunds, returns, click-and-collect actions and label purchases are not offered.
  After sending, follow the returned `id` with `lengow_list_order_actions` until `queued` is false.

## Good first questions

* "Is the Lengow connection working?"
* "Which marketplace orders still wait for shipment?"
* "Which shipment confirmations did a marketplace refuse this week, and why?"
* "What does bol need before I can mark an order shipped?"
* "How many products does my main catalogue hold, and when was it last indexed?"
