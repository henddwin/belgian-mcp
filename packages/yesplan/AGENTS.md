# Yesplan for agents

What an AI agent must know before using the `yesplan_*` tools. Sources, all read on 24 December 2026: the Yesplan
manual's [developers overview](https://manual.yesplan.be/en/developers/), [REST API](https://manual.yesplan.be/en/developers/rest-api/),
[Dataviews API](https://manual.yesplan.be/en/developers/dataviews/) and the query language pages
([search queries](https://manual.yesplan.be/en/use/query-language/search-queries/),
[scopes](https://manual.yesplan.be/en/use/query-language/list-scopes/),
[keywords](https://manual.yesplan.be/en/use/query-language/list-keywords/)). Anything marked **unverified** was not
confirmed on a primary source.

## The data model in plain words

From the [developers overview](https://manual.yesplan.be/en/developers/) ("What Are the Core Concepts"):

* **Installation**: one venue or organisation, at its own address `https://<organization>.yesplan.be`.
* **Event**: an occasion that has to be planned: a concert, a play, a meeting. Always has a date, a status and a
  profile. Times come as ISO 8601 with an offset, e.g. `2013-03-28T07:00:00+01:00`.
* **Event group**: events that belong together (a festival, a conference, a concert with its support act); the group
  and its events have "a relation of inheritance" (the manual does not say here which fields are inherited).
* **Location**: where an event takes place on a date (theatre, black box, foyer). An event lists its locations.
* **Contact**: a person, an organisation, or a link between both (artist, booking agency, freelance technician).
  Contacts are booked on events (**contact bookings**).
* **Resource**: material, services and staff used to run an event (microphone, sound engineer, catering). Resources are
  booked on events (**resource bookings**). A **placeholder** is a temporary resource with a role, swapped later for a
  real one. **Price definitions** decide what a booked resource costs; `yesplan_get_costings` reads the result.
* **Custom data field**: a field the venue added itself (capacity, expected attendance, external contact). Readable
  and writable through the API. **System fields** (event name, status, profile, …) can be read but not changed.
* **Dataview**: a dataset a Yesplan user defined (for example all events in a period with their bookings and prices).
  Its result is computed asynchronously and read in pages.
* **Yesplan id**: looks like `2677668865-1351067918`. Every object has one; tools need it to read one object.

Every result object carries a `url` to its full representation; follow it with `yesplan_get_entity` (kind + id).

## The query language

Searches (`yesplan_search_events`, `yesplan_search_entities`) take a query in the Yesplan query language
([search queries](https://manual.yesplan.be/en/use/query-language/search-queries/)):

* Form `keyword:word`, e.g. `name:othello`, `location:theater`, `label:rental`. In the tools, leave out the scope
  (`event:`), because the collection already sets it, as in the manual's example `/api/events/date:28-03-2013`.
* Words match partially and are case-insensitive for text; put words with spaces or `* # : ( )` in double quotes:
  `name:"The Film Festival"`.
* Dates are **always dd-mm-yyyy**, whatever the installation's display setting: `date:28-03-2013`, a range
  `date:15-03-2013 TO 30-03-2013`, or `dateafter:15-03-2013`.
* Dynamic dates: `#today`, `#tomorrow`, `#thisweek` (Monday to Sunday), `#nextweek`, `#thismonth`, `#next7days`,
  `#previous3months`, and so on.
* Find by id only with the keyword: `id:3046435073-1631780039`.
* `""` checks for absence (`location:""`: events without a location), `*` for presence.
* Custom data keywords work as query keywords too, e.g. `production_info_manager:"Sarah Peeters"`.

## Belgian specifics

* Yesplan is a SaaS for venues that plan concerts, plays, meetings and conferences
  ([developers overview](https://manual.yesplan.be/en/developers/)). In Belgian installations, names of locations,
  events and custom data fields are often Dutch or French (**unverified**, varies per venue); the manual itself exists in
  English, Dutch and French. Query scopes and keywords are always English, whatever the user's language.
* Times carry the venue's offset (`+01:00` in winter, `+02:00` in summer for Belgium). Keep the offset when you report a time.
* Many Belgian venues link Yesplan to Ticketmatic for ticketing; the API key list has a "Client" column used only for
  that link ([Managing API Keys](https://manual.yesplan.be/en/administration/integrations/#managing-api-keys)). Ticket
  sales themselves live in the ticketing system, not in Yesplan; capacity or sold counts in Yesplan are usually custom
  data or integration data fields.
* Yesplan does not hold enterprise or VAT numbers as system fields in the manual's samples; if a venue stores them, it
  is in custom data with an installation-specific keyword (**unverified** per installation).

## Rate limits

From the [REST API](https://manual.yesplan.be/en/developers/rest-api/) chapter ("Rate Limitations"): about 200 requests
per minute if you only use URLs with an `{id}`. Query URLs cost more, in proportion to how long the query takes, and
both kinds add up (a token bucket). On a 429 the server returns the error with the `Retry-After` wait; it does not
retry on its own. Prefer one narrow query over many id lookups of a broad one, and dataviews for big exports.

## Gotchas

* **Custom data keywords differ per installation.** The same field (capacity, attendance) may not exist, or have
  another keyword, at the next venue. Read an object's custom data first (`yesplan_get_custom_data`) to learn them.
* Query results are paged. Read `next_page` until it is null before saying "these are all". Pages expire (see
  `next_page_expires`); start again if one has expired.
* Converted "remote data" number fields may still come back as JSON strings while a deprecated system setting is on;
  the manual describes the header `X-No-String-Wrap-Numeric-Remote-Info-Value` to opt out. This server does not send it,
  so treat such values as possibly strings.
* Fields of type Contact, Resource, Labels, Derived, Label and Remote info cannot be changed through the API.
* Dataview results are snapshots from their creation time, cached for a while (requests in that window get the cached
  result) and removed 15 minutes after the cache time; then you get a 404 and must request a new one.
* A 404 on a query URL can simply mean a typo in the collection or the query.
* Deleting the user behind the key breaks the integration; that is a Yesplan admin action, not something the agent does.

## Before you write

The write tool exists only with `YESPLAN_ALLOW_WRITE=1`. Before calling it, tell the user exactly what will change and
get a yes.

* `yesplan_update_custom_data` overwrites custom data field values on one event, event group, contact, location,
  resource, resource booking or placeholder. Planners see the new value at once and the old value is gone. Values must
  match the field type (string, number, `"Yes"`/`"No"`, an existing dropdown option, an array of checkbox options, ISO
  date `2013-12-01`, time `14:08`); attachment fields only take links.

## Good first questions

* "Is the Yesplan connection working?"
* "What is planned this week, per location?" (`yesplan_search_events` with `date:#thisweek`)
* "What are the expected and actual attendance of event X?" (custom data)
* "Which contacts are booked on this event?" (`yesplan_search_entities` on `contactbookings`; the right query keyword
  to filter bookings by event is **unverified**: check the [keyword list](https://manual.yesplan.be/en/use/query-language/list-keywords/))
* "What does this production cost, per resource group?" (`yesplan_get_costings` with `summarized`)
