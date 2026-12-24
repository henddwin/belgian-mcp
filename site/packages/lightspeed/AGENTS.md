# Lightspeed Restaurant K-Series: what an agent should know

Lightspeed Restaurant K-Series is a restaurant point-of-sale system. This server reads its Financial API (what was
sold and how it was paid) and its Items API (the product catalogue). Read [guides/belgium.md](../../guides/belgium.md)
first for VAT and bookkeeping basics.

## The data model in plain words

- **Business** and **business location**. A business is the account. A business location is one restaurant in it.
  Almost every call needs a `business_location_id` (a long number). `lightspeed_list_businesses` returns them with
  country, time zone and currency. When the login sees one location, or `LIGHTSPEED_BUSINESS_LOCATION_ID` is set, the
  tools fill it in themselves.
- **Account** and **receipt**. An account is an order that was sent to the kitchen (id like `A65315.17`). A receipt
  is created when the order is printed (id like `R65315.13`). A receipt always has an account; an account does not
  always become a receipt. The tools return both ids as `account_id` and `receipt_id`.
- **Sale record**. One record per account, with a `type`: SALE (normal), VOID (voids another sale), REFUND, RECALL,
  SPLIT, UPDATE (payment updates), TRANSFER, FLOAT (cash lifts and drops), TRANSITORY (payments carried to the next
  day), CROSS_BL (transfer between locations), CANCEL. A refund or void is its own record that points back to the
  original through `initial_account_id` and `previous_account_id`.
- **Sale line**. One item on a record: quantity (can be fractional for items sold by weight), amount including and
  excluding VAT, VAT code and rate, discount, accounting group, the staff member and the time.
- **Payment**. How a record was paid: method code and name, amount, tip, surcharge and cash rounding.
- **Accounting group**. The bookkeeping category of an item (for example Food, Drinks). Each item has exactly one.
  **Statistic groups** are a second, free classification for reporting.
- **Business day**. Sales are grouped per business day, which runs from the location's start-of-day hour to the next
  one. Sales after midnight belong to the day on which the service started. `next_start_of_day` in a day summary shows
  the boundary.
- **Item**. A product in the catalogue with SKU, prices, cost price, accounting group and type (ITEM, GROUP, MODIFIER
  and so on).

## Which tool for which question

- "What did we sell yesterday?" `lightspeed_get_day_summary` with the date.
- "Turnover this month, per day." `lightspeed_get_sales_summary`. It reads one day per request, at most 62 days per call.
- "Turnover per waiter" or a period longer than two months. `lightspeed_get_aggregated_sales` with `group_by`.
- "What sells best?" `lightspeed_list_top_items`.
- "Show me the refunds of last night." `lightspeed_list_sales` with `type: "REFUND"`.
- "What is on ticket R123.4?" `lightspeed_get_sale` with the business day and the receipt id.
- "What do card payments cost us?" `lightspeed_list_payment_fees` (only with Lightspeed Payments).

## Belgian specifics

- **Prices include VAT.** Belgian restaurants work tax inclusive. `total_incl_vat` is what guests paid for goods and
  services; `total_excl_vat` and `total_vat` are derived by Lightspeed per line.
- **Several VAT rates on one receipt.** A Belgian restaurant receipt usually mixes rates (meals, alcoholic drinks,
  other drinks, takeaway). Never assume a rate from the product name. Read `vat_breakdown` in the summaries, and
  `lightspeed_list_tax_rates` for the configured codes. The rate there is a multiplier: 1.21 means 21%.
- **VAT return.** `vat_breakdown` of `lightspeed_get_sales_summary` gives turnover excluding VAT and VAT per rate for a
  period. That is the input a bookkeeper needs for the sales side of the periodic return. Run it per month and check
  that `incomplete_days` is empty.
