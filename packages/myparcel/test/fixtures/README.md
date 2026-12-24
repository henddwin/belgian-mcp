# Test fixtures

Every file is a sample from the official MyParcel API reference (read 24 December 2026), shortened where the sample
was long, unless it says otherwise. Names, addresses and ids are MyParcel's own placeholders. Nothing comes from a
real account.

* `shipments-search.json`: the "Search for shipments" response of `GET /shipments`
  ([6.E](https://developer.myparcel.nl/api-reference/06.shipments.html#_6-e-get-shipment)).
* `shipments-by-id.json`: **made by hand**. The reference shows no sample for `GET /shipments/{ids}`; this file
  assumes `data.shipments` and reuses the Belgian address sample of the
  [Address object](https://developer.myparcel.nl/api-reference/07.shipment-related-object-definitions.html).
* `tracktraces.json`: the `GET /tracktraces/{id}?extra_info=delivery_moment` response
  ([6.G](https://developer.myparcel.nl/api-reference/06.shipments.html#_6-g-track-shipment)), with the history cut to
  two events, the location dropped from them, and the sample's recipient and sender replaced by MyParcel's
  "Mr. Parcel" placeholder (sender removed).
* `delivery-options-be.json`: "Get delivery options for Belgium" (`platform=belgie&carrier=bpost`), cut to two days
  ([8.A](https://developer.myparcel.nl/api-reference/08.delivery-options.html)).
* `pickup-locations.json`: "Get pickup locations for 2132JE, 31 for PostNL", cut to one location and one weekday
  (same page).
* `error-delivery-options.json`: the error body example in the delivery options reference table (same page).
* `shipment-ids.json`: the response of "Create bpost shipment with BE pickup location" (`POST /shipments`, 6.B).
* `label-link.json`: "Get shipment label download link" (`GET /shipment_labels/{id}` with `Accept: application/json`, 6.F).
* `error-unauthorized.json`: the shape MyParcel returned to an unauthenticated `GET https://api.myparcel.nl/shipments`
  on 24 December 2026 (no key sent, so no account involved), with the request id replaced by a fake one. The
  reference itself only says 4xx answers carry an error body.
