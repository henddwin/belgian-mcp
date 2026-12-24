# Test fixtures

* `openapi-operations.json`: every operation in Strobbo's public OpenAPI document (`owr-public-services` 1.104.0,
  embedded in https://services.strobbo.com/api/documentation, read 2026-12-24) with its path, query, required and
  request-body field names. Every request in the tests is checked against it, so a misspelled parameter or an
  undocumented endpoint fails the build.
* `synthetic.json`: hand-made, fictional answers in the shapes that OpenAPI document gives. The national register
  numbers in it are made-up test values, the bank account is all zeros, the e-mail domain is `example.test`.

No fixture comes from a real Strobbo account.
