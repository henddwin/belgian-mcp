# Test fixtures

TEMPLATE: in a real package, every file here is a sample response copied from the vendor's official API reference
(say which page and on which date), shortened where the sample was long. A file you had to make by hand, because the
reference shows no complete sample, is listed here with what you made up. Names, IBANs, VAT numbers and ids are the
vendor's own placeholders or plainly fake ones. Nothing comes from a real account.

In this template every file is made up, because the Example API does not exist:

* `status.json`: the answer of `GET /v1/status`.
* `items.json`: one page of `GET /v1/items`.
* `item-create.json`: the answer of `POST /v1/items`.
* `error-unauthorized.json`: the error body shape `{error: {code, message}}`.
