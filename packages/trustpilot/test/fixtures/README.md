# Test fixtures

Sample responses from the official Trustpilot developer documentation, read on 24 December 2026, shortened where the
sample was long. Ids are the documentation's own placeholder (`507f191e810c19729de860ea`). Nothing comes from a real
account.

* `business-unit.json`: the sample of "Get public business unit" and "Find a business unit"
  (https://developers.trustpilot.com/business-units-api-(public)/), unchanged apart from one shortened `links` entry.
* `search.json`: the shape of "Search business units" (https://developers.trustpilot.com/business-units-api). The page
  lists the fields; the values are the documentation's placeholders.
* `profileinfo.json`: made by hand in the field shape of "Get business unit profile" on the same page; the company,
  address and contact values are plainly fake.
* `web-links.json`: the sample of "Get web links" on the same page.
* `review.json`: the abridged sample of "Get a review" (https://developers.trustpilot.com/service-reviews-api), with
  `createdAt` and the consumer name filled in by hand.
* `reviews.json`: made by hand: `review.json` wrapped in the documented `{reviews: [...]}` list shape.
* `private-review.json` and `private-reviews.json`: made by hand: `review.json` plus the documented private fields
  (`status`, `referenceId`, `referralEmail` with the documentation's own sample values, `source`, `tags`).
* `templates.json`: the sample of "Get list of invitation templates" (https://developers.trustpilot.com/invitation-api).
* `invitation-link.json`: the sample response of "Generate service review invitation link" on the same page.
* `token.json`: the sample response of the client credentials grant
  (https://developers.trustpilot.com/grant-type-client-credentials/).
