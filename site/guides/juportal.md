# Juportal (Belgian case law)

Checked on 24 December 2026.

## What it is

Juportal is the public database of Belgian case law, run by the ICT staff service of the FPS Justice. The database
exists since the end of 2017, and its search engine replaced the Jure-Juridat search engine in November 2020; Jurejuridat
disappeared completely from 2021 ([juportal.be](https://juportal.be/home/welkom),
[disclaimer](https://juportal.be/home/disclaimer)). Every published decision has a European Case Law Identifier (ECLI),
and part of the database is also searchable through the European ECLI search engine
([e-Justice, ECLI in Belgium](https://e-justice.europa.eu/topics/legislation-and-case-law/european-case-law-identifier-ecli/be_en)).

## Why there is no server here

- **No documented API.** The site offers a search form for people and nothing else: no REST or SOAP service, no API
  documentation, no bulk download of decisions ([juportal.be](https://juportal.be/home/welkom),
  [disclaimer](https://juportal.be/home/disclaimer)).
- **robots.txt forbids automated access.** It reads `User-agent: *` / `Disallow: /` and allows only
  `DG_JUSTICE_CRAWLER`, the crawler of the European ECLI search engine. The sitemaps it lists are meant for that crawler
  ([robots.txt](https://juportal.be/robots.txt)).
- The search engine itself is protected by intellectual property law (book XI of the Code of Economic Law), although
  the decisions are not ([disclaimer](https://juportal.be/home/disclaimer)).

A server would have to scrape HTML pages against the site's robots.txt. This library does not do that.

## Ways in

| Channel | What | Cost | Source |
|---|---|---|---|
| Direct link by ECLI | `https://juportal.be/content/<ECLI>` opens the detail page of one decision, for a person in a browser | Free | [e-Justice](https://e-justice.europa.eu/topics/legislation-and-case-law/european-case-law-identifier-ecli/be_en) |
| Search form | Search by text, court, date, keywords, for a person in a browser | Free | [Search form](https://juportal.be/zoekmachine/zoekformulier) |
| European ECLI search engine | Cross-border search that includes part of Juportal | Free | [e-Justice](https://e-justice.europa.eu/topics/legislation-and-case-law/european-case-law-identifier-ecli-search-engine_en) |
| Reference lists (XML) | Court codes, decision types, areas of law, keyword thesauri, titles of legal provisions | Free | Linked from the [disclaimer](https://juportal.be/home/disclaimer) |
| Bulk reuse | Not offered on the site. Ask the FPS Justice at info-JUPORTAL@just.fgov.be | Unknown | [disclaimer](https://juportal.be/home/disclaimer) |

The reference lists are the only machine-readable files the site links to:

- Court codes: [eclicour.xml](https://juportal.be/fuelxml/eclicour.xml). Which fields it holds is **unverified** in this
  check: the file falls under `Disallow: /`, so it was not downloaded. The same list is published as a PDF on e-Justice
  (see the data model below).
- Decision types: [eclitypedec.xml](https://juportal.be/fuelxml/eclitypedec.xml).
- Areas of law: [eclidomaine.xml](https://juportal.be/fuelxml/eclidomaine.xml).
- UTU keywords: [NL](https://juportal.be/fuelxml/thesaurusutu_nl.xml), [FR](https://juportal.be/fuelxml/thesaurusutu_fr.xml).
- Cassation keywords: [NL](https://juportal.be/fuelxml/thesauruscas_nl.xml), [FR](https://juportal.be/fuelxml/thesauruscas_fr.xml),
  [DE](https://juportal.be/fuelxml/thesauruscas_de.xml).
- Cassation free words: [NL](https://juportal.be/fuelxml/listelibrecas_nl.xml), [FR](https://juportal.be/fuelxml/listelibrecas_fr.xml).
- Titles of legal provisions: [NL](https://juportal.be/fuelxml/baselegale_titre_nl.xml), [FR](https://juportal.be/fuelxml/baselegale_titre_fr.xml).

These files also fall under `Disallow: /` in robots.txt, so do not poll them from an agent. Whether the FPS Justice
intends them for automated download is **unverified**.

## Auth

None. The site is public and has no accounts or keys ([juportal.be](https://juportal.be/home/welkom)).

## MCP servers

No official one, and no dedicated Juportal MCP server was found. A community-maintained scraper exists as an
[Apify actor](https://apify.com/legaltech/juportal), which Apify lets users call from an MCP client through its own
platform. Its page says it drives the official search form, which robots.txt disallows, and that it can switch to
residential proxies with IP rotation on 403 or 429 responses. It is not reviewed or recommended here.

## What an agent can do today

1. Build the link `https://juportal.be/content/<ECLI>` and give it to the user to open. Linking to Juportal pages is
   allowed as long as the page is shown unaltered and without other content around it
   ([disclaimer](https://juportal.be/home/disclaimer)).
2. Check that an ECLI is well formed before linking (structure below).
3. Work on decision texts the user supplies (pasted text or a downloaded PDF).
4. For systematic access, the user can ask the FPS Justice (info-JUPORTAL@just.fgov.be) about reuse under the law of
   4 May 2016 on the reuse of public sector information, which the disclaimer names as the applicable regime
   ([disclaimer](https://juportal.be/home/disclaimer)).

## Data model in plain words

- **Decision**: a judgment, order, decision, opinion or a conclusion of the public prosecutor, identified by one ECLI
  ([e-Justice](https://e-justice.europa.eu/topics/legislation-and-case-law/european-case-law-identifier-ecli/be_en)).
- **ECLI**: `ECLI:BE:<court code>:<year of the decision>:<serial number>`
  ([e-Justice](https://e-justice.europa.eu/topics/legislation-and-case-law/european-case-law-identifier-ecli/be_en)).
- **Court code**: `GHCC` Constitutional Court, `CASS` Court of Cassation, `RVSCE` Council of State. Other courts use a
  two-letter type that depends on the language, followed by a three-letter place: courts of appeal `CA` (FR) or `HB`
  (NL), labour courts of appeal `CT` or `AH`, courts of first instance `PI` or `EA`, labour tribunals `TT` or `AR`,
  enterprise courts `TE` or `OR`. Examples: `HBGNT` is the Ghent court of appeal, `CTMON` the Mons labour court of
  appeal. The full list is in [eclicour.xml](https://juportal.be/fuelxml/eclicour.xml) and in the
  [annex PDF](https://e-justice.europa.eu/sites/default/files/2024-08/Codes_ECLI_Belgium_2024_BE_fr.pdf)
  ([e-Justice](https://e-justice.europa.eu/topics/legislation-and-case-law/european-case-law-identifier-ecli/be_en)).
- **Serial number**: a type code (`ARR` judgment, `CONC` conclusion of the public prosecutor, `DEC` decision, `ORD`
  order, `AVIS` opinion), a dot, then a number that depends on the court
  ([e-Justice](https://e-justice.europa.eu/topics/legislation-and-case-law/european-case-law-identifier-ecli/be_en)):
  - Constitutional Court: the three-digit judgment number, for example `ARR.014`.
  - Council of State: the judgment number with a dot as thousands separator, for example `ARR.249.403`.
  - Court of Cassation: since about mid-November 2019, date, chamber code, sequence, for example
    `ECLI:BE:CASS:2020:ARR.20201030.1N.4`. Older ones have no chamber code, for example
    `ECLI:BE:CASS:2010:CONC.20100506.5`.
  - Other courts: date as `YYYYMMDD`, a dot, a sequence number. This did not change in November 2019.
- **Metadata**: each decision carries at least one keyword (a Cassation keyword or a UTU keyword) and possibly free
  words ([disclaimer](https://juportal.be/home/disclaimer)).

## Belgian specifics

- The database is not complete. Each court decides what it publishes. All Constitutional Court judgments are included,
  Council of State judgments since 1995, and the Court of Cassation publishes only a selection it considers legally
  important (a decision counts as important when there is no precedent in the five preceding years, or the precedent
  was given in another context). Other courts vary; the labour courts of appeal and labour tribunals have the strongest
  tradition of publishing ([disclaimer](https://juportal.be/home/disclaimer)). Never conclude "there is no case law" from an empty search.
- Names of natural persons are anonymised by the court that publishes; names of legal persons (companies) are not
  ([disclaimer](https://juportal.be/home/disclaimer)). A company name can therefore appear in a decision.
- The two-letter prefix follows the language of the court, not of the case. In Brussels there are separate
  French-speaking and Dutch-speaking courts, so first-instance decisions sit under `PIBRL` (French-speaking court) or
  `EABRL` (Dutch-speaking court), and likewise `TTBRL`/`ARBRL` and `TEBRL`/`ORBRL`. The German-speaking courts in Eupen
  use `TREUP`, a prefix not in the e-Justice summary. The annex also maps the court names before the reform of
  1 April 2014 to today's codes
  ([e-Justice](https://e-justice.europa.eu/topics/legislation-and-case-law/european-case-law-identifier-ecli/be_en),
  [annex PDF](https://e-justice.europa.eu/sites/default/files/2024-08/Codes_ECLI_Belgium_2024_BE_fr.pdf)). Whether
  `eclicour.xml` holds further codes, for example for courts that no longer exist, is **unverified**. Look a code up in
  the list instead of deriving it.
- Judgments, orders and conclusions of the public prosecutor carry no copyright (art. XI.172, §2 Code of Economic Law)
  and can be reused under the law of 4 May 2016 ([disclaimer](https://juportal.be/home/disclaimer)).
- ECLI indexing started in October 2017
  ([e-Justice](https://e-justice.europa.eu/topics/legislation-and-case-law/european-case-law-identifier-ecli/be_en)).
  The European ECLI search engine covers the Constitutional Court, Court of Cassation, Council of State, courts of
  appeal, labour courts of appeal, courts of first instance, enterprise courts and labour tribunals
  ([juportal.be](https://juportal.be/home/welkom)). The national ECLI coordinator is the FPS Justice, Central Services
  (info@just.fgov.be) ([e-Justice](https://e-justice.europa.eu/topics/legislation-and-case-law/european-case-law-identifier-ecli/be_en)).

## Rate limits

None published. Automated access is disallowed by [robots.txt](https://juportal.be/robots.txt), so the question does
not arise for an agent.

## Gotchas

- `juportal.be/content/<ECLI>` returns an HTML page made for people, not structured data. Its markup is undocumented
  and can change without notice.
- The FPS Justice does not guarantee the accuracy of the decisions or their metadata, nor the availability of the site
  ([disclaimer](https://juportal.be/home/disclaimer)).
- The e-Justice page gives the search form as `juportal.be/moteur/formulaire` (French); the Dutch home page links
  `juportal.be/zoekmachine/zoekformulier`. Both are the same form in another language
  ([e-Justice](https://e-justice.europa.eu/topics/legislation-and-case-law/european-case-law-identifier-ecli/be_en),
  [juportal.be](https://juportal.be/home/welkom)). Both paths answered on 24 December 2026; that they stay equivalent
  is **unverified**.
- An agent must not invent ECLI numbers. A well-formed ECLI is not proof that the decision exists.
- Legislation is a different source (Justel / Belgian Official Gazette), not Juportal.

## Good first questions

- "Here is ECLI:BE:CASS:2020:ARR.20201030.1N.4. Which court and date is that, and what is the link?"
- "I pasted a judgment of the Antwerp labour court. Summarise the reasoning and the outcome."
- "Is this ECLI well formed, and which court does the code HBGNT stand for?"
- "Draft a mail to the FPS Justice asking how we can reuse published case law in bulk."
