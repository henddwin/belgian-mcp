# Test fixtures

Every file here is a sample response copied unchanged from the official Shiftbase OpenAPI document
(`openapi/reference/shiftbase-core.json` in the Stoplight project behind https://developer.shiftbase.com, downloaded
and read on 24 December 2026). Names, e-mail addresses, ids and addresses are Shiftbase's own placeholders. Nothing
comes from a real account.

| File | Endpoint and sample |
| --- | --- |
| `account.json` | `GET /accounts`, 200 "Example 1" |
| `departments.json` | `GET /departments`, 200 "List departments" |
| `users.json` | `GET /users`, 200 "example" |
| `user.json` | `GET /users/{identifier}`, 200 "example" |
| `rosters.json` | `GET /rosters`, 200 "example" |
| `open-shifts.json` | `GET /open_shifts`, 200 "example of list of open shifts" |
| `timesheets.json` | `GET /timesheets`, 200 "example" |
| `clocked-in.json` | `GET /timesheets/clock`, 200 sample |
| `absentees.json` | `GET /absentees`, 200 "example" |
| `absence-types.json` | `GET /absentee_options`, 200 "Example" |
| `absence-review.json` | `GET /absentees/{id}/review`, 200 "Mixed example" |
| `contracts.json` | `GET /contracts`, 200 "Example" |
| `error-forbidden.json` | `GET /users/{identifier}`, 403 sample |
| `error-not-found.json` | `GET /users/{identifier}`, 404 sample |

The tests make two bodies by hand inline: a 429 answer with an empty body and a `Retry-After` header (the reference
documents the header, not a body), and a 200 answer whose `meta.status` is `error`.
