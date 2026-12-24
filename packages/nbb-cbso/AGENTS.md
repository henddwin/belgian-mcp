# NBB CBSO for agents

What an AI agent should know before using the `nbb_cbso_*` tools. Everything here is read-only and public: the annual
accounts that Belgian legal entities filed with the Central Balance Sheet Office of the National Bank of Belgium.

## The data model in plain words

* **Legal entity**: identified by its 10-digit enterprise number (KBO/BCE, *ondernemingsnummer*), for example
  `0203.201.340` (the NBB itself). The VAT number is the same digits with `BE` in front. All tools accept either form.
* **Filing (deposit, *neerlegging*, *dépôt*)**: one submission to the NBB, identified by a **reference number** such
  as `2021-00000148`. A filing covers one **exercise** (*boekjaar*) with a start and end date. The **fiscal year** in the
  API is the calendar year in which the exercise ended.
* **Deposit type**: `Initial`, `Correction` (replaces the figures of an earlier filing for the same exercise) or
  `Complementary` (extra documents). For figures, use the latest initial filing or correction of an exercise.
  `nbb_cbso_list_filings` flags it as `latestAccounts`, and the other tools pick it when you pass an enterprise number.
* **Model**: the form the accounts were drawn up in. `m02` full model, `m01` abbreviated, micro models for the smallest
  companies, and separate models for associations and companies without capital. `nbb_cbso_explain_code` with
  `kind: "model"` gives the name of any model id. Model ids with `-o` (for example `m01-o`, `m01-o-p`) hold "other documents", not accounts, and `m91`/`m92` are
  stand-alone social balances; the tools skip both when they pick a filing for figures.
* **Representations**: each filing exists as PDF (since 1999), XBRL (since 2007, only when the company filed XBRL) and
  JSON (only for XBRL filings filed from 4 April 2022). All figures, directors, shareholders and participations come
  from the JSON. An error on those tools for a filing that does exist (which HTTP status the NBB uses for "no JSON" is **unverified**) usually means the filing was a PDF or is older than April 2022: offer
  `nbb_cbso_get_filing_pdf` instead.
* **Rubrics**: the numbered lines of the Belgian annual accounts forms. Each JSON rubric has a code, a value and a period:
  `N` for the exercise itself, `NM1` for the previous exercise as shown in the same filing. Rubrics that belong to neither
  have no period; the headline figures never read those.

## Headline rubric codes

From the NBB's standard models for companies with capital (release 2021, version 8):

| Code | Meaning (NL) |
| --- | --- |
| `20/58` | Total assets (*totaal van de activa*) |
| `21/28` | Fixed assets (*vaste activa*) |
| `29/58` | Current assets (*vlottende activa*) |
| `40` | Trade receivables within one year (*handelsvorderingen*) |
| `54/58` | Cash at bank and in hand (*liquide middelen*) |
| `10/15` | Equity (*eigen vermogen*) |
| `17/49` | Debts (*schulden*); `17` after more than one year, `42/48` within one year, `440/4` suppliers |
| `70` | Turnover (*omzet*); optional in the abbreviated and micro models |
| `9900` | Gross margin (*brutomarge*); abbreviated and micro models show this instead of turnover |
| `70/76A`, `60/66A` | Operating income and operating charges (full model) |
| `62` | Remuneration, social security costs and pensions |
| `9901` | Operating profit or loss (*bedrijfswinst*) |
| `9903` | Profit or loss before taxes |
| `67/77` | Income taxes |
| `9904` | Profit or loss for the period (*winst of verlies van het boekjaar*) |
| `9087` | Average staff in full-time equivalents (notes); `1003` in the full social balance |

The exact text form of these codes in the JSON is **unverified** (see the README). If headline figures are all `null` for
a filing that does have JSON, call `nbb_cbso_get_rubrics` without filters to see the raw codes.

## Belgian specifics

* **Small companies often do not publish turnover.** In the abbreviated and micro models turnover is optional, so
  `turnover` is often `null` while `grossMargin` is filled. Do not say "no revenue"; say "turnover not disclosed".
* **Signs**: amounts are as filed. A loss is negative, and so is negative equity.
* **Currency**: almost always EUR, but check `currency` on the filing.
* **Recent exercises may be missing**: a filing only appears after the NBB accepted it, so the exercise that just ended
  is usually not there yet. Say which exercise the figures cover.
* **Staff FTE** comes from the notes (`9087`) or the social balance (`1003`). `null` means the code is not in the filing.
* **Directors and shareholders** are as filed by the company at that date. The shareholder section is often empty for
  small companies; that means "not reported".
* **Exempt entities**: some legal entities are exempt from publication, and separate social balance sheets are not
  published through the web services. No filings does not always mean the company does not exist; check KBO.

## Limits and gotchas

* The NBB publishes no rate limit. Be frugal anyway: `nbb_cbso_get_figure_history` makes one call per year. Answers are
  cached for an hour.
* The daily list (`nbb_cbso_list_daily_filings`) needs a separate Extracts key. The date must be before today, the list
  for yesterday is ready from 05:00 Belgian time, and daily datasets stay online for 30 days. On a day without publications
  the NBB makes no file, so the tool returns the NBB's error.
* A 401 means a wrong key or a key from the other environment (production and test keys are separate). A 403 probably
  means the subscription is not approved yet (both readings are unverified; the NBB documents only 400 and 500).
* Each request carries a fresh `X-Request-Id`. If the NBB helpdesk (`helpdesk.ba@nbb.be`) asks, that id identifies the
  request.

## Good first questions

* "Show the last five years of equity, result and staff for 0123.456.749."
* "Is this supplier financially healthy? Compare equity to total debts and look at the trend in result."
* "Who are the directors of this company, and which other companies does it hold shares in?"
* "Give me the PDF of the 2023 annual accounts."
* "Which BVs in postal code 9000 published accounts on 1 December?"
