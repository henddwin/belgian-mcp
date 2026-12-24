# Cheqroom for agents

What an AI agent must know before using the `cheqroom_*` tools. Sources: Cheqroom's official API documentation on
its public Notion site ([index](https://cheqroom.notion.site/15ba28376bc980278cb3e90801cb0f2e),
[Items](https://cheqroom.notion.site/173a28376bc980aea910ee2a4334e532),
[Reservations & Check-outs](https://cheqroom.notion.site/27ba28376bc9806cb7b8ce47c2788861),
[Users](https://cheqroom.notion.site/253a28376bc980708d66f2294b86641a),
[Basics Requests](https://cheqroom.notion.site/Cheqroom-API-Basics-Requests-170a28376bc9808dacbac66eb4d2b6b4)) and the
[help centre](https://knowledge.cheqroom.com/helpcenter/how-to-managing-api-keys), all read on 24 December 2026.

## The data model in plain words

* **Workspace**: one Cheqroom account. The API key belongs to one user in it and sees what that user may see
  ([help centre](https://knowledge.cheqroom.com/helpcenter/how-to-managing-api-keys)).
* **Item**: one piece of equipment, with `name`, `status`, `brand`, `model`, `category` and `location` (ids),
  `codes` (QR codes), `barcodes`, `kind` (`simple` in the samples) and `quantity`, and `order` (the current check-out,
  or null) ([Items](https://cheqroom.notion.site/173a28376bc980aea910ee2a4334e532)). Statuses listed there:
  `available`, `unavailable`, `await_checkout`, `checkedout`, `empty`, `expired`, `in_custody`,
  `in_custody_with_link`, `in_transit`, `incomplete`, `unknown`, plus the obsolete `maintenance`, `repair`,
  `inspection`.
* **Kit**: a set of items that go out together (`kit.name` on an item).
* **Reservation**: equipment booked for a contact from `fromDate` to `toDate`. When it is converted to a check-out,
  its `order` is filled in ([Basics](https://cheqroom.notion.site/Cheqroom-API-Basics-Requests-170a28376bc9808dacbac66eb4d2b6b4)).
* **Check-out** (the API also says "order"): equipment that is out now, with `started`, `due` and `finished`.
* **Contact** (the API says "customer"): the person or team equipment goes to, with `name`, `email`, `kind`
  (`contact` or `maintenance`), `status` and `barcodes`. A **user** is someone who can log in; the Basics page says role
  changes happen on the user, everything else (name, email, custom fields) on the customer.
* **Custody**: an item can be in someone's custody without a check-out. Find it with
  `cheqroom_search_items` and `list_name: "in_custody"`, `custody: <contact id>`
  ([Users](https://cheqroom.notion.site/253a28376bc980708d66f2294b86641a)).
* **Flags**: workspace-defined markers such as "Broken" or "Missing". A flag with `available: false` makes the item
  unavailable for reservation, check-out and custody ([Items](https://cheqroom.notion.site/173a28376bc980aea910ee2a4334e532)).
* **Custom fields**: keyed by their display name, case-sensitive, under `fields` (for example
  `{"Custom Field": "The field value"}`); filter with `fields__<Field Name>`. They differ per workspace.
* `_fields` decides what comes back. `*` gives the top-level attributes; related records need dotted names such as
  `location.name`, `category.name`, `order.customer.name`, `order.due`, `items.name`, `customer.name`.

## Belgian specifics

Cheqroom is made in Ghent, but nothing in the API is Belgian-specific: no VAT, enterprise numbers or Peppol. Dates are
ISO 8601, in UTC in the samples (`2025-02-03T10:00:00.000Z`); convert to Belgian time (Europe/Brussels) before you
tell the user a due date. `purchasePrice` and `residualValue` exist on items; the currency is not stated in the docs.

## Rate limits

None are documented. The server returns a 429 as an error with the `Retry-After` value when present.

## Gotchas

* Ids in samples look like `KMoP3xysHcA9iVtbLgNrRH`. Resolve names to ids with a search first.
* `category` and `location` on an item are ids. Ask for `category.name,location.name` in `fields` to get names.
* Searches are paged with `limit`/`skip`. Use `next_skip` until it is null before you say "all".
* The check-out path `checkouts` and the bookings list parameter `_listName` are **unverified** (the docs contradict
  each other; see the README). If a check-out call returns 404, say so rather than guessing.
* Sample booking responses in the docs look copied from item samples (**unverified** field set); read the real
  response rather than assuming fields.
* `maintenance`, `repair` and `inspection` are obsolete statuses; do not build logic on them.

## Before you write

`cheqroom_set_item_fields` exists only with `CHEQROOM_ALLOW_WRITE=1`. It changes custom field values on an item,
visible to the whole workspace. Tell the user which item and which values, and get a yes first. Cheqroom rejects
`category`, `location`, `allowOrder`, `allowReserve` and `allowCustody` through this call.

## Good first questions

* "Is the Cheqroom connection working, and which item flags do we use?"
* "Which items are checked out right now, and who has them until when?"
* "What does jan@example.be have in custody?"
* "Which check-outs are overdue?"
* "What is reserved for this week?"
