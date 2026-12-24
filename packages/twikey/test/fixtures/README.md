# Test fixtures

Every file is a sample response from the official Twikey API reference at https://www.twikey.com/api/
(read 2026-12-15), shortened where the documented sample was long. Names, IBANs and ids are the placeholders
Twikey prints in its documentation.

Three files are hand-made in the documented shape because the reference shows no complete sample:

* `collect-query.json`: the second batch was completed with made-up numbers.
* `mandate-feed.json`: the amendment message was shortened and given the documented reason `uncollectable|user`.
* `error-no-contract.json`: the documented error body shape `{code, message, extra}` with the documented code
  `err_no_contract`.

No fixture comes from a real Twikey account.
