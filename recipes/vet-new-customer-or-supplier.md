# Vet a new customer or supplier

**Question:** "We got an order from BE 0123.456.749 for 40,000 euro on 60 days. Is this company real, active, and
safe to give credit? Can we invoice it over Peppol?"

## Servers and why

| Server | Why |
|---|---|
| [belgium](../packages/belgium/AGENTS.md) | Check the number offline and get the official notation. |
| [kbo](../packages/kbo/AGENTS.md) | Does the enterprise exist, is it active, legal form, address, activities. Free. |
| [nbb-cbso](../packages/nbb-cbso/AGENTS.md) | Filed annual accounts: equity, debts, result, staff. Free. |
| [companyweb](../packages/companyweb/AGENTS.md) | Score, advised credit limit, payment behaviour, RSZ summonses, bankruptcy. Paid, per contract. |
| [Peppol guide](../guides/peppol.md) + [banqup](../packages/banqup/AGENTS.md) or `companyweb_get_einvoicing_identifiers` | Can it receive e-invoices. See [can this customer receive Peppol](peppol-ready-customer.md). |

## Steps

1. `belgium_validate_vat_number` with `vat_number: "BE 0123.456.749"`. A failed checksum is a typing error: stop and
   ask for the right number.
2. `kbo_get_dataset_info`. Note the snapshot date; you must quote it.
3. `kbo_get_enterprise` with `number: "0123456749"` and `include: ["activities", "establishments"]`. Read the legal
   name, legal form (`juridicalFormCAC` first if present), juridical situation, start date and registered address.
   Not found: the company may be stopped, mistyped or newer than the snapshot. Say that, and point to
   <https://kbopub.economie.fgov.be/kbopub/>.
4. `nbb_cbso_get_figure_history` with `enterprise_number` and `years: 5`. If figures are all `null`, call
   `nbb_cbso_list_filings` and offer `nbb_cbso_get_filing_pdf` (PDF-only or pre-2022 filings have no JSON).
5. `nbb_cbso_list_administrators` with `enterprise_number` for who signs for the company.
6. If the user has Companyweb: `companyweb_list_available_sections` once, then `companyweb_get_financial_health` with
   `vat_number`. That one lookup is cached, so `companyweb_list_directors` and `companyweb_get_group_structure` for
   the same number cost nothing extra.
7. For a supplier that will be paid to a bank account: `belgium_validate_iban` on the IBAN from their invoice, and
   compare the bank with what Companyweb or your own records hold. A changed IBAN by e-mail is the classic fraud.

## Joining the data

- The key is the **10-digit enterprise number** (`0123456749`). The VAT number is the same digits with `BE`. Every
  tool above accepts either; normalise before comparing with your own CRM or ledger.
- An establishment unit number (`2.xxx.xxx.xxx`) is a site, not the company. Use `kbo_get_establishment` to find the
  enterprise it belongs to.
- NBB `fiscal year` is the calendar year in which the exercise ended.

## Belgian gotchas

- Being in KBO does not prove VAT registration. For that, check VIES (not wrapped here) or the VAT number on a
  recent invoice.
- KBO Open Data holds only active entities. The juridical situation, not the status, tells you about bankruptcy,
  dissolution or judicial reorganisation (WCO/PRJ).
- Small companies file abbreviated or micro accounts: `turnover` is often `null` while `grossMargin` is filled. Say
  "turnover not disclosed", never "no revenue".
- The newest exercise is usually not filed yet (7 months after year end at the latest). Say which year the figures cover.
- Negative equity, unpaid RSZ contributions (summonses) and a recent change of all directors are the strongest
  warnings. Companyweb's score and credit limit are its opinion; quote them as such.
- A sole trader (natural person) has no address at enterprise level in KBO and files no annual accounts. Everything
  about it is personal data: no marketing use (KBO licence art. 2.2).

## What to show

A short verdict first ("active BV since 2014, equity positive and rising, Companyweb advises a limit of 25,000 euro,
so 40,000 on 60 days is above advice"), then the facts in a table: name, legal form, juridical situation, address,
main NACE code, last five years of equity / result / FTE, score, credit limit, warnings, Peppol yes or no. Sources:
"KBO Open Data snapshot of `<date>`", "NBB CBSO filing `<reference>`", "Companyweb, retrieved `<date>`".

## Never without asking

- Do not create the relation in the CRM or ledger (`teamleader_create_company`, `exact_online_create_account`,
  `banqup_create_business_partner`) without the user's yes, and search by VAT number first to avoid a duplicate.
- Do not confirm Companyweb alert changes (`companyweb_confirm_alert_changes`).
- Do not run Companyweb lookups over a long list of companies unless the user asks: each uncached lookup counts
  against their contract.
