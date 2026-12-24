# Test fixtures

* `swagger-operations.json`: every operation (method, path, query parameter names) and the `SearchInput` body fields
  from the published Swagger description at `https://codex.opendata.api.vlaanderen.be/swagger/docs/v1`, fetched
  2026-12-24. Every request in the tests is checked against it, so a misspelled path or parameter fails the build.
* All other files are hand-made, fictional data in the shape of the documented response models (and of public
  answers observed on 2026-12-24). Ids are in the 9,000,000 range and titles are invented ("Voorbeeldcodex").
* `error-*.json`: the two error body shapes the API returns: a bare JSON string (404) and `{"Message": ...}` (400).
