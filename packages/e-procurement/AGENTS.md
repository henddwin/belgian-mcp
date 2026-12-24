# Belgian public procurement (TED) for agents

What an AI agent should know before using the `e_procurement_*` tools. Everything here is read-only and public: you
can search and read notices, never submit a bid or change anything.

## The data model in plain words

* **Notice**: one publication in TED, identified by its **publication number**, written `number-year`
  (`831830-2026`). One procedure usually produces several notices over time: a prior information notice (optional),
  a contract notice (the call for tenders), sometimes corrections, and later a contract award notice.
* **Form type** says what stage a notice is ([eForms notice-type code list](https://docs.ted.europa.eu/eforms/latest/reference/code-lists/notice-type.html)):
  `planning` (prior information), `competition` (call for tenders, you can bid), `result` (award, who won),
  `dir-awa-pre` (announcement of a direct award), `cont-modif` (contract modification), `completion`,
  `consultation` (pre-market consultation).
* **Notice type** is the finer eForms code: `cn-standard` (contract notice), `cn-social` (light regime, for example
  social and health services), `can-standard` (award notice), `pin-only` (information only), `veat` (voluntary
  ex-ante transparency), `can-modif` (modification) and others; the full list is in the code list linked above.
* **Lots**: a procedure can be split in lots, each with its own title, description, estimated value and deadline.
  Fields ending in `-lot` are lists with one entry per lot (and sometimes repeated). The summaries deduplicate them;
  `tenderDeadline` is the earliest lot deadline, `e_procurement_get_notice` gives every deadline.
* **Buyer**: the contracting authority (a municipality, an intercommunale, a social housing company, a federal or
  regional administration). **Winner**: the supplier(s) in an award notice.
* **CPV codes**: the EU's Common Procurement Vocabulary, 8 digits plus a check digit (`90911000-6`). The tools accept
  8 digits with or without the check digit, or a 2 to 7 digit prefix (`909` = cleaning services). An 8-digit code
  also matches its sub-codes: TED describes business sectors and place of performance as hierarchical fields
  ([TED Search API page](https://docs.ted.europa.eu/api/latest/search.html)).
* **Place of performance** is given as NUTS codes. Belgium, from Eurostat's NUTS 2024 list: `BE1` Brussels-Capital
  Region, `BE2` Flemish Region (`BE21` Antwerpen, `BE22` Limburg, `BE23` Oost-Vlaanderen, `BE24` Vlaams-Brabant,
  `BE25` West-Vlaanderen), `BE3` Walloon Region (`BE31` Brabant wallon, `BE32` Hainaut, `BE33` Liège, `BE34`
  Luxembourg, `BE35` Namur); three-character codes such as `BE234` are arrondissements. Results also list
  three-letter country codes (`BEL`) in `countries`.

## Belgian specifics

* **What is on TED and what is not.** Contracts above the EU thresholds must be published on TED
  ([TED: principles and legal bases](https://ted.europa.eu/en/simap/european-public-procurement)). For 2026 to 2027
  the thresholds under Directive 2014/24/EU are EUR 140,000 for central government supplies and services, EUR 216,000
  for sub-central authorities (municipalities, provinces, most Belgian buyers), and EUR 5,404,000 for works
  ([European Commission thresholds page](https://single-market-economy.ec.europa.eu/single-market/public-procurement/legal-rules-and-implementation/thresholds_en)).
  Smaller Belgian contracts are usually published only on the national BOSA e-Procurement platform
  (publicprocurement.be) and are **not** visible through this server. Say so when a user asks for "all" tenders of
  a buyer, or for small contracts. Buyers may also publish below-threshold notices on TED voluntarily, so some do appear.
* **publicprocurement.be links.** Belgian notices point to the BOSA e-Procurement platform for the tender documents
  (`documentsUrl`) and electronic submission (`submissionUrl`). Downloading documents and bidding need an account
  there; this server does not log in.
* **Languages.** Belgian notices are written in Dutch, French or German, sometimes several. `title` is TED's own title
  (country, CPV label and the original title) in the `language` you ask for (`nld` by default, also `fra`, `deu`,
  `eng`); `originalTitle` and the descriptions are in the language the buyer wrote. Keyword search works on the full
  text in any language, so for Belgium-wide coverage run one search per language (`schoonmaak`, then `nettoyage`), or use a CPV code,
  which is language-neutral. All keyword words must match, so putting both words in one keyword finds almost nothing.
* **Buyer identity.** Buyers have a KBO/BCE enterprise number, but TED summaries show the name and city. To link a
  buyer or winner to the company register, take the name to the [KBO server](../kbo) or the [KBO guide](../../guides/kbo.md).
* Values come with their currency field (`estimatedValueCurrency`, `awardedTotalValueCurrency`). Whether a value
  includes VAT is **unverified**: the API does not document it for `estimated-value-*` or `total-value`, so check the
  notice PDF before quoting a number as including or excluding VAT.

## Limits and good habits

* TED fair use: 700 HTTP requests per minute and 600 visualisations or downloads per IP in 6 minutes
  ([Developers' Corner](https://ted.europa.eu/en/simap/developers-corner-for-reusers)). Each tool call is one request.
  Identical searches are cached for `E_PROCUREMENT_CACHE_SECONDS` (default 60).
* At most 50 notices per page here; use `page` for more. TED lets one query page through at most 15,000 notices
  (the result says so in `note`); narrow by date, CPV or region instead of paging deep.
* `total` is TED's count of all matches. Use it to answer "how many" questions without paging.
* Name filters search each word, exactly and without stemming: `buyerName: "Stad Gent"` means the name contains
  `Stad` and `Gent` (`Gent` does not match `Gentse`; add `*` for that). Very common words
  match a lot; use distinctive words.

## Gotchas

* Keyword search (`FT~`) is stemmed and all words must match. A `*` wildcard is matched against the stemmed words,
  so a long prefix can find nothing (the help's example: `runnin*` finds nothing because "running" is stored as "run");
  keep prefixes short. Very short words can match far too much; if `total` is
  implausibly large, use a longer word, `exactPhrase: true`, or a CPV code instead.
* User text is cleaned before it goes into the query: quotes, brackets, operators and the words AND, OR, NOT, IN,
  SORT, BY and DESC are removed. Use `e_procurement_run_expert_query` for real boolean logic.
* A notice with several lots matches `list_open_tenders` when any lot deadline is today or later, but
  `tenderDeadline` is the earliest lot deadline, which can already be past. Check `allTenderDeadlines` with
  `e_procurement_get_notice` for multi-lot tenders.
* `e_procurement_list_open_tenders` compares the deadline date with today's date (UTC). A tender closing today at
  11:00 still appears; check the time on the notice before advising someone to bid.
* `form-type` is an eForms field; notices in the older TED format may not have it and then do not appear in
  `list_open_tenders`, `list_awards` or form-type filters (**unverified** in the docs, observed on live data). Use
  `e_procurement_run_expert_query` with `notice-type` or full text for older history.
* A corrected notice gets a new publication number; the original stays in the results. Prefer the newest one for the
  same procedure. (**Unverified**: observed on TED, not stated in the API documentation.)
* `winners` and award values only exist on `result` notices. An award notice can list several winners (framework
  agreements, several lots); `awardedTotalValue` is the notice total, not per winner.

## Good first questions

* "Which cleaning or facility tenders in Oost-Vlaanderen are still open?" →
  `e_procurement_list_open_tenders` with `cpv: ["909"]`, `regions: ["BE23"]`.
* "What was published this week in IT services in Belgium?" →
  `e_procurement_list_recent_notices` with `cpv: ["72"]`.
* "Which contracts did <competitor> win in 2026, and for how much?" →
  `e_procurement_list_awards` with `winnerName` and `publishedFrom: "2026-01-01"`.
* "What does the city of <x> usually buy?" → `e_procurement_search_notices` with `buyerName`.
* "Give me everything about notice 831830-2026" → `e_procurement_get_notice`.
* "How many Belgian works contracts above EUR 1 million were awarded this year?" →
  `e_procurement_run_expert_query` with an expert query; try it on
  [TED Expert Search](https://ted.europa.eu/en/search/expert-search) first if unsure about field names.
