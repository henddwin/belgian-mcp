# De Lijn for agents

This server reads De Lijn's open data: the stops, lines, timetables, real-time passages, detours and messages of the
Flemish bus and tram network. It cannot plan a journey from A to B and cannot buy tickets. Attribute De Lijn as the
source when you show its data.

## The data model in plain words

* **Entity** (`entiteitnummer`): one of De Lijn's regional operating units. `delijn_list_entities` lists them with
  number, code and name, for example `1` / `A` / `Antwerpen` in De Lijn's own sample. The entity number is part of
  every stop key and every line key.
* **Stop** (`halte`): identified by entity number plus stop number (`haltenummer`). The stop number is the number De Lijn
  shows for the stop (that it matches the number on the stop sign is unverified). Stops have a short name, a long name that includes the municipality, coordinates, an
  accessibility list and a classification (REGULIER, TIJDELIJK, FLEX, COMBI).
* **Line** (`lijn`): identified by entity number plus internal line number (`lijnnummer`). The number on the vehicle is
  the public line number (`lijnnummerPubliek`), which can differ from the internal one, and the same public number can
  exist in more than one entity. Lines have a vehicle type, a service type, a transport region and validity dates.
* **Line direction** (`lijnrichting`): a line in one direction, HEEN (outbound) or TERUG (return). Timetables,
  real-time, stops of a line and line disruptions all need entity + line number + direction.
* **Trip** (`rit`): one run of a vehicle on a line direction, identified by a trip number (`ritnummer`) on an
  operating day.
* **Passage** (`doorkomst`): one trip at one stop, with the scheduled time and, when real-time is known, the expected
  time and vehicle number. `predictionStatussen` says whether the time is REALTIME, GEENREALTIME, VERSTREKEN (passed)
  or GESCHRAPT (cancelled); `status` is CANCELLED when the trip does not run.
* **Detour** (`omleiding`) and **disruption** (`storing`): the same shape, with title, description, period, the line
  directions involved and the stops that are not served. Detours are planned (works, events), disruptions are not.
* **Message** (`bericht`): traveller texts per language code with a period and the lines and stops concerned.
* **Notes** (`ritNotas`, `doorkomstNotas`, `dienstregelingNotas`): short texts attached to trips, passages or the
  timetable, for example "rijdt via ...". The departures and timetable tools return them as `tripNotes`,
  `passageNotes` and `timetableNotes`.

## How to answer common questions

1. The user names a stop: `delijn_search_stops` (add `near` when you know where the user is), then use the `entity`
   and `stopNumber` from the result.
2. The user names a line: `delijn_search_lines`, check the description, then use `entity`, `lineNumber` (internal)
   and `direction`.
3. The user gives an address: this server does not geocode. Get coordinates elsewhere, then call
   `delijn_find_stops_nearby`.
4. "Next bus": `delijn_get_stop_departures`. "Tomorrow at 7:30": `delijn_get_stop_timetable` with `date` and `fromTime`.
5. "Is it diverted": `delijn_list_stop_disruptions` or `delijn_list_line_disruptions` for one stop or line,
  `delijn_list_detours` with `contains` (a town name) for an area.

## Belgian specifics

* All times are Belgian local time (Europe/Brussels). The tools default `date` to today in Belgium, not in UTC.
* De Lijn's field values and many texts are in Dutch. Detour and message texts can carry several languages, keyed by
  language code; prefer the user's language when it is present.
* Stop language (`taal`) is NEDERLANDS, FRANS or TWEETALIG, which matters around Brussels and the language border.
* The municipality number in this data is De Lijn's own number, not the NIS code and not a postcode. Get it from
  `delijn_list_municipalities`.
* Lines carry a transport region (vervoerregio) code, for example `VR` for Vlaamse Rand in De Lijn's sample.
  `delijn_list_transport_regions` translates the codes.
* De Lijn only covers Flanders (and lines into Brussels and Wallonia). For Brussels STIB/MIVB, Walloon TEC or NMBS/SNCB
  trains, use other sources.

## Licence

The data is under the Free Open Data Licence Flanders v1.0: free re-use, commercial use included, with attribution.
Name De Lijn as the source and do not present the answer as official De Lijn information.

## Limits and caching

* De Lijn applies call limits per subscription and can raise them on request. The exact numbers are unverified.
  On HTTP 429 the error includes `Retry-After` when De Lijn sends it; wait before trying again.
* The server caches stops, lines, timetables and reference data for `DELIJN_CACHE_SECONDS` (default 300). Real-time,
  trips, detours, disruptions and messages are never cached.
* `delijn_list_detours` accepts at most a one-month period, as the API documents.

## Gotchas

* The public line number is not the key. Always pass the internal `lineNumber` from a search or line result.
* The same public line number can exist in several entities. Check `description` before you pick one.
* `delijn_find_stops_nearby` may return `entity: null` when De Lijn's answer carries no stop link; look the stop up
  with `delijn_search_stops` in that case.
* `delayMinutes` is null when there is no real-time prediction. A null delay is "unknown", not "on time".
* The real-time and timetable answers for a whole day can be large. Use `limit`, `fromTime`, `lineNumber` and
  `stopNumber` to keep them small.
* The exact timestamp format is unverified (see the README). If times look like dates only, `delayMinutes` and
  `minutesUntil` are null and time filters return a `warning`; do not report delays or countdowns then.

## Good first questions

* "Which stops are within 500 metres of 51.0543, 3.7174?"
* "When does the next tram leave from Gent Korenmarkt?"
* "Is line 4 in Antwerpen diverted this week?"
* "What is the first bus after 07:30 tomorrow at stop 306938?"
* "Which De Lijn lines serve Aalter, and which of its stops are wheelchair accessible?"
