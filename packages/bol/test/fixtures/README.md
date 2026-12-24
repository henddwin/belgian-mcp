# Test fixtures

* `retailer.json`, `orders.json`, `order.json`, `shipments.json`, `shipment.json`, `returns.json`, `return.json`,
  `inventory.json`, `replenishments.json`, `performance-indicator.json`, `offer-insights.json`,
  `sales-forecast.json`, `search-terms.json`, `commission.json`, `competing-offers.json`, `product-ratings.json`
  and `process-status.json` are built from the `example` values in bol's published OpenAPI file
  "Retailer API - v10" (`https://api.bol.com/retailer/public/apispec/Retailer%20API%20-%20v10`, fetched 2026-12-15).
* `offers.json`, `offer.json` and `not-for-sale-reasons.json` follow the schemas and examples in bol's
  "Offers API v11" definition (`https://api.bol.com/registry/api-definitions/offers/offers-v11.yaml`).
* `token.json`, `problem-400.json` and `problem-429.json` are the sample bodies from bol's Authentication and
  Conventions pages. The access token is a made-up string.
* `synthetic-invoices.json` is hand-made. bol's OpenAPI file describes the invoice answers only as an opaque
  string, so this fixture only proves that the tool passes the body through unchanged.
* `spec-v10-operations.json` lists the query parameter names and request body fields of every v10 operation,
  taken from the same OpenAPI file. The tests check every request against it, so a misspelled parameter fails
  the build.

No fixture comes from a real seller account.
