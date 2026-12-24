# bol for agents

What an AI agent should know before using the `bol_*` tools. The server is read-only unless the operator set
`BOL_ALLOW_WRITE=1`. Do not ask the user to turn writes on to answer a read question.

## The data model in plain words

* **Retailer**: the seller account on bol. One set of credentials reads one account. `bol_get_retailer` shows
  which one. bol also calls sellers "partners".
* **Product and EAN**: bol's catalogue is shared by all sellers. A product is identified by its EAN (8 to 14
  digits, keep it as text: leading zeros matter). Sellers do not own the product page.
* **Offer**: one seller's offer on a product: price, stock, condition, delivery promise. It has an `offerId`
  (a UUID) and usually the seller's own `reference` (often the SKU). One offer per seller per EAN, condition and
  country. `bol_list_offers` and `bol_get_offer` read offers.
  * `pricing.bundlePrices` holds price tiers. The tier with `quantity` 1 is the normal price; further tiers are
    volume discounts.
  * `stock.amount` is what the seller reported. `stock.correctedStock` is that amount minus open orders; at 0 the
    offer goes offline.
  * `countryAvailabilities` says per country (`NL`, `BE`) whether the offer is for sale.
  * `onHoldByRetailer` true means the seller paused it.
* **Fulfilment method**: `FBR` (fulfilment by retailer) means the seller stores and ships. `FBB` (fulfilment by
  bol, in Dutch "Logistiek via bol", LVB) means the stock lies in bol's warehouse and bol ships.
  `bol_list_inventory` shows FBB stock only. For FBR stock look at the offer.
* **Order and order item**: a customer order (`orderId`) has one or more order items (`orderItemId`), one per
  product. Shipping, cancelling and returning happen per order item, and quantities can be partly shipped.
  `bol_list_orders` gives the short form; `bol_get_order` adds prices, commission and addresses.
  * `fulfilmentStatus` is `OPEN` (still to ship or cancel) or `HANDLED` (shipped or cancelled).
  * `cancellationRequest` true means the customer asked to cancel before shipment. The seller still has to confirm.
  * `fulfilment.latestDeliveryDate` or `exactDeliveryDate` is the promise to the customer; `expiryDate` is when bol
    cancels the item automatically.
* **Shipment**: the confirmation that order items left, with a transport (transporter code, track and trace code).
  `bol_list_shipments` goes back 3 months.
* **Return**: a customer registers a return (`returnId`) with return items, each with an `rmaId`. `handled` false
  means the seller still has to judge it. Handling is done per `rmaId`, not per `returnId`.
* **Replenishment**: a delivery of stock from the seller to bol's warehouse for FBB.
* **Invoice**: what bol bills the seller. The invoice specification lists the transactions behind it.
* **Performance indicator**: bol's weekly score per service norm (cancellations, on-time fulfilment, track and
  trace, returns, reviews, phone availability, response time, case ratio). Each has a `score`, a `norm` with a
  condition such as `<=` and a value, and `conforms` true or false.
* **Process status**: changes on orders, shipments and returns are queued. The write tool answers with a
  `processStatusId`; `bol_get_process_status` then says `PENDING`, `SUCCESS`, `FAILURE` or `TIMEOUT`. Offer changes
  (stock, price, on hold) are applied at once and need no process status.

## Belgian specifics

* **One account, two countries.** bol sells in the Netherlands and in Belgium (Flanders and, in French, Wallonia)
  from the same catalogue. An offer can be for sale in `NL`, `BE` or both. When a Belgian seller asks "am I
  online", check `countryAvailabilities` and the not-for-sale reasons per country.
* **Addresses.** `countryCode` on the delivery address is `NL` or `BE`. Dutch zip codes look like `1234AB`,
  Belgian ones are four digits. A box number ("bus") can sit in `houseNumberExtension` or
  `extraAddressInformation`; keep both when you copy an address.
* **Language of the customer** is `nl`, `nl-BE`, `fr` or `fr-BE`. Write to a `fr-BE` customer in French.
* **Prices include VAT.** `unitPrice` and `totalPrice` on orders and offers are consumer prices including VAT. The
  API does not return a VAT rate or a net amount. For Belgian bookkeeping do not assume 21%: books and most food
  are 6%, and the rate that applies depends on the destination country and the seller's VAT set-up (OSS). Ask the
  bookkeeper rather than calculating VAT yourself.
* **Commission and VAT.** bol documents that the commission `totalCost` includes VAT for Dutch sellers and
  excludes VAT for Belgian sellers. For a Belgian seller the commission from `bol_get_commission` is therefore
  a net amount.
* **Company numbers.** `bol_get_retailer` returns `vatNumber` and `kvkNumber`. KVK is the Dutch chamber of
  commerce number; for a Belgian seller the enterprise number (KBO/BCE) is the ten digits of the VAT number. See
  [guides/belgium.md](../../guides/belgium.md). Billing details of business buyers can carry a `vatNumber` too.
