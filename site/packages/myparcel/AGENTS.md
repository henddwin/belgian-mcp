# MyParcel (SendMyParcel.be) for agents

What an AI agent must know before using the `myparcel_*` tools. Sources: the
[MyParcel API reference](https://developer.myparcel.nl/api-reference/), read on 24 December 2026. Lines marked
**unverified** were not confirmed on a primary source.

## The data model in plain words

* **Account and shop.** One API key belongs to one shop of one account. MyParcel runs two platforms on the same API:
  `myparcel` (MyParcel.nl) and `belgie` (SendMyParcel.be, the Belgian one)
  ([data types: platform](https://developer.myparcel.nl/api-reference/04.data-types.html)).
* **Shipment.** One parcel with a numeric `id` (what the tools take), a carrier `barcode` (what the customer sees),
  your own `reference_identifier` (usually the webshop order number), a `recipient` and `sender` address, `options`,
  a `carrier_id`, a `status` number and a `price` in euro cents
  ([Shipment object](https://developer.myparcel.nl/api-reference/07.shipment-related-object-definitions.html)).
* **Status numbers** ([data types: shipment_status](https://developer.myparcel.nl/api-reference/04.data-types.html)):
  1 concept, 2 registered (label made), 3 handed to carrier, 4 sorting, 5 distribution, 6 customs, 7 delivered at the
  recipient, 8 ready for pickup, 9 picked up, 10 and 11 return shipment ready and picked up, 12 printed letter,
  13 credited, 14 printed digital stamp, 15 printed external shipment, 16 expired, 17 cancelled, 18 printed untracked,
  19 delivered at agreed location, 30 to 38 the same states marked inactive.
* **Track and trace** has a `status` object with `current` (a status number), `main` (registered, handed_to_carrier,
  sorting, distribution or delivered) and `final` (no more updates expected), plus the carrier's own event `code` and
  `description`, a `history`, `link_tracktrace` (carrier page) and `link_consumer_portal` (the shop's own page)
  ([6.G](https://developer.myparcel.nl/api-reference/06.shipments.html#_6-g-track-shipment)).
* **Carriers** by id: 1 PostNL, 2 bpost (SendMyParcel.be only), 3 CheapCargo, 4 DPD, 9 DHL For You, 10 DHL Parcel
  Connect, 11 DHL Europlus, 12 and 13 UPS (MyParcel.nl only), 14 GLS (MyParcel.nl only), 15 BRT, 16 Trunkrs,
  17 InPost, 18 Poste Italiane, 19 Spring, 20 ViaTim and 21 DHL Freight (MyParcel.nl only); 5 to 8 are deprecated
  ([data types: carrier](https://developer.myparcel.nl/api-reference/04.data-types.html)). Which of these a Belgian
  shop can actually use depends on its contract.

## Belgian specifics

* A Belgian address carries the bus or box number in `box_number` (up to 8 characters), not in `number`. `number` is
  required for domestic Belgian and Dutch shipments
  ([Address object](https://developer.myparcel.nl/api-reference/07.shipment-related-object-definitions.html)).
* SendMyParcel.be allows only package type 1 (package) and 2 (mailbox package)
  ([data types: package_type](https://developer.myparcel.nl/api-reference/04.data-types.html)).
* bpost and DPD pickup points in Belgium: find them with `myparcel_find_pickup_locations` (`platform` `belgie`,
  `carrier` `bpost` or `dpd`), then pass the point's `location_code`, `location_name` and address (plus
  `retail_network_id` when the point has one) as `pickup` with `delivery_type` 4. The reference's Belgian bpost and DPD
  examples do this without `retail_network_id`; its Belgian PickupLocation example includes one
  ([6.B examples](https://developer.myparcel.nl/api-reference/06.shipments.html),
  [7.O](https://developer.myparcel.nl/api-reference/07.shipment-related-object-definitions.html)). The carrier names `bpost` and `dpd`
  were checked with a live keyless call on 24 December 2026; `dpd` does not appear in the reference's examples.
* Saturday delivery is a bpost option for parcels handed in before 15:00 on Friday
  ([8.A](https://developer.myparcel.nl/api-reference/08.delivery-options.html)). **Unverified** which `dropoff_days`
  it needs: the same page says to pass 6 (Saturday) in `dropoff_days`.
* VAT and EORI numbers on an address are only needed for DPD shipments to the United Kingdom
  ([data types](https://developer.myparcel.nl/api-reference/04.data-types.html)); this server does not create
  non-EU shipments.
* Times in track and trace come with `timezone: Europe/Amsterdam`, which is the same offset as Brussels.

## Rate limits

A sliding window per method and endpoint; HTTP 429 when full, and those 429 calls count too. Waiting 5 minutes always
resets it. Documented limits include: `GET /shipments` 500 per 5 minutes, `GET /shipments/{ids}` 1000 per 5 minutes,
`GET /tracktraces/{ids}` 300 per 5 minutes, `GET /delivery_options` and `GET /pickup_locations` 60 per minute,
`GET /shipment_labels/{ids}` 500 per 5 minutes, `POST /shipments` 500 per 5 minutes, `DELETE /shipments/{ids}` 300
per 5 minutes ([1.D](https://developer.myparcel.nl/api-reference/01.requests.html)). Track many shipments in one call
(up to 25 ids here) instead of one by one. The server returns a 429 as an error and never retries.

## Gotchas

* Prices and insurance are in euro **cents** (`{"amount": 535, "currency": "EUR"}` is EUR 5.35).
* `myparcel_list_shipments` pages are 30 to 200 long (default 30) and stop at page 1000; `results` is the total.
  `q` searches every field, including the recipient.
* `from` and `to` filter on the creation date of the shipment, not the shipping date.
* There is no test environment. Concepts and labels cost nothing until the parcel is actually shipped, except digital
  stamps, which are invoiced at once ([API reference](https://developer.myparcel.nl/api-reference/)).
* Accounts that pay in advance get HTTP 402 with payment instructions when a label has not been paid
  ([6.F](https://developer.myparcel.nl/api-reference/06.shipments.html#_6-f-get-shipment-label)).
* The label link may not be ready at once when many labels are asked for; it answers 404 until it is (same page).
* Shipments hold personal data of the shop's customers. Show only what the user asked for.

## Before you write

Write tools exist only with `MYPARCEL_ALLOW_WRITE=1`. Before calling one, tell the user exactly what will happen and
get a yes.

* `myparcel_create_shipment` creates a concept. Nothing goes to the carrier and nothing is invoiced yet, and it can be
  deleted while it is a concept.
* `myparcel_create_labels` makes the labels. A concept becomes registered with the carrier (status 2) and the
  shipment is invoiced once shipped; it can no longer be deleted. **Unverified** that every label call registers the
  shipment: the reference states it for related returns.
* `myparcel_delete_concept_shipments` permanently removes concepts. MyParcel refuses shipments with a label (HTTP 422).

## Good first questions

* "Is the MyParcel connection working?"
* "Which shipments are still concepts?" (`myparcel_list_shipments` with `status` [1])
* "Where is the parcel for order 1042?" (`myparcel_list_shipments` with `reference_identifier`, then
  `myparcel_track_shipments`)
* "Which parcels from last week are not delivered yet?"
* "Which bpost pickup points are near 9000 Gent?"
