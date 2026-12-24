# Fixtures

All fixtures are synthetic. No real customer data, account numbers or statements.

- `synthetic-statement.cod`: a CODA 2 file built field by field from the record layout in the Febelfin CODA standard
  2.6, Annexe I. Names (VOORBEELD BV, KLANT NV) and references are invented. The IBANs are the widely published
  example numbers BE68539007547034 and BE71096123456769; the enterprise number 0123.456.749 is the checksum example
  used in `guides/belgium.md`.
- `catalogue.sample.json`: a three-entry catalogue in the shape of the repo's `catalogue.json`.
- The national register number 42.01.22 051-81 used in the tests is the example printed in the National Register's
  instruction IT000. Other national numbers in the tests are made up to satisfy the checksum.
