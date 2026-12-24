# Channable for agents

What an AI agent must know before using the `channable_*` tools. Sources: the
[Channable order connection API reference](https://api.channable.com/v1/docs) and its OpenAPI document
(`https://api.channable.com/v1/openapi`), and the help centre article
[Using the Channable API for an order connection](https://helpcenter.channable.com/list-advertise/orders/get-started-with-orders/using-the-channable-api-for-an-order-connection),
all read on 24 December 2026.

## The data model in plain words

* **Company**: the Channable account. One token covers the whole company; `CHANNABLE_COMPANY_ID` identifies it.
* **Project**: usually one shop or one country inside the company. Every order, return, stock update and statistic
  belongs to one project; there is no API call that lists projects, so the user must give the project id (project
  Settings > Project id) or the operator sets `CHANNABLE_PROJECT_ID`.
* **Order connection** (also "order config", `order_config_id`): one marketplace account linked to the project, for
  example bol or Amazon. `channable_list_returns` returns the project's connections as `channels`.
* **Order**: a purchase on a marketplace. `id` is Channable's number (use it in tools); `channel_id` is the
  marketplace's own order number (what the shop owner sees in the bol seller account); `channel_name` is the
  marketplace; `platform_name` and `platform_id` are the shop system the order was sent to (for example Lightspeed).
  `status_shipped` is one of `shipped`, `not_shipped`, `waiting`, `cancelled`, `processing`, `pending_shipment`,
  `pending_cancellation`, `cancellation_request`, `awaiting_confirmation`, `partial`, `manual`; `status_paid` says
  whether it was paid. `error` is true when Channable could not process it.
* **Order products**: `data.products[]`, each with `channable_order_item_id` (the id a partial shipment or
  cancellation needs), `ean`, `quantity`, `price` (per unit), `shipping` and `commission`.
* **Return**: reported by the marketplace, with a `status` (`new`, `accepted`, `rejected`, `repaired`, `keeps`,
  `exchanged`, `cancelled`, `manual`, `processing`), the item, the reason and the customer.
* **Offer / stock update**: a stock value that was posted for an item, shown in Channable under Orders > Product
  updates. `channable_list_stock_updates` lists what was sent; it is not the live stock of the marketplaces.
* **Transporter code**: Channable's standard carrier code (for example `POSTNL`, `BPOST`, `DPD`, `GLS`,
  `DHL_PARCEL`). Shipments must use one of these codes; look them up with `channable_list_transporters`.

## Belgian specifics

* Belgian sellers mostly use bol (`bol`), Amazon, Zalando, and Mirakl-based marketplaces such as `mirakl_inno`,
  `mirakl_mediamarkt`, `mirakl_maxeda_brico` (Brico) or `mirakl_maxeda_praxis` (Praxis). Channel names are the fixed list in the reference.
* Addresses come in two forms: `street`, `house_number`, `house_number_ext` (the reference calls this the form used in the Netherlands) or
  `address1` and `address2`. Read both; the reference says both are supported.
* `billing.vat_number` holds the buyer's VAT number when the marketplace sends one (Belgian format BE0xxxxxxxxx, see
  [guides/belgium.md](../../guides/belgium.md)); `customer.business_order` tells a B2B order apart.
* Bpost appears as several codes (`BPOST`, `BPOST_API`, `BPOST_BPACK_24H_PRO`, `BPOST_INTERNATIONAL`, ...); ask which
  service was used rather than guess.
* Amounts are numbers in the order's `price.currency` (EUR for Belgian marketplaces). Statistics amounts are decimal
  strings.

## Rate limits

Per company, not per token: at most 4 requests per second with a burst of 200 (leaky bucket). The shop's own
Channable integration shares this budget. On a 429 the tool returns the error; wait before trying again, and page with
`limit` 100 rather than many small calls.

## Gotchas

* All date filters are read as UTC, and returned timestamps are UTC (+00:00). A Belgian "today" starts at 23:00 or
  22:00 UTC the day before.
* Paging is `limit` (max 100) and `offset`. In the reference examples `total` counts the results of that answer, not
  all matching orders, so keep paging while `next_offset` is not null. **Unverified** on a live account.
* `price.total` is the full order including shipping and fees (in the reference example subtotal 8 + shipping 1 +
  transaction fee 1 = total 10). Whether `products[].price` is per unit or per line is **unverified**: the example has
  quantity 1.
* `channable_list_orders` uses the v2 endpoint; the v1 order list is deprecated.
* A buyer's cancellation is not something you can confirm through the API: the seller does that in the marketplace's
  own seller account.

## Before you write

Write tools exist only with `CHANNABLE_ALLOW_WRITE=1`. Before calling one, tell the user exactly what will happen and
get a yes.

* `channable_ship_order` marks the order (or the listed items) as shipped and Channable sends the transporter and
  track and trace code to the marketplace, which normally mails the buyer. Spartoo and Veepee do not accept partial
  shipments. You cannot un-ship from here.
* `channable_cancel_order` cancels the order (or the listed items) as the seller; the marketplace refunds the buyer
  and it may count against the seller's performance score. Amazon, Cdiscount and Spartoo do not accept partial
  cancellations. It cannot be undone.
* `channable_update_stock` sends absolute stock values (not a difference) for up to 50 items to every marketplace of
  the project. A 0 takes the product offline everywhere.

## Good first questions

* "Is the Channable connection working?"
* "Which orders from bol are not shipped yet, oldest first?"
* "Which orders have an error, and what does their events log say?"
* "Which returns are still new, and what reasons do buyers give?"
* "How much revenue and commission did each marketplace bring this month?"
