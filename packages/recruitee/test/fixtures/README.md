# Test fixtures

Sample responses copied from the official Recruitee API reference at https://docs.recruitee.com (read 24 December
2026), shortened where long. Names and ids are the vendor's own placeholders. Nothing comes from a real account.

* `departments.json`: the 200 sample of `GET /c/{company_id}/departments`
  ([reference](https://docs.recruitee.com/reference/departments-get)), unchanged.
* `locations.json`: the "OK - no translations" sample of `GET /c/{company_id}/locations`
  ([reference](https://docs.recruitee.com/reference/locations)), unchanged.
* `offer.json`: the 200 sample of `GET /c/{company_id}/offers/{id}`
  ([reference](https://docs.recruitee.com/reference/offersid-get)), shortened: most fields and all but one pipeline
  stage removed.
* `candidates.json`: the 200 sample of `GET /c/{company_id}/search/new/candidates`
  ([reference](https://docs.recruitee.com/reference/searchnewcandidates)), shortened. The sample's email address was
  replaced by `stephanie.wood@example.com`.
* `candidate-create.json`: the 201 sample of `POST /c/{company_id}/candidates`
  ([reference](https://docs.recruitee.com/reference/candidates-post)), shortened (the `fields` array removed).
* `error-unauthorized.json`: the 401 sample of the `/offers` reference page
  ([reference](https://docs.recruitee.com/reference/offers-get)).
* `error-validation.json`: the 422 sample of the `/candidates` reference page.

Made by hand:

* `offers.json`. The reference page for the new `GET /c/{company_id}/offers` shows no response sample. This file
  follows the field list and the `meta` block in Tellent's "/offers refactor and rate limiting" document
  (https://www.tellent.com/hubfs/API%20Changes_Offers%20and%20Rate%20Limiting.pdf), with the counter fields that
  `include[]=counters` adds. The values (title, dates, counts, `experience`, the `example.test` mailbox) are made up.