* **Carriers.** bol's transporter codes include Belgian ones such as `BPOST_BE` and `BPOST_BRIEF` next to `TNT`,
  `DHL` and others. The full table is on bol's
  [Orders and Shipments](https://api.bol.com/retailer/public/Retailer-API/v10/functional/retailer-api/orders-shipments.html)
  page. Use the exact code; do not invent one.
* **Dutch terms** the user may use: "bestelling" order, "verzending" shipment, "retour" return, "aanbod" offer,
  "voorraad" stock, "koopblok" buy box, "LVB" FBB, "VVB" (Verzenden via bol) shipping labels bought from bol,
  "prestatiescore" performance indicator.

## Rate limits

bol limits calls per endpoint and publishes the live list at <https://api.bol.com/retailer/public/ratelimits>.
Values read on 24 December 2026, which bol may change:

| Endpoint | Limit |
| --- | --- |
| Order list, shipment list | 25 per minute |
| One order | 25 per second |
| One shipment | 50 per minute |
| Returns (list, one, handle) | 20 per minute |
| FBB inventory | 20 per minute |
| Invoices, one invoice | 24 per minute |
| Invoice specification | 9 per minute |
| Performance indicators | 20 per minute |
| Replenishments | 10 per minute |
| Offers (v11) | 25 to 50 per second |
| Sales forecast, offer insights | 25 per second |
| Search terms | 10 per second |
| Competing offers | 900 per minute (the list has a second entry of 9,000) |
| Retailer information | 120 per minute |
| Create shipment | 25 per second |
| Cancel order item | 25 per minute |
| Demo environment | 10 per second |

Every answer of a list tool carries `rateLimit` (`limit`, `remaining`, `resetSeconds`) from bol's response headers.
On HTTP 429 the tool returns an error that says how many seconds to wait. The server does not retry for you; wait,
then call again. bol monitors sellers who keep causing 429 answers.

`bol_get_performance_indicators` makes one call per indicator, so all eight cost 8 of the 20 calls per minute.

## Gotchas

* **Handled orders disappear.** The order list shows open items, plus items shipped or cancelled in the last 48
  hours (`status` `ALL` or `SHIPPED`). For older orders use `bol_list_shipments` (3 months) or `bol_get_order` with
  a known order id. There is no "all orders of last month" call; revenue over a period comes from the invoice
  specification or from the seller's own system.
* **Default filters hide things.** `bol_list_orders` defaults to `FBR` and `OPEN`. A seller who uses FBB sees
  nothing until you pass `fulfilment_method: "ALL"` or `"FBB"`. `bol_list_shipments` defaults to FBR as well.
* **Pages have 50 items and no total.** `nextPage` is set when a page was full. To count, page until `nextPage` is
  null. Offers use a cursor instead: pass `nextCursor` back as `cursor`.
* **Two ids on a return.** `bol_get_return` takes the `returnId`; `bol_handle_return` takes the `rmaId` of one
  item.
* **Invoices: at most 31 days per call**, and without dates the past 4 weeks. The JSON inside is passed through as
  bol sends it; read the field names from the answer instead of guessing them.
* **Sales forecast is platform-wide.** It estimates sales of the product on all of bol, not the seller's share.
* **Current-week scores move.** Performance indicators for the running week change until the week closes. For a
  verdict, ask for last week.
* **Personal data.** Orders, shipments and returns contain buyers' names and addresses. The email address is a
  scrambled relay address from bol. Quote only what the question needs.
* **Process statuses live one day.** After that `bol_get_process_status` answers 404.
* **Writes are real.** A price or stock change is live at once in both countries. `bol_create_shipment` makes bol
  tell the customer the parcel is on its way; `bol_cancel_order_item` cannot be undone; `bol_handle_return` can
  lead to a refund. Confirm the exact order item, quantity, carrier and code with the user before calling them,
  and check the result with `bol_get_process_status`.
* **Demo mode.** With `BOL_DEMO=1` bol answers fixed samples and only for the exact requests it documents;
  anything else returns HTTP 400. `bol_get_retailer` shows `demo: true` in that case.

## Good first questions

* "Does the bol connection work, and which shop is it?" (`bol_get_retailer`)
* "Which orders do I still have to ship today, and which are due first?" (`bol_list_orders`, then `bol_get_order`
  for the delivery dates)
* "Did any customer ask to cancel an order that is not shipped yet?" (`bol_list_orders`, look at
  `cancellationRequest`)
* "Which returns are waiting for me, and why were they sent back?" (`bol_list_returns`)
* "Which of my offers are offline in Belgium, and why?" (`bol_list_offers` with `for_sale: false`, then
  `bol_get_offer`)
* "What is running low in bol's warehouse?" (`bol_list_inventory` with `stock: "INSUFFICIENT"`)
* "Am I meeting bol's service norms this week and last week?" (`bol_get_performance_indicators`)
* "Who has the buy box on EAN 0000007740404 in Belgium, and at what price?" (`bol_list_competing_offers`)
* "What would bol's commission be if I sold this at 24.95?" (`bol_get_commission`)
* "What did bol invoice us in November?" (`bol_list_invoices` with the period, then
  `bol_get_invoice_specification`)
