# Test fixtures

* `openapi-operations.json`: the operations (method, path, query parameter names, request body schema, response codes)
  and the property names of every schema, extracted from Combell's public OpenAPI file
  `https://api.combell.com/v2/documentation/swagger-v2.json` (fetched 2026-12-15). Every request the tests make is
  checked against it, so a misspelled path, query parameter or body field fails the build.
* `responses.json`: hand-made, fictional answers in the shape of those schemas (`example.be`, `voorbeeld.be`,
  documentation IP ranges). The tests check that every field in them exists in the matching schema.

No fixture comes from a real Combell account. The API key in the signing test is the sample key printed in the
illustration of Combell's authentication chapter.
