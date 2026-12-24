# Test fixtures

* `openapi-operations.json`: method, path, query and header parameters, request body properties and the documented
  daily call limit of every operation this server uses, extracted from the vendor's OpenAPI document at
  `https://service.inaras.be/octopus-rest-api/v1/openapi.json` (fetched 2026-12-15). Every request the tests make is
  checked against it, so a misspelled path, parameter or body field fails the build. `_schemas` holds the property
  names of the response schemas the fixtures follow.
* `<operationId>.json`: hand-made, fictional answers in the shape of the response schema of that operation.
  Company names, VAT numbers, IBANs and amounts are invented.
* `recorded-error-sample.json`: the body `GET /error?errorCode=1` returns (the vendor's public sample error, HTTP 400).
* `recorded-error-401.json`: the body `GET /dossiers` returns for a dummy token (HTTP 401). No account data.
* `synthetic-error-*.json`: fictional errors in the documented `ErrorResult` shape. `synthetic-error-manual-shape.json`
  is the example body from the manual's "API Error Handling" page, which uses other field names.

No fixture comes from a real Octopus dossier.
