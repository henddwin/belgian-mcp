# Belgian business basics

What every agent needs before it touches Belgian accounting, invoicing or HR data. Each fact links its source.
Where a source was secondary or could not be checked, the line says **unverified**.

## Enterprise number and VAT number

- Every company and sole trader has a 10-digit **enterprise number** (ondernemingsnummer / numéro d'entreprise) in the
  Crossroads Bank for Enterprises (KBO/BCE). It starts with 0 or 1; numbers starting with 1 are issued since 2019
  ([jaarrekening.be](https://jaarrekening.be/en/tools/check-vat-number)). Written `0123.456.749`.
- The **VAT number** is the same digits with `BE` in front: `BE0123456749` (12 characters)
  ([Oracle localization docs](https://docs.oracle.com/en/cloud/saas/financials/24b/faitx/belgium.html)).
- **Checksum:** the last two digits = `97 - (first 8 digits mod 97)`
  ([Microsoft Dynamics NAV docs](https://msdn.microsoft.com/en-us/library/JJ966151(v=NAV.70)),
  [python-stdnum `be/vat.py`](https://sources.debian.org/src/python-stdnum/2.1-3/stdnum/be/vat.py)).
  Strip `BE`, dots, spaces first. Nine-digit legacy numbers get a leading 0.
- Normalise before comparing: systems store `0123456749`, `0123.456.749`, `BE 0123.456.749` and `BE0123456749` for the
  same company.
- Look a number up in KBO: see [kbo.md](kbo.md).

## Chart of accounts (PCMN / MAR)

Belgian bookkeeping follows the minimum standard chart of accounts (MAR in Dutch, PCMN in French), set by the Royal
Decree of 21 October 2018 ([CBN/CNC](https://www.cnc-cbn.be/fr/node/2250/multilingual-comparison/nl-fr-en)). Classes:

| Class | Meaning |
|---|---|
| 1 | Equity, provisions and debts > 1 year |
| 2 | Formation expenses, fixed assets, receivables > 1 year |
| 3 | Stocks and contracts in progress |
| 4 | Receivables and payables ≤ 1 year (400 customers, 440 suppliers, 411 VAT recoverable, 451 VAT payable) |
| 5 | Current investments and cash (55 = credit institutions / bank) |
| 6 | Charges (costs) |
| 7 | Income (70 = turnover) |

Source for all rows: [CBN multilingual MAR](https://www.cnc-cbn.be/fr/node/2250/multilingual-comparison/nl-fr-en).
Profit = class 7 minus class 6. Software adds sub-accounts (e.g. `604000`), but the first digits keep this meaning.

## VAT

- Rates: **21 %** standard, **12 %** intermediate, **6 %** reduced, **0 %** for some exceptional goods and services
  ([FPS Finance FAQ](https://finance.belgium.be/en/faq/vat-rates)). Which rate applies is set by Royal Decree No 20.
  A budget deal reportedly changed some reduced rates from 1 March 2026 ([Unizo](https://www.unizo.be/advies/welke-btw-tarieven-moet-u-toepassen)): **unverified**, check the FPS Finance page before quoting a rate for a specific product.
- Returns: **monthly is the general rule**. Quarterly is allowed if yearly turnover is ≤ €2,500,000 excl. VAT
  (€250,000 for energy, phones, computers, some vehicles), and not if you must file monthly intra-EU listings
  ([FPS Finance, periodic return](https://finance.belgium.be/en/enterprises/vat/declaration/periodic-return)).
- Filing is electronic via **Intervat** (same source). Monthly returns are due the 20th of the next month; quarterly the
  25th after the quarter (same source, table for 2026). Since 2026 the summer holiday extension no longer applies.
- Small businesses under the exemption scheme (turnover ≤ €25,000) do not charge VAT but are still in scope of
  e-invoicing ([einvoice.belgium.be FAQ](https://einvoice.belgium.be/en/FAQ/general-questions-b2b)).

## Peppol e-invoicing mandate

Since **1 January 2026**, B2B invoices between Belgian VAT-liable companies must be structured e-invoices, sent via
**Peppol**. A PDF by e-mail is no longer enough. Invoices to consumers are out of scope
([einvoice.belgium.be](https://einvoice.belgium.be/en/article/structured-electronic-invoices-between-companies-are-compulsory-2026)).
Intra-EU invoicing follows from 2030 (same source). Details: [peppol.md](peppol.md).

## Languages and regions

- Three regions: **Flemish Region**, **Brussels-Capital Region**, **Walloon Region**
  ([belgium.be](https://www.belgium.be/en/about_belgium/government/regions)).
- Three official languages: Dutch, French, German
  ([Belgian foreign ministry](https://taipei.diplomatie.belgium.be/nl/naar-belgie-komen/landenprofiel)).
  Brussels is bilingual (French/Dutch); German is spoken in the German-speaking Community in the east of Wallonia.
- Expect field names, account labels and invoice text in Dutch or French. Official names have NL/FR/DE versions in KBO.

## Legal forms

Since the Companies and Associations Code (WVV/CSA, in force 1 May 2019) the main forms are
([Loyens & Loeff](https://www.loyensloeff.com/be/en/news/articles-and-newsflashes/what-are-the-key-changes-introduced-by-the-new-belgian-companies-and-associations-code-n16711),
[Forvis Mazars](https://www.forvismazars.com/be/en/insights/newsletters-client-alerts/client-alerts/legal-alert-new-code-of-companies-associations)):

- **BV / SRL**: private limited company, the default (replaced the BVBA/SPRL).
- **NV / SA**: public limited company.
- **CV / SC**: cooperative company (not a limited partnership).
- **VOF / SNC** and **CommV / SComm**: general and limited partnership.
- **VZW / ASBL**: non-profit association.

Old forms were converted automatically on 1 January 2024
([FPS Economy](https://economie.fgov.be/en/themes/enterprises/crossroads-bank-enterprises)). Old names still appear in
historical data.

## Fiscal year and annual accounts

- The financial year does not have to follow the calendar year; deadlines run from the closing date.
- The general meeting approves the accounts within 6 months of year end; filing at the National Bank (Central Balance
  Sheet Office) follows within 30 days of approval and at the latest 7 months after year end
  ([NBB](https://nbb.be/en/when-file)).
- Rule that the year is normally 12 months long: **unverified** (no primary source found).

## Payroll

Most employers do not run payroll themselves. A **recognised social secretariat** acts as their mandatary towards social security (RSZ/ONSS), files Dimona (hires) and the quarterly DmfA
([socialsecurity.be](https://www.socialsecurity.be/employer/instructions/dmfa/nl/latest/instructions/employers/mandataries/socialserviceproviders.html)).
So payroll data usually lives at the secretariat, not in the HR tool or the accounting package; the accounting package
gets a monthly payroll journal.
