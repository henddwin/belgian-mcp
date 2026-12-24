# VDAB open data for agents

What an AI agent should know before using the `vdab_*` tools. Everything here is read-only public data: you can
look things up, never change anything at VDAB.

## What this server can and cannot answer

* **Can**: what an occupation involves in the Flemish standard (Competent), which competences, skills, knowledge
  items and soft skills belong to it, other titles for the same job, and what changed in a new Competent release.
  Also: which VDAB events (job fairs, info sessions) are coming up, where and when.
* **Cannot**: VDAB vacancies, training courses, candidate CVs or profiles. Those APIs need a VDAB partner agreement
  ([Vacature API conditions](https://extranet.vdab.be/api-center-excellence-coe/vacatures-ophalen-met-de-vacatures-api)).
  If the user asks for vacancies or trainings, say so plainly and point them to vdab.be; do not guess or scrape.

## The data model in plain words

All facts in this section come from VDAB's page
[Competent-data afnemen met Competent 2 API](https://extranet.vdab.be/api-center-excellence-coe/competent-data-ophalen-met-competent-api)
and the OpenAPI file on the [open data portal](https://developer.vdab.be/opendata/product/467), unless stated.

* **Competent** is the standard language for occupations and competences in Belgium, and a database of
  occupational profiles maintained by VDAB.
* **Release**: Competent gets a new numbered release several times a year. Every call is made against one release;
  `current` means the release in force. `vdab_get_competent_release` with `current` tells you its number and date.
* **Occupational profile** (*beroepscompetentieprofiel*, type `occupationalprofiles`, codes like `OP-202`): one
  occupation. It has a title, description, working context and a public URL. Its building blocks are:
  * **alternative names**: other job titles for the same occupation (useful to map a job ad title to a profile);
  * **technical competences** (essential and optional): each one is a **skill** with zero or more **knowledge
    items** and zero or more **behavioural indicators**;
  * **soft skills**, **digital skills** and **proofs of learning**. Digital skills cannot be requested through the
    API yet.
* Further classifications: **economic sectors**, **areas of interest** and **regions**.
* **ID versus code**: every item has an ID (a UUID) and a code. The ID is unique and stays the same across releases;
  the code can differ per release and is meant for people. Store IDs, show codes. VDAB's own example: the
  occupational profile for a nurse (*verpleegkundige*) has ID `cee9ee58-43a9-4300-b6c4-8bf1f7b59c28` and code
  `OP-202`.
* **Texts** are multilingual objects with `nl`, `fr`, `en` and `de`. In VDAB's published example only `nl` and `fr`
  are filled; the server drops empty languages.
* **Deltas** (`vdab_list_competent_changes`): per item what happened compared with the previous release: CREATE,
  UPDATE, DELETE or REPLACE. A REPLACE lists replacement IDs, one marked `mostLikely`.
* **Events** (`vdab_list_events`): one row per session of an event, with the organiser's `organisation_id` and
  `company_id`, a date in the form `2025-06-24 08:00:00`, an online flag or an address, and a public URL on vdab.be
  (field descriptions from the [Evenementen OpenAPI file](https://developer.vdab.be/opendata/product/469)).

## How to use the tools well

1. Turn the user's words into IDs with `vdab_search_competent`. Search in Dutch: VDAB's content is Dutch first.
   Restrict `entityTypes` to `["OCCUPATIONAL_PROFILE", "ALTERNATIVE_NAME"]` when the user names a job.
2. Open the item with `vdab_get_competent_item` (type plus ID). For a technical competence this gives the full skill,
   knowledge and behavioural indicators in one call.
3. Use `vdab_list_competent_items` only to browse or export a whole list; it pages (default 20, max 100 here).
4. When the user keeps their own job descriptions or skills matrix, compare their stored IDs with
   `vdab_list_competent_changes` after each new release.

## Belgian specifics

* VDAB is the public employment and training service of Flanders; this server covers only VDAB's data, not the
  employment services of the other regions.
* VDAB calls Competent the standard language for occupations and competences in Belgium. Since January 2026
  employers who publish vacancies on vdab.be, also through the Vacature Posting API, can add the occupations, skills
  and knowledge items of the Competent 2.0 standard
  ([Vacature Posting API documentation](https://extranet.vdab.be/api-center-excellence-coe/technische-documentatie)).
* Events are Flemish, mostly in Dutch (`language` defaults to `nl` per the OpenAPI file).

## Rate limits

The Developer plan on the open data portal allows 2000 calls per minute per API, as shown on the
[Competent 2](https://developer.vdab.be/opendata/product/467) and
[Evenementen](https://developer.vdab.be/opendata/product/469) product pages. The server caches identical calls for
five minutes by default.

## Gotchas

* There is no test environment for Competent 2; every call hits the live API.
* The HAL `_links` VDAB returns can point to a different host and path than the public API base. In VDAB's example a
  self link reads `https://api.vdab.be/competent/api/external/v2/releases/3.23/...` while the call went to
  `https://api.vdab.be/services/opendata/competent/v2/releases/current/...`
  ([example PDF](https://extranet.vdab.be/system/files/media/bestanden/2025-09/20250902_voorbeeld%20-%20Competent%202%20API.pdf)).
  Do not fetch those links directly; use the tools with the ID instead.
* `current` in a link resolves to a concrete number (3.23 in the example). If you store a result, store the release
  number with it.
* `usedInOccupationalProfiles` as a list filter exists only for technical competences, soft skills and alternative
  names. The OpenAPI file contradicts itself on the default: the schema says `USED`, the parameter text says all
  items are returned when it is left out (unverified which one holds). Pass `ALL` when you need every item, `USED`
  when you only want items that appear in an occupational profile.
* `vdab_list_events` gets every upcoming event from VDAB and filters by text, place and date locally. Organiser
  filters (`companyId`, `organisationId`) are applied by VDAB.
* An error mentioning HTTP 401 means the key is missing or wrong; 403 usually means the application is not
  subscribed to that API product; 404 means the release or ID does not exist.

## Good first questions

* "Which competences and knowledge does VDAB list for a *heftruckchauffeur*?"
* "Write a job ad for a kitchen helper using the Competent occupational profile, and give the Competent codes."
* "Is 'Voedselveilig en hygiënisch werken' used in any occupational profile in the current release?"
* "What changed in the current Competent release for occupational profiles?"
* "Which VDAB job fairs are there in Gent next month?"
