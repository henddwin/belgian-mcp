# Test fixtures

* `<Method>.xml`: SOAP responses as documented by Yuki, taken from the test suite of
  [dedene/yuki-cli](https://github.com/dedene/yuki-cli) (MIT, Peter Dedene). Some IDs there are masked with `xxxx`;
  a few personal names were replaced with placeholders.
* `synthetic-*.xml`: hand-made, fictional data in the same shape as the documented responses.
* `recorded-fault-*.xml`: fault answers from `https://api.yukiworks.be/ws/Accounting.asmx` to a dummy key and a
  dummy session. They contain no account data.
* `wsdl-operations.json`: operation and parameter names from the public Belgian WSDLs
  (`https://api.yukiworks.be/ws/<Service>.asmx?WSDL`, fetched 2026-11-15). Every request in the tests is checked
  against it, so a misspelled parameter fails the build.

No fixture comes from a real company's Yuki administration.
