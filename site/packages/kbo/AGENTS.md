# KBO Open Data for agents

What an AI agent should know before using the `kbo_*` tools. Everything here is read-only and local: the server
reads a snapshot of the official KBO/BCE Open Data files that the operator downloaded. Facts below come from the
[Cookbook KBO Open Data R018.00](https://economie.fgov.be/sites/default/files/Files/Entreprises/BCE/Cookbook-BCE-Open-Data.pdf)
and the [licence](https://economie.fgov.be/sites/default/files/Files/Entreprises/BCE/Licence-BCE-Open-Data-Conditions-d-utilisation.pdf).

## The data model in plain words

* **Enterprise** (registered entity, `0123.456.749`): a legal person or a natural person (sole trader). One row in
  `enterprise.csv` with status, juridical situation, type (legal or natural person), legal form and start date.
  "Legal person" is meant broadly: organisations without legal personality are in it too (cookbook 2.3).
* **Establishment unit** (`9.999.999.999` notation, also ten digits): a place where the enterprise works, such as a
  shop, office or workshop. It has its own number, start date, address, sometimes a commercial name, its own
  activities and contact data, and points to its enterprise.
* **Branch** of a foreign entity: a Belgian branch of a company registered abroad. Its id in `branch.csv` is not an
  official number and cannot be used in other KBO search products (cookbook 1.5.1).
* **Denominations**: every entity has a name; there can also be commercial names and abbreviations, in Dutch,
  French or German. When a legal name exists in several languages, `name` is the one in the requested language. For a natural person the name is the person's last and first name
  ([catalogue](https://economie.fgov.be/sites/default/files/Files/Entreprises/BCE/Catalogue-des-donnees-reutilisables-BCE-opendata.pdf)).
* **Addresses**: a legal person has its registered office (and a branch address where relevant). A natural person
  has **no** address at enterprise level; only the addresses of its establishment units are published
  (cookbook 2.6). So for a sole trader, call `kbo_list_establishments` to find where they work.
* **Activities**: NACE-BEL codes per enterprise and per establishment unit, in version 2003, 2008 or 2025, each
  classified as main, secondary or auxiliary activity, with an activity group (cookbook 2.8). An entity can have
  codes in more than one version; `kbo_list_activities` shows the newest version present unless you ask for `all`.
* **Contact data**: phone, e-mail and web address per enterprise or establishment unit (cookbook 2.7). Many
  entities may have none; an empty list is a normal answer.
* **Codes**: every code column has a description in `code.csv`, always in Dutch and French, sometimes German, no
  English yet (cookbook 2.2). The FPS Economy publishes the code tables separately too
  ([tables of codes](https://economie.fgov.be/en/themes/enterprises/crossroads-bank-enterprises/services-administrations/tables-codes)). The tools return `{ code, description }`; use `kbo_search_codes` to look up a code
  or to find the NACE or legal-form code for a word.

## What is not in the file

* **Stopped enterprises and history.** The file holds only active entities and their active data, without
  history (cookbook 1.4). A number that is not found may be stopped, mistyped, or registered after the snapshot
  date. The file cannot tell which; say so, and point the user to the
  [public search](https://kbopub.economie.fgov.be/kbopub/) to check one number by hand.
* **Directors, VAT registration status, annual accounts, capital, employees.** Not in the Open Data catalogue.
  Being in KBO does not prove a company is VAT registered.
* **Live changes.** The data is as old as the snapshot. Check `kbo_get_dataset_info` first and mention the
  snapshot date in your answer.

## Belgian specifics

* **Enterprise number = VAT number without `BE`.** `BE0123456749`, `0123.456.749` and `123456749` (old nine-digit
  notation) are the same number. All tools accept any of these. The FPS Economy writes the format as
  `(0|1)ddd.ddd.ddd`, so new numbers can start with 1
  ([format explanation](https://economie.fgov.be/sites/default/files/Files/Entreprises/CBE/Format-identification-numbers-explanation.pdf)).
* **Check digits.** The last two digits equal 97 minus (the first eight digits mod 97). `kbo_validate_number`
  separates a typing error (`checksumValid: false`) from a valid number that is not in the file.
* **Establishment numbers** have ten digits too, but a different notation (cookbook 2.4). A document that shows
  `9.999.999.999` is about an establishment unit; use `kbo_get_establishment`. Whether establishment numbers use the
  same mod-97 check is **unverified** (not found on an official source); `checksumValid` for them is a hint, not proof.
* **Languages.** Street and municipality names exist in Dutch and French. With `language: "fr"` you get French
  names where they exist.
* **Juridical situation vs status.** Status in this file is always "active". The juridical situation is what tells
  you about bankruptcy, liquidation and similar procedures; read its description.
* **Legal forms.** `juridicalFormCAC` is the legal form to read while the company has not yet adapted its articles
  to the Code of Companies and Associations (cookbook 2.3). When it is present, prefer it over `juridicalForm`.

## Rules from the licence that bind you

* Always give the **source and the snapshot date** with the data you report (licence art. 2.8). Every answer has
  a `source` block for this.
* Do not alter the data or change its meaning (art. 2.7). Quote names and addresses as they are.
* **No direct marketing with personal data**, and everything about a natural-person entity is personal data
  (art. 2.2). If the user wants a mailing list, call list or lead list that includes sole traders
  (`naturalPerson: true`), decline that part and explain why.

## Speed and limits

* No rate limits: everything is local.
* The first call that needs a file builds an index of it, which can take a while on the full extract; later calls
  are fast. `kbo_get_dataset_info` shows which files are indexed.
* `kbo_check_enterprises` takes up to 500 numbers per call; split longer lists.
* `kbo_search_enterprises` needs every word of the query in the name (accents and case ignored). Short or common
  words return many matches; add a word or a zip code when `moreMatchesExist` is true.

## Good first questions

* "Which snapshot of the KBO file are you using?" (`kbo_get_dataset_info`)
* "Is BE0123.456.749 a valid, active company? What is its legal name, legal form and registered address?"
* "Find the enterprise number of 'Bakkerij Janssens' in 9000 Gent."
* "Which of these customer VAT numbers are not in the register any more, and which are typing errors?"
* "Which NACE code is the main activity of this supplier, and what does it mean?"
* "Where are the establishment units of this sole trader?"
* "Which of my customers are in bankruptcy or liquidation according to their juridical situation?"
