# Douano for AI agents

Douano is an ERP built for food and beverage producers: breweries, distilleries, wine and soft-drink makers, and food companies in Belgium and the Netherlands. One Douano company = one subdomain (`https://<company>.douano.com`) = one set of data. This server talks to the Douano Public API under `/api/public/v1/`.

## The data model in plain words

- **Companies** (`/core/companies`). Customers and suppliers live in one list. Flags say whether a company is a customer, a supplier, or both. A company has **addresses** (`/core/addresses`); sales orders deliver to one of them. Separate from this, the **CRM** side has CRM companies (`/crm/crm-companies`), **contact persons** (`/crm/crm-contact-persons`) and actions (`/crm/crm-actions`). These are separate endpoints with their own ids: do not assume a CRM company id equals a core company id.
- **Products** (`/core/products`). Everything you buy, make or sell is a product: finished goods (a 33 cl bottle, a crate, a keg), raw materials (malt, hops, sugar), packaging (bottles, caps, labels). `is_sellable` separates what you sell from what you only use. Products sit in **categories** (`/core/product-categories`) and have a **VAT rate** (`/core/vat-rates`).
- **Recipes / bill of materials and production.** In the brewery module: **recipes** (`/brewery/recipes`), **brew orders** (`/brewery/brew-orders`), **bottle orders** (`/brewery/bottle-orders`, packaging beer into bottles, cans or kegs) and **processes** (`/brewery/processes`). A production run consumes raw-material lots and creates new finished-goods lots. Use `douano_get_endpoint` for these. Companies without the brewery module may not have them.
- **Stock** (`/stock/items`). Stock is kept per **stock item**, which is in practice a **lot**: a product, a quantity, a location, a lot number and an expiry date. Total stock of a product = the sum of its items with `in_stock`. New stock entries outside purchasing/production are **stock creations** (`/stock/creations`).
- **Sales.** **Sales orders** (`/trade/sales-orders`) → **shipments** (`/trade/shipments`) → **sales invoices** (`/trade/sales-invoices`). Prices come from **price classes** (`/core/price-classes`) and **price agreements** (`/trade/price-agreement-items/sales`); the price of one product for one customer is at `/trade/product-price/sales/{productId}?company_id=`. When you create an order you pass only products and quantities: Douano fills in prices.
- **Purchasing.** **Purchase orders** (`/trade/purchase-orders`) → **receptions** (`/trade/receptions`, goods received, which create stock lots).
- **Money.** `/core/transactions`, and accountancy bookings and accounts under `/accountancy/…`. Douano syncs with accounting packages (see [integrations](https://douano.com/nl-be/integraties)); the accounting package is usually the source of truth for payments.
- **Reports.** Saved reports are data collectors (`/data-collectors`), exported via `/exporter/{data_collector}`.

## Food and beverage specifics

- **Lot traceability.** Douano tracks where each lot (batch number) was used and who received it, from raw material to customer, and lots can be blocked when there is a quality problem ([Douano: traceability](https://douano.com/nl-be/product/tracering)). Belgian producers must be able to show this to the food safety agency FAVV/AFSCA, and organic certification needs it too (same source). For "who got lot X" questions: find the stock items with that lot number, then follow the sales orders/shipments for that product in the period.
- **Excise (accijnzen) for drinks.** Douano calculates excise per product type using alcohol percentage, degrees Plato and brewery size, keeps stock movements for bonded warehouses (entrepots), supports several entrepots and excise facilities, knows when a sale is under duty suspension, shows the Belgian **AC4** excise declaration, and links to **EMCS** to create **e-AD** documents with their ARC/MRN numbers ([Douano: excise management](https://douano.com/nl-be/product/accijnsbeheer)). The exact API fields for excise are not documented publicly; read a product or invoice first and look at what comes back before reasoning about excise amounts.
- **Belgian business identifiers.** Companies carry a VAT number (BE + 10 digits, which is also the KBO/BCE enterprise number). Search by VAT number with `douano_search_companies` `filter`.
- **Deposits and packaging.** Drinks often ship with returnable packaging (crates, kegs). These are products too and can appear as separate or returned lines on orders (`returned_items`).

## How the API behaves

- **Pagination:** 50 results per page; pass `page`. ([Douano Public API docs](https://documenter.gw.postman.com/view/metadata/2s9YBz2v1B))
- **Incremental sync:** `filter_by_created_since` / `filter_by_updated_since` (exposed as `created_since` / `updated_since`). (same source)
- **Optimistic locking:** every record has an `entity_version`. An update (`POST /{path}/{id}`) must send the current version, or Douano rejects it. The update tools read the record first and do this for you. (same source)
- **Updates are POSTs**, not PUT/PATCH, and they send the full record, not a diff. `douano_update_sales_order` with `ordered_items` replaces every line.
- **Responses** are usually wrapped as `{ "result": … }`.
- **Webhooks** exist (URL + optional secret; the body is hashed with SHA-256 and the secret into a `Signature` header) but this server does not register them. (same source)
- **Rate limits:** not publicly documented. Page through large lists slowly and prefer `updated_since` over full re-reads.
- **Auth:** OAuth2 authorization code at `<base>/authorize`, tokens at `<base>/oauth/token`, refresh token for renewal. The data you see is what the Douano user who logged in may see.

## Gotchas

- `DOUANO_BASE_URL` is per company. There is no shared API host.
- A company id from `/core/companies` is what orders use. CRM contact persons hang off CRM companies (`/crm/crm-companies`), a separate endpoint with its own ids.
- Stock questions: one product usually has many stock items (lots, locations). Sum them; do not take the first.
- Search uses one `filter` text field; it is a broad text match, so check the returned names before acting on a result.
- Dates are `YYYY-MM-DD`.
- `douano_confirm_sales_order` resubmits the order's current data to the confirm endpoint; confirm only what a person approved.
- The brewery endpoints only exist for companies that use that module; a 404 there usually means "not enabled", not "broken".

## Good first questions

- "Which customers ordered in the last 30 days, and what did they order?"
- "How much stock do we have of <product>, per lot, and which lots expire in the next 60 days?"
- "Which customers received lot <lot number>?"
- "Show open sales orders that are not confirmed yet."
- "List purchase orders from <supplier> since <date>."
- "What is the price of <product> for <customer>?" (`douano_get_endpoint` on `/api/public/v1/trade/product-price/sales/{productId}` with `company_id`)
- "Which recipes do we have, and what goes into <beer>?" (`/api/public/v1/brewery/recipes`)

## Sources

- Douano Public API documentation (Postman): https://documenter.gw.postman.com/view/metadata/2s9YBz2v1B (indexed by search engines; the page no longer opened directly when this was written)
- Douano traceability: https://douano.com/nl-be/product/tracering
- Douano excise management: https://douano.com/nl-be/product/accijnsbeheer
- Douano integrations: https://douano.com/nl-be/integraties
- Endpoint paths and request shapes: taken from a server that ran against a live Douano company; not every path is in the public docs we could reach.
