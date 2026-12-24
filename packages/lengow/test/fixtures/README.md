# Test fixtures

Every file here is a sample copied from Lengow's own documentation, read on 24 December 2026. The data in them is
Lengow's placeholder data (test merchant "Julia" with account 1, "TEST BOB DUPONT", masked e-mails), not from a real
account.

From the API reference at https://api.lengow.io/docs/ (the response examples in its OpenAPI document):

* `token.json`: `POST /access/get_token`, 200.
* `error-login.json`: `POST /access/get_token`, 400 ("Secret is not accepted").
* `me.json`: `GET /me`, 200.
* `error-expired.json`: `GET /me`, 403 (expired token).
* `rate-limits.json`: `GET /rate-limits`, 200.
* `catalogues.json`, `catalogue.json`, `products.json`, `product.json`: the four `GET /v1.0/catalogues...` samples.
* `error-catalogue-not-found.json`: `GET /v1.0/catalogues/{catalogue_id}`, 404.
* `marketplaces.json`: `GET /v3.1/marketplaces/`, the Leroy Merlin sample.
* `orders-reference.json`: `GET /v3.0/orders/`, 200. Its `results` is an array of arrays in the reference; the help
  centre sample below is flat. The server accepts both.
* `action-created.json`: `POST /v3.0/orders/actions/`, 201.
* `error-action-missing-parameter.json`: `POST /v3.0/orders/actions/`, 400 ("tracking_number is required.").
* `error-rate-limited.json`: the shared 429 response, "routeLimit" example.

From the help centre article "API - Use cases" (https://help.lengow.com/hc/en-us/articles/4412017814290):

* `orders.json`: the La Redoute order of `GET /orders/?account_id=1&marketplace_order_id=2020.111.123456789`, unchanged.
* `actions.json`: the eBay sample of `GET /orders/actions/?account_id=1&marketplace_order_id=...`, shortened to the
  fields the tools read (the many null fields were dropped).

Nothing was made up by hand.
