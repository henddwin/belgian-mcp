# Test fixtures

Every file is a sample response from Cheqroom's official API documentation (the public Notion site linked from the
Cheqroom help centre), read on 24 December 2026. The samples on those pages end objects with `...` to show that more
attributes exist; those elisions are removed here so the files are valid JSON. Ids, names and addresses are Cheqroom's
own placeholders. Nothing comes from a real account.

* `item.json`: "Read an Item" sample response, [Managing Items](https://cheqroom.notion.site/173a28376bc980aea910ee2a4334e532).
* `items-search.json`: "Search for Items" sample response, same page.
* `items-in-custody.json`: "Item in Custody" sample response, [Managing Users](https://cheqroom.notion.site/253a28376bc980708d66f2294b86641a). Its `fields` object held only `...`, so it is empty here.
* `me-item-flags.json`: "Looking up a Flag ID" response example (`users/call/me?_fields=group.itemFlags`), Managing Items. The `"..."` values for colour and description are kept as the strings the page shows.
* `booking.json`: "Get a Booking" response example, [Managing Reservations & Check-outs](https://cheqroom.notion.site/27ba28376bc9806cb7b8ce47c2788861). The page uses the same sample for reservations and check-outs, and it carries item attributes (brand, model, status "available"), so it looks copied from the item sample.
* `bookings-search.json`: "Search for Bookings" sample response, same page.
* `contacts-search.json`: "Find a User" response example (`customers/search`), Managing Users. Its `fields` object held only `...`; one made-up custom field `"Custom Field"` was added, in the form the item samples use.
* `contact.json`: "Read an User" sample response, Managing Users. The page shows `"_id": "This is the customer-id"`; the id from the "Find a User" sample is used instead so it passes the id pattern, and the same made-up custom field was added.
* `error-422.json`: the "Error Responses" body shown on the Items, Bookings and Users pages.