- **Cash rounding.** In Belgium cash totals are rounded to the nearest 5 cents. Lightspeed reports the difference per
  payment as `cash_rounding`, and the summaries add it up as `total_cash_rounding`. Book it separately; it explains
  small differences between turnover and payments.
- **Tips** are reported per payment and are not part of turnover. `total_paid` minus `total_incl_vat` is not the tip
  amount; use `total_tips`.
- **Accounting references.** Tax rates and payment methods can carry an accounting reference set in the back office.
  When they are filled in, use them to map to the PCMN/MAR accounts described in guides/belgium.md (turnover in class
  70, VAT payable on 451, cash and bank in class 5). When they are empty, ask the bookkeeper for the mapping instead
  of guessing.
- **Registered cash register (GKS/SCE, the "witte kassa").** The figures from this API are management figures. The
  certified day and period reports come from the fiscal data module on the POS itself. Do not present a summary from
  this server as the legal Z report.
- **Languages.** Item and group names are in whatever language the restaurant entered: Dutch, French or both.

## Rate limits and pagination

- Lightspeed's documentation states no rate limit (**unverified**: there may still be one). The server retries a 429
  or a 5xx on read requests a few times and then reports the error with the HTTP status and Lightspeed's message.
- `lightspeed_get_sales_summary` and `lightspeed_list_top_items` make one request per business day. A month is about
  30 requests. They refuse more than 62 days in one call; split longer periods or use `lightspeed_get_aggregated_sales`.
- `lightspeed_list_sales` in range mode pages by `next_page_token`. Pass it back as `page_token` with the same `from`
  and `to` to continue. Ranges are limited to 365 days and filter on the closing time of the account.
- Lists report `truncated: true` when more results exist than were returned. Raise `limit` or narrow the filter.

## Gotchas

- **Today is not final.** `data_complete: false` means the business day is still open or not fully synced. Say so when
  you report today's figures.
- **Refunds and voids are separate records.** The summaries add every record with the sign the API gives it, and
  `by_type` shows the count and amount per type. If a total looks off, look at `by_type` first. Whether these plain
  sums equal the back-office day report was not verified; compare one closed day before relying on them.
- **Dates versus instants.** Tools that take a `date` mean a business day. Tools that take `from` and `to` as
  date-times mean real instants and need an offset (`2026-12-01T05:00:00+01:00`). The two do not line up at midnight.
- **Shift period.** `lightspeed_list_shifts` filters on the time of a shift's latest clock-in or clock-out, not on its
  start. A shift that started in the period but was clocked out after `to` is not returned.
- **Scopes.** `lightspeed_list_businesses` shows the granted scopes. Item tools need `items`. Shift and staff tools
  need `staff-api`, which a merchant's own integration may not get; they then answer 403. Do not ask the user to
  enable write tools to fix a 403.
- **No orders, tables, menus or reservations.** Those APIs are for approved partners only. If the user asks to place
  an order or read open tables, say this server cannot do that and why.
- **Lightspeed Payments fees** miss payments made on standalone terminals, and some Order Anywhere transactions.
- **Customer data.** Payments can carry customer details. The tools leave them out unless `include_consumer` is set.
  Only set it when the question needs it.
- **Updating an item replaces it.** Lightspeed requires name, SKU, accounting group and default price on every update.
  Read the item first, keep the values that should not change, and confirm with the user. A new price is live on the
  POS at once.
- **Trial and production are separate.** A client and its tokens work on one environment only.

## Good first questions

- "Which restaurants can you see in Lightspeed?"
- "What was yesterday's turnover, split by VAT rate and by payment method?"
- "Give me turnover per day for last week and point out the best and the worst day."
- "What are the ten best-selling dishes this month, and how much did each bring in?"
- "List yesterday's refunds and voids with the staff member and the reason."
- "How much did we take in cash last week, and what was the cash rounding?"
- "What did Lightspeed Payments charge us in fees in November?"
- "Which items have no cost price, or a cost price above 40% of the selling price?"
