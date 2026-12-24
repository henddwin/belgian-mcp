# Belgium core: notes for agents

This server answers Belgian reference questions offline. It has no access to any company's data. Read
[guides/belgium.md](../../guides/belgium.md) for the wider background (chart of accounts, VAT rates, Peppol, legal
forms); this file covers how to use these tools well.

## What the numbers mean

* **Enterprise number** (ondernemingsnummer / numéro d'entreprise): 10 digits, starts with 0 or 1, written
  `0123.456.749`. Every company and sole trader has one. The **VAT number** is the same digits with `BE` in front
  (`BE0123456749`). Having an enterprise number does not mean the company is VAT-registered.
* **Establishment unit number**: 10 digits, starts with 2 to 8, written `2.123.456.791`. It identifies a physical
  place (a shop, a site), not the company. You cannot derive the enterprise from it; that link lives in KBO.
* **OGM/VCS** (gestructureerde mededeling / communication structurée): the Belgian payment reference
  `+++123/4567/89012+++`. Ten digits chosen by the creditor plus two check digits. Banks match payments on it, so it
  is the strongest key for linking a bank line to an invoice.
* **Belgian IBAN**: `BE` + 2 check digits + 12 digits. Digits 5 to 7 of the IBAN are the bank code, which maps to a BIC
  in the National Bank's list. Some codes are listed without a BIC (the NBB list shows "N/A", "NAV", "NYA" or "-" there); the tool
  returns `bic: null` for those rather than guessing.
* **National register number** (rijksregisternummer): 11 digits, `yy.MM.dd-ccc.ss`. Bis numbers (for people not in
  the National Register) add 20 or 40 to the month. It is personal data: only check it when the user has a reason,
  and do not repeat it back in your answer. The birth date and sex the tool returns are what the number encodes; the
  CBSS says the real birth date cannot be derived from it, so do not present them as facts about the person.

## CODA in plain words

A CODA file is the bank's daily statement of one account in fixed 128-character records:

* `0` header (bank, creation date, account holder's enterprise number), `1` old balance, `2.1`-`2.3` one movement
  (amount, dates, transaction code, communication, counterparty), `3.1`-`3.3` extra information about the movement
  before it, `8` new balance, `4` free text from the bank, `9` trailer with record count and debit/credit totals.
* One physical file can hold several statements (several accounts or days). The tool returns them as a list.
* Amounts come back signed: credits positive, debits negative, in the account currency.
* The transaction code has four parts: type (simple amount, total, or detail of a total), family (`01` SEPA credit
  transfer, `05` direct debit, `04` cards, `35` closing/interest and costs, ...), transaction and category.
* When a bank sends a total with its details (globalisation), the details have the same sequence number and a higher
  detail number. Only detail `0000` lines count toward the trailer totals. Do not add details and totals together.
* `checks` tells you whether the record count, the debit and credit totals and the balance add up. When one is
  `false`, say so; the file may be incomplete or edited.
* The OGM of an incoming transfer is in `communication.ogm` (structured type 101 or 102). `valid: false` there means the
  payer typed a wrong reference.

## Good first questions

* "Is BE 0123.456.749 a valid VAT number?" → `belgium_validate_vat_number`.
* "Make a payment reference for invoice 2027-0042." → `belgium_generate_ogm` with base `20270042`.
* "Which bank is BE71 0961 2345 6769, and what is the BIC?" → `belgium_validate_iban`.
* "Here is today's CODA file; which incoming payments carry an OGM?" → `belgium_parse_coda`, then filter movements
  with `amount > 0` and `communication.ogm`.
* "Which days is the office closed in 2027?" → `belgium_list_public_holidays`.
* "Is 2070 in Flanders or Wallonia, and which province?" → `belgium_get_postcode` (it is East Flanders since the 2025
  merger into Beveren-Kruibeke-Zwijndrecht; the bundled bpost list reflects that).
* "Which MCP server do I need for our Exact Online books?" → `belgium_search_software`, then `belgium_get_software`.

## Gotchas

* A valid checksum is not proof of existence. Use the KBO server or guide to see whether a company is active, and VIES
  for VAT registration.
* Postcode data comes from bpost's Dutch-language list. Places and municipalities carry their local name (`Liège`,
  `Mons`, `Gent`); only the province column is in Dutch, and the tool adds the English province name next to it.
* Some postcodes belong to organisations or services and have no province (for example `0612` Sinterklaas and the
  Brussels institution codes). The tool returns `province: null` and `region: null` for those unless bpost lists them
  under Brussels.
* Public holidays are the ten legal holidays listed by FPS Employment. Community and regional holidays are not
  included. If a holiday falls on a Sunday or a
  usual day off, the employer sets a replacement day; the tool flags Sundays only.
* The library directory is a snapshot taken at build time. If an entry seems missing, the repo may have added it since.
