# Test fixtures

`data/` is a small, fully synthetic KBO Open Data extract in the format of the
[Cookbook KBO Open Data R018.00](https://economie.fgov.be/sites/default/files/Files/Entreprises/BCE/Cookbook-BCE-Open-Data.pdf):
same file names, column names, quoting and dd-mm-yyyy dates.

* Enterprise numbers use the prefixes `0100` and `0123`, chosen to look unlike assigned numbers, and have valid
  check digits. Establishment and branch numbers start with `9`. On 24 December 2026 each of `0100.000.169`, `0100.000.268`, `0100.000.367`, `0100.000.466` and `0123.456.749` returned "No entity data found" in the [CBE Public Search](https://kbopub.economie.fgov.be/kbopub/), which also covers discontinued entities. Treat them as fictitious all the same.
* Names, streets, phone numbers and `.example` addresses are invented.
* Codes with the format the cookbook gives (`XXX`, `X`, `XX`) use the code values and descriptions of the FPS Economy
  [tables of codes](https://economie.fgov.be/en/themes/enterprises/crossroads-bank-enterprises/services-administrations/tables-codes)
  (checked 24 December 2026): TypeOfEnterprise `1`/`2`, TypeOfDenomination `001`-`003`, Language `1`/`2`, Status `AC`,
  JuridicalSituation `000`/`050`, JuridicalForm `014`/`610`/`030`, ActivityGroup `001`/`006`. Those tables are the
  CBE code tables, not a real `code.csv`, so the exact wording in a real extract may differ.
* `TypeOfAddress`, `EntityContact`, `ContactType` and `Classification` values (`REGO`, `BAET`, `ABBR`, `ENT`, `EST`,
  `TEL`, `EMAIL`, `WEB`, `MAIN`, `SECO`) are illustrative only. The cookbook gives a four-, three- or five-character
  format for them while the CBE code tables use other codes (for example `001`/`002`/`003` for address types), so the
  real Open Data values are **unverified**. The server never hard-codes them: it reads every description from
  `code.csv`, so the real file's codes work the same.
* `contact.csv` is deliberately not sorted by entity number, to test rows of one entity that are not adjacent.
