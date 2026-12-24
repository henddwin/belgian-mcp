# Kiyoh for agents

What an AI agent must know before using the `kiyoh_*` tools. Sources: Kiyoh's "Review Publishing API: reviews en
statistieken ophalen" (November 2026) and "Review invite interface, Version 2.2", both attached to Kiyoh's knowledge base
under [API Documentation](https://ekomi01.atlassian.net/wiki/spaces/KB/pages/3130097707/API+Documentation), read on 24
December 2026.

## The data model in plain words

* **Platform**: Kiyoh (`www.kiyoh.com`, tenant 98) or its sister Klantenvertellen (`www.klantenvertellen.nl`, tenant
  99). Same API on both; the token belongs to one of them.
* **Location**: one shop or branch, identified by `locationId` (the account id). It has an average score
  (`averageRating`), `numberReviews`, a recommendation percentage, last-12-month figures, a public review page
  (`viewReviewUrl`) and a page where customers write a review (`createReviewUrl`).
* **Location group**: several locations under one brand, with its own figures (`locationGroupId`). Only tokens linked to
  a group can read it; others get 401 `INVALID_GROUP_LOCATION_FOR_API_KEY`.
* **Review**: `reviewId`, `reviewAuthor` (a name as the reviewer entered it), `city`, total `rating`, the answers per
  question in `reviewContent`, the shop's reply in `reviewComments`, `reviewLanguage`, `referenceCode` (the `ref_code`
  sent with the invite, often an order number), `dateSince` (created) and `updatedSince`.
* **reviewContent**: one entry per question. `questionGroup` says which question it is (`DEFAULT_OVERALL` the total
  score, `DEFAULT_ONELINER` the headline, `DEFAULT_OPINION` the text, `DEFAULT_RECOMMEND` would recommend, `CUSTOM`
  and others). The answer is always a string in `rating`, also for text answers.

## Belgian specifics

* Belgian shops write and receive reviews in Dutch and French (and some German and English). `reviewLanguage` says
  which; `locale` only changes the language of the question texts, not the review text.
* Location addresses use `postCode` and `country`; a Belgian postcode is four digits.
* Kiyoh holds no VAT or enterprise numbers. To tie a review to an invoice or order, use `referenceCode`, if the shop
  sent the order number as `ref_code` with the invite. For who the shop is, see
  [guides/belgium.md](../../guides/belgium.md) and the KBO server.

## Rate limits

No numeric limit is documented. Kiyoh asks callers to cache the data and refresh it at a quiet moment, and not to
retry endlessly when the API is down. The tools return Kiyoh's error as it is.

## Gotchas

* Scores are on a 1 to 10 scale, not 5 stars. `averageRating` is a decimal.
* `orderBy` only takes `CREATE_DATE` or `RATING`; there is no sort by update date.
* Pages start at 0 (`page` / `pageNumber`) and hold at most 250 reviews. `next_page` is a guess from a full page: if
  the next page comes back empty, you have everything.
* `kiyoh_list_updated_locations` needs `date_since` or `updated_since`, otherwise Kiyoh answers 400 `INVALID_DATE`. A
  very old date can be refused with `DATE_OUT_OF_RANGE`.
* Dates go in as `YYYY-MM-DD` or `YYYY-MM-DDTHH:mm:ss.SSSZ`. Dates come back with a time zone offset.
* Removed reviews disappear from the lists; use `kiyoh_list_removed_reviews` to know which ones went.
* Non-public reviews only appear with `include_non_public: true`, and never for a limited token.
* The `email` field on a review may be missing (**unverified** whether it is ever filled here). Do not expect it.

## Before you write

`kiyoh_send_review_invite` exists only with `KIYOH_ALLOW_WRITE=1`. It schedules a real e-mail from Kiyoh to a
customer, now (`delay_days: 0`) or after some days. It cannot be recalled through this server. Kiyoh refuses a second
invite to the same address within 30 days (`INVITATION_ALREADY_PLACED`). Before calling it, tell the user the address,
the timing and the language, and get a yes. Never invite a list of customers without explicit approval of that list.

## Good first questions

* "What is our Kiyoh score, and how did the last 12 months compare?"
* "Show the lowest-rated reviews of the last month and whether we replied."
* "Which reviews were removed since 1 December?"
* "Across all our branches, which location scores lowest?"
