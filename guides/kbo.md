# KBO / BCE (Crossroads Bank for Enterprises)

## What it is

The official register of every Belgian company, sole trader and establishment unit, run by the FPS Economy
([economie.fgov.be](https://economie.fgov.be/en/themes/enterprises/crossroads-bank-enterprises)). It is the source of
truth for "does this enterprise number exist, what is its legal name, address, legal form, status and activity codes".

## Ways in

| Channel | What | Cost | Source |
|---|---|---|---|
| Public Search web service | Look up entities by enterprise/establishment number, name, address, activity, authorisation; includes discontinued entities that were active when they stopped | Free account after online registration; free of charge since 15 October 2026 (older third-party pages that quote a per-request price are out of date) | [service page](https://economie.fgov.be/en/themes/enterprises/cbe-my-enterprise/services-everyone/cbe-public-search-web-service), [CBE news 15.10.2026](https://economie.fgov.be/en/themes/enterprises/crossroads-bank-enterprises) |
| Open Data file | CSV with limited data on all active entities; full file plus update files, each kept 31 days; portal or SFTP | Free, daily | [FPS Economy](https://economie.fgov.be/en/themes/enterprises/crossroads-bank-enterprises/services-everyone/public-data-available-reuse), [CBE Open Data page](https://economie.fgov.be/en/themes/enterprises/crossroads-bank-enterprises/services-everyone/public-data-available-reuse/cbe-open-data), [download portal](https://kbopub.economie.fgov.be/kbo-open-data) |
| Complete reuse file | Active and stopped entities, more fields | Free non-commercial, €30,000/year commercial, licence needed | [FPS Economy](https://economie.fgov.be/en/themes/enterprises/crossroads-bank-enterprises/services-everyone/public-data-available-reuse) |
| Public Search website | Human lookup | Free | [kbopub](https://kbopub.economie.fgov.be/kbopub/new.html?lang=en) |

## Auth

Public Search web service: account + login after accepting the terms. The technical details (SOAP or REST, auth
scheme) are in a cookbook PDF linked from the [service page](https://economie.fgov.be/en/themes/enterprises/cbe-my-enterprise/services-everyone/cbe-public-search-web-service): **unverified** here.
Open Data: free sign-up on [kbopub](https://kbopub.economie.fgov.be/kbo-open-data) and acceptance of the
[licence](https://economie.fgov.be/sites/default/files/Files/Entreprises/BCE/Licence-BCE-Open-Data-Conditions-d-utilisation.pdf);
SFTP access on request to kbo-bce-webservice@economie.fgov.be
([CBE Open Data page](https://economie.fgov.be/en/themes/enterprises/crossroads-bank-enterprises/services-everyone/public-data-available-reuse/cbe-open-data)).

## MCP servers

This repo has a server over the Open Data file: [packages/kbo](../packages/kbo) (read-only, local CSV files,
no network; see its README for the licence conditions). No official server from the FPS Economy.
Community and hosted options (none reviewed for quality):

- [mcp-einvoicing-be](https://pypi.org/project/mcp-einvoicing-be/0.1.0/): KBO lookup + Peppol participant lookup + UBL validation.
- [Busibee MCP](https://mcpservers.org/servers/busibee-mcp): hosted, registry + annual accounts + Peppol status (the listing page refused our automated check on 24 December 2026: **unverified**).
- [OpenRegistry Belgium skill](https://raw.githubusercontent.com/sophymarine/openregistry/main/skills/per-country/belgium-kbo-bce/SKILL.md): multi-country registry server.

## Data model in plain words

- **Enterprise** (10-digit number, format `(0|1)ddd.ddd.ddd`,
  [FPS format explanation](https://economie.fgov.be/sites/default/files/Files/Entreprises/CBE/Format-identification-numbers-explanation.pdf)):
  the legal entity or sole trader. Has a status, juridical situation, legal form, start date, names (in NL/FR/DE)
  and a registered address; a sole trader has no published address at enterprise level, only at its establishment
  units ([cookbook 2.6](https://economie.fgov.be/sites/default/files/Files/Entreprises/BCE/Cookbook-BCE-Open-Data.pdf)).
- **Establishment unit**: a physical place where the enterprise works (shop, site). Own number, own address.
- **Activities**: NACE-BEL codes (versions 2003, 2008, 2025) per enterprise and per establishment
  ([cookbook 2.8](https://economie.fgov.be/sites/default/files/Files/Entreprises/BCE/Cookbook-BCE-Open-Data.pdf)).
- **Functions**: founders and persons with a legal function in the entity, shown in Public Search
  ([FPS Economy](https://economie.fgov.be/en/themes/enterprises/cbe-my-enterprise/services-everyone/cbe-public-search)).
  Not in the Open Data file ([catalogue](https://economie.fgov.be/sites/default/files/Files/Entreprises/BCE/Catalogue-des-donnees-reutilisables-BCE-opendata.pdf)).
  Personal data may not be reused for direct marketing
  ([FPS Economy](https://economie.fgov.be/en/themes/enterprises/cbe-my-enterprise/services-everyone/cbe-public-search-web-service)).
- **Denominations**: legal name, commercial names, abbreviations.

## Belgian specifics

- The enterprise number is the VAT number without `BE`. Validate the mod-97 checksum before calling
  ([belgium.md](belgium.md)).
- Companies that had not adapted their articles to the Code of Companies and Associations by 1 January 2024 were
  converted by law into the matching new form ([IBR-IRE](https://www.ibr-ire.be/nl/regelgeving-en-publicaties/rechtsleer/technische-nota-s/technische-notas-detail-page/aanpassing-van-de-statuten-aan-het-wvv)).
  The Open Data file has a separate `JuridicalFormCAC` column with the form to read while the articles are not yet
  adapted ([cookbook 2.3](https://economie.fgov.be/sites/default/files/Files/Entreprises/BCE/Cookbook-BCE-Open-Data.pdf)).
- Annual accounts are not in KBO; they are at the National Bank's Central Balance Sheet Office ([NBB](https://nbb.be/en/when-file)).

## Rate limits

- Web service: no limit published on the service page (**unverified**).
- Public Search website: max 200 results per search; systematic downloading and reuse are prohibited
  ([FPS Economy](https://economie.fgov.be/en/themes/enterprises/cbe-my-enterprise/services-everyone/cbe-public-search)).
  Do not scrape it from an agent.

## Gotchas

- Changes show up in the web service the next day, not live
  ([FPS Economy](https://economie.fgov.be/en/themes/enterprises/cbe-my-enterprise/services-everyone/cbe-public-search-web-service)).
- The free Open Data file holds active entities only, without history; a stopped customer will be missing, not
  marked stopped ([cookbook 1.4](https://economie.fgov.be/sites/default/files/Files/Entreprises/BCE/Cookbook-BCE-Open-Data.pdf)).
- For bulk enrichment, load the Open Data CSV locally and query it, instead of calling the web service per row.

## Good first questions

- "Is BE0xxx.xxx.xxx a valid, active company? What is its legal name and address?"
- "Which of my customers in the accounting package have a stopped enterprise number?"
- "What is the NACE activity of this supplier?"
