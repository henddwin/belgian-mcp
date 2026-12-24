# Test fixtures

Copied from the `example` (or `default`) values in Channable's official OpenAPI document at
https://api.channable.com/v1/openapi, which renders as https://api.channable.com/v1/docs (read 24 December 2026).
The names, addresses, e-mail and VAT number in them are Channable's own placeholders ("Test order", "dontemail@me.net").

* `orders-v2.json`: schema `RecentChannableAPIOrders` example (`GET /v2/.../orders`).
* `order-v2.json`: schema `ChannableApiOrderWithEvents` example (`GET /v2/.../orders/{order_id}`).
* `returns.json`: schema `RecentReturns` example (`GET /v1/.../returns`).
* `return.json`: schema `SingleEfferentReturn` example (`GET /v1/.../returns/{return_id}`).
* `offers.json`: schema `RecentOffers` example (`GET /v1/.../offers`).
* `transporters-channel.json`: schema `ChannelTransportersForChannel` example (`GET /v1/transporters/channel/{channel}`).
* `transporters-all.json`: a few entries from the `default` list of schema `UnifiedTransporters` (`GET /v1/transporters/all`).

Made by hand, because the reference shows only the schema and no sample:

* `statistics.json`: shape of `OrderStatisticsCombined` (`order_statistics[]` of `OrderStatistic`, `total` of
  `OrderStatisticsTotals`), with invented numbers.
* `shipment.json`, `cancel.json`: shape of `ShippingResponseModel` and `ResponseModel` (`status`, `message`, ...).
* `stock-update.json`: shape of `StockUpdateResponse` (`status`, `message`, `content[]`).
* `error-unauthorized.json`: shape of `ChannableErrorResponse` (`status: "error"`, `message`); the message is invented.
* `error-validation.json`: shape of `HTTPValidationError` (`detail[]` with `loc`, `msg`, `type`).
