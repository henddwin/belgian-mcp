# KBO / BCE (Crossroads Bank for Enterprises)

## What it is

The official register of every Belgian company, sole trader and establishment unit, run by the FPS Economy
([economie.fgov.be](https://economie.fgov.be/en/themes/enterprises/crossroads-bank-enterprises)). It is the source of
truth for "does this enterprise number exist, what is its legal name, address, legal form, status and activity codes".

## Ways in

| Channel | What | Cost | Source |
|---|---|---|---|
| Public Search web service | Look up one entity by enterprise/establishment number, name, address, activity, authorisation | Free account after online registration (FPS page); a third-party blog quotes €50 per 2,000 requests: **conflict, unverified** | [FPS Economy](https://economie.fgov.be/en/themes/enterprises/cbe-my-enterprise/services-everyone/cbe-public-search-web-service), [kyckr](https://www.kyckr.com/blog/belgium-company-registry-cbe-2025-update) |
| Open Data file | CSV with limited data on all active entities; full file plus update files | Free, daily | [FPS Economy](https://economie.fgov.be/en/themes/enterprises/crossroads-bank-enterprises/services-everyone/public-data-available-reuse), [download portal](https://kbopub.economie.fgov.be/kbo-open-data) |
| Complete reuse file | Active and stopped entities, more fields | Free non-commercial, €30,000/year commercial, licence needed | [FPS Economy](https://economie.fgov.be/en/themes/enterprises/crossroads-bank-enterprises/services-everyone/public-data-available-reuse) |
| Public Search website | Human lookup | Free | [kbopub](https://kbopub.economie.fgov.be/kbopub/new.html?lang=en) |

## Auth

Public Search web service: account + login after accepting the terms. The technical details (SOAP or REST, auth
scheme) are in a cookbook PDF linked from the [service page](https://economie.fgov.be/en/themes/enterprises/cbe-my-enterprise/services-everyone/cbe-public-search-web-service): **unverified** here.
Open Data: free sign-up on [kbopub](https://kbopub.economie.fgov.be/kbo-open-data).

## MCP servers

No official one. Community and hosted options (none reviewed for quality):

- [mcp-einvoicing-be](https://pypi.org/project/mcp-einvoicing-be/0.1.0/): KBO lookup + Peppol participant lookup + UBL validation.
- [Busibee MCP](https://mcpservers.org/servers/busibee-mcp): hosted, registry + annual accounts + Peppol status.
- [OpenRegistry Belgium skill](https://raw.githubusercontent.com/sophymarine/openregistry/main/skills/per-country/belgium-kbo-bce/SKILL.md): multi-country registry server.

## Data model in plain words

- **Enterprise** (10-digit number): the legal entity or sole trader. Has a status (active/stopped), legal form,
  start date, names (in NL/FR/DE), registered address.
- **Establishment unit**: a physical place where the enterprise works (shop, site). Own number, own address.
- **Activities**: NACE-BEL codes per enterprise and per establishment.
- **Functions**: directors and other roles (personal data; not for direct marketing,
  [FPS Economy](https://economie.fgov.be/en/themes/enterprises/cbe-my-enterprise/services-everyone/cbe-public-search-web-service)).
- **Denominations**: legal name, commercial names, abbreviations.

## Belgian specifics

- The enterprise number is the VAT number without `BE`. Validate the mod-97 checksum before calling
  ([belgium.md](belgium.md)).
- Legal forms were converted automatically on 1 January 2024; KBO shows the new form
  ([FPS Economy](https://economie.fgov.be/en/themes/enterprises/crossroads-bank-enterprises)).
- Annual accounts are not in KBO; they are at the National Bank's Central Balance Sheet Office ([NBB](https://nbb.be/en/when-file)).

## Rate limits

- Web service: not published on the service page (**unverified**).
- Public Search website: max 200 results per search; systematic downloading and reuse are prohibited
  ([FPS Economy](https://economie.fgov.be/en/themes/enterprises/cbe-my-enterprise/services-everyone/cbe-public-search)).
  Do not scrape it from an agent.

## Gotchas

- Changes show up in the web service the next day, not live
  ([FPS Economy](https://economie.fgov.be/en/themes/enterprises/cbe-my-enterprise/services-everyone/cbe-public-search-web-service)).
- The free Open Data file holds active entities only; a stopped customer will be missing, not marked stopped.
- For bulk enrichment, load the Open Data CSV locally and query it, instead of calling the web service per row.

## Good first questions

- "Is BE0xxx.xxx.xxx a valid, active company? What is its legal name and address?"
- "Which of my customers in the accounting package have a stopped enterprise number?"
- "What is the NACE activity of this supplier?"
