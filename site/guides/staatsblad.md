# Belgisch Staatsblad / Moniteur belge and Justel

Checked on 24 December 2026.

## What it is

The Belgisch Staatsblad (Moniteur belge, Belgisches Staatsblatt) is the official journal of Belgium, published by the
Directorate of the Belgian State Gazette within the FPS Justice. It has been online only since 1 January 2003; the
first online edition dates from 1 June 1997
([Publications Office of the EU](https://op.europa.eu/en/web/forum/belgium-oj)). One website,
[www.ejustice.just.fgov.be](https://www.ejustice.just.fgov.be/cgi/welcome.pl), holds three databases
([terms of use](https://www.ejustice.just.fgov.be/img_2024/pdf/GebruiksvoorwaardenNL.pdf)):

- **Belgisch Staatsblad**: the daily editions with laws, decrees, ordinances, royal and ministerial decrees, and notices.
- **Justel**: consolidated (updated) versions of legislation, kept by the Justel service. Consolidation is for
  information only and has no authentic status
  ([Publications Office of the EU](https://op.europa.eu/en/web/forum/belgium-oj),
  [ELI help page](https://www.ejustice.just.fgov.be/eliwet/2018/07/19/2018040577/staatsblad)).
- **Bijlage van de Rechtspersonen / Annexe des personnes morales**: the official publications of companies,
  associations and foundations (incorporation, articles of association, appointments and resignations of directors,
  registered office moves). Since 1 July 2003 these appear together in one annex
  ([annex home page](https://www.ejustice.just.fgov.be/cgi_tsv_pub/welcome.pl?language=nl)).

## Why there is no server here

- **No documented API.** The site offers search forms and HTML pages for people. No REST, SOAP or SPARQL service, no
  API documentation and no bulk download are published on the site, its FAQ, or the Publications Office page that
  describes it ([FAQ](https://www.ejustice.just.fgov.be/cgi/faq.pl?language=nl),
  [Publications Office of the EU](https://op.europa.eu/en/web/forum/belgium-oj)).
- **robots.txt disallows every content path.** For `User-agent: *` it disallows, among others, `/cgi/` (Staatsblad
  search and table of contents), `/eli/` and `/eli_cgi/` (ELI links), `/cgi_loi/` and `/cgi_wet/` (Justel), `/wet/` and
  `/loi/`, `/cgi_tsv/`, `/cgi_tsv_pub/`, `/tsv_pub/` and `/tsv_pdf/` (company publications), `/img_l/` (PDF images of
  acts), `/mopdf/` (daily edition PDFs), `/sum_a/` and `/sum_m/`, and even `/css_2024/` and `/img_2024/`
  ([robots.txt](https://www.ejustice.just.fgov.be/robots.txt), checked 24 December 2026).
- The ELI help page says that, because an ELI has a fixed structure, requests "can also be executed by machines" via the
  address bar ([ELI help page](https://www.ejustice.just.fgov.be/eliwet/2018/07/19/2018040577/staatsblad)). That sits
  uneasily with robots.txt disallowing `/eli/`. Whether the FPS Justice allows automated fetching of ELI pages, and at
  what rate, is **unverified**; ask justel@just.fgov.be before building on it.

A server would have to scrape undocumented HTML, mostly on paths robots.txt disallows. This library does not do that.
The text content is in principle free to reuse (see below), so the realistic route to a server is a bulk or API
agreement with the FPS Justice.

## Ways in

| Channel | What | Cost | Source |
|---|---|---|---|
| ELI link | `https://www.ejustice.just.fgov.be/eli/<type>/<yyyy>/<mm>/<dd>/<numac>/<justel or staatsblad>` opens one law, for a person in a browser | Free | [ELI help page](https://www.ejustice.just.fgov.be/eliwet/2018/07/19/2018040577/staatsblad) |
| Company publications by enterprise number | `https://www.ejustice.just.fgov.be/cgi_tsv/list.pl?language=nl&btw=<10 digits>&page=1` lists a company's publications in the annex; this is the link a company's result page in KBO Public Search uses (seen on the page for 0203.201.340, the National Bank of Belgium) | Free | [KBO Public Search](https://kbopub.economie.fgov.be/kbopub/zoeknummerform.html) |
| Search forms | Staatsblad search, Justel search, annex search, for a person in a browser | Free | [Staatsblad](https://www.ejustice.just.fgov.be/cgi/welcome.pl), [Justel](https://www.ejustice.just.fgov.be/cgi_wet/welcome.pl?language=nl), [annex](https://www.ejustice.just.fgov.be/cgi_tsv_pub/welcome.pl?language=nl) |
| Daily edition PDF | `https://www.ejustice.just.fgov.be/mopdf/<yyyy>/<mm>/<dd>_<n>.pdf`, linked from the home page (for example `/mopdf/2026/12/24_1.pdf`); `/mopdf/` is disallowed in robots.txt | Free | [home page](https://www.ejustice.just.fgov.be/cgi/welcome.pl) |
| N-Lex | EU portal that searches national legislation, including Belgian law | Free | [N-Lex Belgium](https://n-lex.europa.eu/n-lex/info/info-be/index?lang=nl), [Publications Office of the EU](https://op.europa.eu/en/web/forum/belgium-oj) |
| Bulk or API reuse | Not offered on the site. Ask the Justel service at justel@just.fgov.be or the Staatsblad at info.staatsblad@just.fgov.be | Unknown | [ELI help page](https://www.ejustice.just.fgov.be/eliwet/2018/07/19/2018040577/staatsblad), [Publications Office of the EU](https://op.europa.eu/en/web/forum/belgium-oj) |

For Flemish decrees and orders, see the `vlaamse-codex` entry in this library. For company identity data (name, address, legal form, directors as registered), use KBO, not the annex.

## Auth

None. The site is public and has no accounts or keys for reading
([terms of use](https://www.ejustice.just.fgov.be/img_2024/pdf/GebruiksvoorwaardenNL.pdf)). Filing a publication is a
separate, paid process (forms I and II via the enterprise court registry, or the JustAct application for some legal
forms) ([FAQ](https://www.ejustice.just.fgov.be/cgi/faq.pl?language=nl)); an agent cannot do that through the site.

## MCP servers

No official one. A community server named "Belgian ELI" is listed on
[MCP Market](https://mcpmarket.com/server/belgian-eli); it was not reviewed here (the page refused our request), and how
it fetches texts is **unverified**.

## What an agent can do today

1. Build the ELI link for a law the user names, when type, date and NUMAC are known, and give it to the user to open.
   Use the `/justel` suffix for the consolidated text and `/staatsblad` (Dutch type segment) or `/moniteur` (French
   type segment) for the text as published.
2. Build the annex link for a company from its enterprise number, so the user can read its publications (for example
   who was appointed director and when, or the latest articles of association).
3. Work on texts the user supplies: a pasted article, or a PDF downloaded from the Staatsblad or the annex.
4. For systematic access, draft a request to the FPS Justice. The terms of use say the information is free of rights
   unless stated otherwise and can be reused without conditions for private, association, scientific and commercial
   purposes, with source and date recommended. The same section says reuse of multimedia material, including the
   content of downloadable documents such as brochures, always needs prior approval
   ([terms of use](https://www.ejustice.just.fgov.be/img_2024/pdf/GebruiksvoorwaardenNL.pdf)). Whether that covers the
   PDF images of the Staatsblad and the annex is **unverified**.

## Data model in plain words

- **ELI**: `eli/<type>/<year>/<month>/<day>/<identifier>/<version>`
  ([ELI help page](https://www.ejustice.just.fgov.be/eliwet/2018/07/19/2018040577/staatsblad)):
  - `type`: `grondwet`/`constitution`, `wet`/`loi` (federal law), `decreet`/`decret` (community or region, from 1972),
    `ordonnantie`/`ordonnance` (Brussels region, from 1990), `besluit`/`arrete` (secondary legislation).
  - `year`, `month`, `day`: the date of promulgation (the date in the title), not the publication date.
  - `identifier`: the NUMAC, the publication number of the text.
  - `version`: `staatsblad` with Dutch type segments or `moniteur` with French ones (text as published, no legal
    value; check the PDF), or `justel` (consolidated, no authentic or official status).
  - `identifier`, `month` and `day` are optional, but each is needed before the next one can be added.
  - Shorter links (only type and year, or up to the day) return lists.
- **Example**: the Code of Companies and Associations is
  `https://www.ejustice.just.fgov.be/eli/wet/2019/03/23/2019A40586/justel`: law of 23 March 2019, published
  4 April 2019, NUMAC `2019A40586`, Justel file number `2019032309`
  ([ELI page](https://www.ejustice.just.fgov.be/eli/wet/2019/03/23/2019A40586/justel)).
- **NUMAC**: the help page describes it as ten digits, the year of submission followed by a six-digit working number.
  Real NUMACs can contain a letter at the fifth position, as in `2019A40586`. The letter is significant: on
  24 December 2026 `.../eli/wet/2019/03/23/2019040586/justel` opened a different law, the act introducing the Code of
  Companies and Associations (Justel file `2019-03-23/06`), not the Code itself
  ([ELI page](https://www.ejustice.just.fgov.be/eli/wet/2019/03/23/2019040586/justel)). Never drop or replace the
  letter; copy the NUMAC exactly as shown on the page or in the Staatsblad.
- **Justel file number (dossiernummer / numéro de dossier)**: a separate ten-digit number for the consolidated record,
  shown as `2019-03-23/09`. It is not the NUMAC.
- **Annex publication**: one filing by one legal person, tied to its enterprise number, with a publication date, a
  subject (for example "ontslagen - benoemingen") and a scanned PDF. The publication has official status
  ([annex home page](https://www.ejustice.just.fgov.be/cgi_tsv_pub/welcome.pl?language=nl)).

## Belgian specifics

- Only the texts printed in the Belgisch Staatsblad are authentic. The electronic versions on the site, and above all
  the Justel consolidations, are not authentic copies, and the printed text prevails in case of difference
  ([terms of use](https://www.ejustice.just.fgov.be/img_2024/pdf/GebruiksvoorwaardenNL.pdf)). Authenticity rests on
  the image (PDF) format ([Publications Office of the EU](https://op.europa.eu/en/web/forum/belgium-oj)).
- Texts are published in Dutch, French and, where available, German. The ELI type segment exists in a Dutch and a
  French form (`wet` or `loi`), and the pages switch language with `language=nl|fr|de`
  ([ELI help page](https://www.ejustice.just.fgov.be/eliwet/2018/07/19/2018040577/staatsblad),
  [home page](https://www.ejustice.just.fgov.be/cgi/welcome.pl)).
- Justel consolidates acts published since June 1994, and earlier acts except tax and administrative law
  ([Publications Office of the EU](https://op.europa.eu/en/web/forum/belgium-oj)).
- Provinces publish their regulations separately in the Bestuursmemoriaal / Mémorial administratif, not in the
  Staatsblad ([Publications Office of the EU](https://op.europa.eu/en/web/forum/belgium-oj)).
- The annex uses the ten-digit enterprise number without dots or spaces (`btw=0203201340`), the same number as in KBO
  ([KBO Public Search](https://kbopub.economie.fgov.be/kbopub/zoeknummerform.html)). Check its checksum first, as in
  [belgium.md](belgium.md).

## Rate limits

None published. Automated access to the search, ELI, Justel, annex and PDF paths is disallowed by
[robots.txt](https://www.ejustice.just.fgov.be/robots.txt), so an agent should not poll them.

## Gotchas

- ELI and annex pages return HTML made for people. Their markup is undocumented, and the current site design loads its
  assets from `/css_2024/` and `/img_2024/`, which suggests a redesign in 2024; do not build parsers on it.
- A wrong ELI does not return an HTTP error: the site answers 200 with a "no result" message and the help page
  ([ELI help page](https://www.ejustice.just.fgov.be/eliwet/2018/07/19/2018040577/staatsblad)). Do not treat a 200 as
  proof that the law exists.
- The date in the ELI is the promulgation date. The publication date in the Staatsblad is days or weeks later, and the
  entry into force can differ again (the Code of Companies and Associations shows 1 May 2019 and 1 January 2020).
- The Justel note on a text gives the date up to which it was updated, for example "tekstbijwerking tot 03-12-2026".
  Amendments published after that date are not yet in the consolidated text.
- An agent must not invent NUMACs or ELIs. Ask the user for the title and date, and let them look the law up.
- Case law is a different source (Juportal); see [juportal.md](juportal.md).

## Good first questions

- "Give me the link to the current consolidated Code of Companies and Associations."
- "Here is our enterprise number. Where can I see our publications in the Staatsblad annex, and what was the last one?"
- "I pasted article 5:3 of the WVV from Justel. Up to which date is this text updated, and what does it mean for a BV?"
- "Draft a mail to the Justel service asking whether we can reuse consolidated legislation in bulk."
