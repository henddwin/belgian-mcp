# Test fixtures

Every list and person file here is a sample response copied unchanged from the official Protime OpenAPI document
(https://documentation.myprotime.eu/protimeapi/swagger/swagger.json, "Public Protime API v1", downloaded and read on
24 December 2026): the `example` of the 200 response of each endpoint. Names, e-mail addresses, IBANs and numbers are
Protime's own placeholders. Nothing comes from a real tenant.

| File | Endpoint |
| --- | --- |
| `people.json` | `GET /people` |
| `person.json` | `GET /people/{personReference}` |
| `departments.json` | `GET /departments` |
| `clockings.json` | `GET /clockings` |
| `absences.json` | `GET /absences` |
| `absence-definitions.json` | `GET /absence-definitions` |
| `calculated-totals.json` | `GET /calculated-totals` |
| `assignments.json` | `GET /assignments` |
| `validation-requests.json` | `GET /hours-to-validate-requests` |
| `contracts.json` | `GET /contracts` |
| `shift-definitions.json` | `GET /shift-definitions` |

Copied from the documentation pages (same date):

* `token.json`: the token response of "Your First API Call" (tutorial).
* `error-invalid-scope.json`: the `invalid_scope` answer on Reference > Authentication.
* `error-not-found.json`: the NotFound example on Reference > Responses.
* `error-bad-request.json`: the controller validation error example on Reference > Responses.

Made by hand in the tests: 401, 403 and 429 bodies in the documented `{error: {code, message}}` shape, and a 200
answer without a `value` list.
