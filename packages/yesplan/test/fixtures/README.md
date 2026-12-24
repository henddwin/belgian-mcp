# Test fixtures

Every file here is a sample from the official Yesplan manual, read on 24 December 2026, unless it says "made by
hand". The manual shortens its samples with "✃" or "…"; those cut-off ends are closed here so the files are valid
JSON, and nothing was added in their place. Host names are the manual's own example installation
(`theater.yesplan.be`). Nothing comes from a real account, and the manual's sample API keys are not used anywhere.

From [REST API](https://manual.yesplan.be/en/developers/rest-api/):

* `events-date.json`: `GET /api/events/date:28-03-2013` (section "Example"), shortened after `locations`.
* `location.json`: `GET /api/location/803222785-1347529798` (section "Example"), `costmodels` cut to its first entry as in the manual.
* `event-customdata.json`: `GET /api/event/{id}?customdata_keywords=xls_prognose,xls_opkomst` (section "Entity with Custom Data Variations").
* `customdata-keywords.json`: `GET /api/event/{id}/customdata?keywords=...` (section "Custom Data Limited to Specific Keywords").
* `customdata-valuesonly.json`: `GET /api/event/{id}/customdata?valuesonly` (section "Custom Data Limited to Values Only"), cut where the manual cuts it.
* `events-page1.json`, `events-page2.json`: `GET /api/events` and its second page (section "Pagination"). The manual
  shows `"name": "New Event"` for the first event only and elides the rest.

From [Dataviews API](https://manual.yesplan.be/en/developers/dataviews/):

* `dataview-running.json`: the answer to `POST /api/dataviewresult/289503489-1510822734/json` while it runs.
* `dataview-ready.json`: the status of a ready result (`GET .../json/335990017/status`).

Made by hand:

* `dataview-rows.json`: the manual shows no sample of the rows of a dataview result (their shape depends on how the
  user defined the dataview). This is a plainly fake two-row array, only used to check that the tool passes the body on.
