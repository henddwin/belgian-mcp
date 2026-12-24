# Test fixtures

Every file here follows Kiyoh's own documentation, read on 24 December 2026. Names and ids are Kiyoh's placeholders
(`JOUW_LOCATION_ID`, `GROEP_ID`, `REVIEW-ID`, "Voorbeeld BV", "Jan") or plainly fake ones. Nothing comes from a real
account.

Source: "Review Publishing API: reviews en statistieken ophalen" (kiyoh-review-publication-api.pdf, Kiyoh, November
2026) and "Review invite interface, Version 2.2" (KV&Kiyoh_Review_Invite_API_V2.2.pdf), both attached to Kiyoh's
knowledge base pages under https://ekomi01.atlassian.net/wiki/spaces/KB/pages/3130097707/API+Documentation.

* `reviews.json`: copied from the documented sample response of `GET /v1/publication/review/external` (section 2).
* Made by hand from the documented field lists, because the documentation shows no complete sample:
  * `location-statistics.json`: `GET /v1/publication/review/external/location/statistics` (section 4,
    LocationStatisticsExternalDto). The `createReviewUrl` path is invented.
  * `locations-latest.json`: `GET /v1/publication/review/locations/latest` (section 1, LocationStatsUpdateDto),
    shortened. The star field names between `fiveStars` and `oneStars` are written out by hand; the document only
    shows "fiveStars … oneStars".
  * `removed-latest.json`: `GET /v1/publication/review/removed/latest` (section 3, DeletedReviewPublicationDto).
  * `group-statistics.json`: `GET /v1/publication/review/external/group/statistics` (section 5).
  * `group-reviews.json`: `GET /v1/publication/review/external/group` (section 6).
  * `error-unauthorized.json` and `error-invite-placed.json`: the documented error body
    `{httpCode, errorCode, id, detailedError: [{errorCode, message}]}`. `INVITATION_ALREADY_PLACED` and its message
    come from the invite document; `INVALID_TOKEN` is invented.
