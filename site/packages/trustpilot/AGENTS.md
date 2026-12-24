# Trustpilot for agents

What an AI agent must know before using the `trustpilot_*` tools. Sources: the
[Trustpilot developer documentation](https://developers.trustpilot.com), checked on 24 December 2026. Anything marked
**unverified** was not confirmed on a primary source.

## The data model in plain words

* **Business unit**: one company's Trustpilot profile, usually one website domain. Its id is the `business_unit_id`
  every tool takes; `trustpilot_find_business_unit` turns a domain into that id
  ([Business Units API (public)](https://developers.trustpilot.com/business-units-api-(public)/)).
* **Score**: `score.trustScore` (for example 4.6) and `score.stars` (the star rating, for example 4.5 next to a TrustScore of 4.6 in the documented sample) are
  different numbers. `numberOfReviews.total` counts all reviews; `usedForTrustScoreCalculation` counts only those in the
  TrustScore. Quote the TrustScore when asked for "the score".
* **Service review**: what a customer wrote about the company: 1 to 5 `stars`, `title`, `text`, `language`,
  `createdAt`, `experiencedAt`, `isVerified`, and the company's reply in `companyReply`
  ([Service Reviews API](https://developers.trustpilot.com/service-reviews-api)).
* **Private review data**: the same review plus `status` ("active" or "reported"), `referenceId` (what the shop sent
  with the invitation, often an order number), `referralEmail` (the customer's e-mail), `source` and `tags`. Only with
  the API secret ([Business Units API](https://developers.trustpilot.com/business-units-api)).
* **Invitation**: a request to a customer to write a review, sent by Trustpilot by e-mail or as a unique link, using a
  template ([Invitation API](https://developers.trustpilot.com/invitation-api)).

## Belgian specifics

* Trustpilot does not store enterprise or VAT numbers. Match a Belgian company by its website domain, then check the
  company itself with the KBO server if you need the legal entity ([guides/belgium.md](../../guides/belgium.md)).
* A Belgian shop often runs one business unit per domain (`.be`, `.nl`, `.fr`). Ask which domain, or look up each.
* Reviews come in nl, fr, de and en; filter with `language`. Locales for links and invitations look like `nl-BE` or
  `fr-BE`.
* `country` on a business unit and in search is a two-letter code (`BE`, `NL`).
* Belgian and Dutch shops often also collect reviews on Kiyoh, whose scores are on a different scale; do not mix the two numbers.

## Rate limits

Trustpilot recommends at most 833 calls per 5 minutes and 10,000 calls per hour, and asks you to reuse tokens and
cache data ([rate limiting](https://developers.trustpilot.com/rate-limiting)). Calls also count against the yearly
API module tier ([API module overview](https://developers.trustpilot.com/api-module-overview)). On a 429 the tool
returns the error; wait before trying again.

## Gotchas

* The API is a paid add-on (or part of Enterprise). A 401 or 403 on a key that looks right can mean the plan has no API
  module.
* Public tools do not show customer e-mails or order ids; the private ones do. Do not paste those into places the user
  did not ask for.
* Paging: pass `page` and stop when a page comes back with fewer reviews than `per_page` (or empty). The list tools
  report `returned`; they do not report a total. For the total, use `trustpilot_get_business_unit`.
* `startDateTime` / `endDateTime` without a time mean 00:00:00 ([Business Units API](https://developers.trustpilot.com/business-units-api)).
* `stars`, `language` and `orderBy` take one value each here; how Trustpilot takes several is **unverified**.
* The public reviews endpoint has an `includeReportedReviews` switch that this server does not send, so reported reviews
  may be missing from `trustpilot_list_reviews` (**unverified** what Trustpilot's default is); use the private list with
  `reported: true` to see them.

## Before you write

Write tools exist only with `TRUSTPILOT_ALLOW_WRITE=1`. Before calling one, tell the user exactly what will happen and
get a yes.

* `trustpilot_reply_to_review`: publishes a public reply under the review, visible to everyone on the profile, in the
  name of a business user. Show the exact text first.
* `trustpilot_create_invitation_link`: creates a unique review link for one customer. Nothing is mailed, but it counts
  against the invitation allowance.
* `trustpilot_send_email_invitation`: Trustpilot mails a real customer an invitation, now or at the preferred send
  time. It counts against the invitation allowance and needs an Admin or Manager user id. Do not send to customers who
  did not buy, and never offer anything in exchange for a review.

## Good first questions

* "Is the Trustpilot connection working?"
* "What is the TrustScore of example.be, and how many reviews per star?"
* "Show the 1- and 2-star reviews from this month that we have not replied to."
* "Which order is review X about?" (private: reference id)
* "Give me the nl-BE link where customers can write a review."
