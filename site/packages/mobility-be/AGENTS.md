# Belgian mobility and calendar data for agents

This server answers calendar and "how do I get there and park" questions with public data. It cannot book, reserve
or change anything. For trains, STIB, De Lijn and TEC timetables, KBO, addresses, weather and air quality, use
[mcp-belgium](https://github.com/lacausecrypto/mcp-belgium) instead; this server does not duplicate it.

## The data model in plain words

* **Legal public holidays.** Belgium has ten: 1 January, Easter Monday, 1 May, Ascension Day, Whit Monday, 21 July,
  15 August, 1 November, 11 November and 25 December
  ([werk.belgie.be](https://werk.belgie.be/nl/themas/feestdagen-en-verloven/feestdagen)). This server computes them
  locally (Easter by the Gregorian algorithm) and flags them `legalPaidHoliday`. OpenHolidays also lists Easter Sunday
  and Whit Sunday; those are Sundays, not extra paid days.
* **School holidays** belong to a **community**, not a region: `BE-NL` (Flemish community, Dutch-language schools,
  also in Brussels), `BE-FR` (French community, French-language schools, also in Brussels) and `BE-DE`
  (German-speaking community). The Flemish and French calendars differ for several breaks, so a Brussels question
  needs to know the language of the school.
* **Shared mobility** follows the GBFS standard ([gbfs.org](https://gbfs.org/specification/)). A *system* is one
  operator in one area. *Docked* systems have stations with docks or hubs (Blue-bike, Villo!, Velo Antwerpen,
  Li Bia Velo, nextbike, Donkey Republic). *Free-floating* systems have vehicles parked anywhere (Dott, Lime, Bolt,
  Voi, Bird, Felyx). Getaround is car sharing. Get the `system_id` from `mobility_be_list_shared_mobility_systems`.
* **Ghent parking**: one row per city car park (free spaces, capacity, open now, temporarily closed, LEZ category) and
  per monitored bike parking. Ghent is the only city wrapped here; Brussels open data is in mcp-belgium.

## Belgian specifics

* A legal holiday that falls on a **Sunday** must be replaced by a working day; one on another usual inactive day
  (often Saturday) too. The joint committee, the works council, or an agreement in the company sets that day, and
  otherwise it is the first ordinary working day after the holiday. The employer posts the replacement days before
  15 December of the previous year ([werk.belgie.be](https://werk.belgie.be/nl/themas/feestdagen-en-verloven/feestdagen)).
  `mobility_be_count_working_days` therefore lists weekend holidays separately and does not subtract a replacement
  day: ask the user which day their company uses.
* Some sectors move a legal holiday to another date: in the steel industry (joint committee 104) 11 November is
  replaced by 1 December ([werk.belgie.be](https://werk.belgie.be/nl/themas/feestdagen-en-verloven/feestdagen)).
  The working-day count does not apply such sector rules.
* Extra holidays beyond the ten can be added per sector or per company, and they fall outside the holiday law
  ([werk.belgie.be](https://werk.belgie.be/nl/themas/feestdagen-en-verloven/feestdagen); its example is a community
  holiday in joint committee 111). The community holidays themselves (11 July Flemish, 27 September French,
  15 November German-speaking community) are **unverified** here. Do not add any of them to a working-day count unless
  the user says their company observes them.
* Station and street names come in Dutch, French or both (Villo! uses both languages). Search with part of the name,
  in either language.
* Coordinates are WGS84 decimal degrees. The tools reject points far outside Belgium.

## Limits and caching

* Identical upstream answers are cached for `MOBILITY_BE_CACHE_SECONDS` (default 60). Station and vehicle counts change
  every minute; the cache keeps a burst of calls from hitting the operators.
* OpenHolidays accepts `validTo` at most 1095 days after `validFrom` (observed on the live API; not documented). The tools split
  nothing for you: they return a clear error if the range is longer.
* Opendatasoft returns at most 100 records per call (documented in the Explore v2.1 OpenAPI definition); the client
  pages with `offset`. The Ghent datasets had 15 car parks and 1 bike parking on 24 December 2026.
* Large free-floating feeds (Lime, Bolt, Dott in Brussels) hold thousands of vehicles. `mobility_be_find_vehicles`
  always filters by a radius around a point and lists only the nearest few.

## Gotchas

* **Stale stations.** `stale: true` means the station last reported more than 180 minutes ago. On 24 December 2026
  many Blue-bike stations had a `last_reported` time months or years old, so treat those counts as uncertain
  (**unverified** whether they are live). Villo! keeps removed or planned stations in its feed with
  `is_installed = false`; they are hidden unless `include_out_of_service` is true.
* GBFS 2.x and 3.0 differ: 2.x uses `num_bikes_available` and POSIX timestamps, 3.0 uses `num_vehicles_available`,
  RFC 3339 timestamps and names as a list of translations. The tools return one shape for both.
* `batteryPercent` is derived from GBFS `current_fuel_percent`, which the spec defines as a fraction from 0 to 1.
* Vehicle ids are not returned: GBFS requires operators to rotate them for privacy, so they are useless for tracking.
* An operator can drop or move a feed at any time. The tools then return the HTTP status (for example 404 or 410) and
  the operator's message; they do not invent data.
* OpenHolidays does not carry every community equally far ahead. On 24 December 2026 it had BE-NL school holidays up
  to the end of August 2029, BE-FR up to the start of summer 2027 and BE-DE only up to August 2026. When a community has no rows,
  the tools say so in `communitiesWithoutData` (list) or `communitiesWithoutSchoolData` (check_date); do not read that
  as "schools are open".
* A feed can answer and still be empty. On 24 December 2026 Lime Brussels and Bird Antwerp listed zero vehicles and
  Donkey Republic Kortrijk & Leiedal zero stations. Check `vehiclesInFeed` (find_vehicles) or `stationsInFeed`
  (find_stations) before telling a user there is nothing nearby.
* The Ghent car park feed is not always consistent: on 24 December 2026 B-Park Dampoort reported more available spaces
  (170) than its total capacity (120), and both B-Park rows gave "?" as road name (returned as `address: null`).
  The tools pass the numbers through as published.
* `mobility_be_find_vehicles` can only place vehicles that have coordinates. GBFS lets a vehicle parked at a station
  omit them; those are counted in `vehiclesWithoutCoordinates`.
* School holiday dates come from the community-maintained OpenHolidays dataset (**unverified** per year). Before a user
  plans staff or a campaign around a date, point them to the education department's own calendar.
* `mobility_be_list_public_holidays` returns `legalHolidaysMissingUpstream` when OpenHolidays lacks one of the ten
  legal holidays in the range. If that list is not empty, trust the legal list.

## Good first questions

* "How many working days are there between 1 March and 30 June 2027?" (`mobility_be_count_working_days`)
* "Is 11 November 2027 a working day, and are schools off that week?" (`mobility_be_check_date`)
* "When are the Flemish and French school holidays this spring?" (`mobility_be_list_school_holidays`)
* "Which legal holidays fall on a weekend in 2027, so we need replacement days?" (`mobility_be_list_public_holidays`)
* "Are there Blue-bikes at Gent-Sint-Pieters right now?" (`mobility_be_find_stations` with `bluebike` and the station's coordinates)
* "Is there a free Villo! dock near Rue du Lombard?" (`mobility_be_find_stations` with `bruxelles`)
* "How many shared scooters are within 500 m of our shop on the Korenmarkt?" (`mobility_be_find_vehicles`)
* "Where can our visitors park near the Vrijdagmarkt, and how full is it?" (`mobility_be_list_ghent_car_parks`)
