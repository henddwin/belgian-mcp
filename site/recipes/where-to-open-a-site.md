# Where should we open a new site?

**Question:** "We are choosing between three addresses for a new shop (or office, or depot) in Flanders. Which one is
best reachable by public transport and shared bikes, what grid connection can we expect, and does the address
really exist?"

## Servers and why

| Server | Why |
|---|---|
| [basisregisters](../packages/basisregisters/AGENTS.md) | Official address, coordinates, parcel and building. Flanders (address register) and Brussels (geocoding). |
| [delijn](../packages/delijn/AGENTS.md) | Bus and tram stops nearby and how often they are served. |
| [mobility-be](../packages/mobility-be/AGENTS.md) | Shared bikes and scooters nearby; Ghent car parks. |
| [fluvius](../packages/fluvius/AGENTS.md) | Grid operator, digital meters, EV charge points, energy use by sector in the municipality. |
| [belgium](../packages/belgium/AGENTS.md) | Postcode to municipality, province and region. |

## Steps

Per candidate address:

1. `basisregisters_match_address` with `street`, `houseNumber`, `postcode`. A score below 100 means the register
   corrected something; show the official form. Status `gehistoreerd` means the address no longer exists.
2. `basisregisters_geocode_address` with `query: "Veldstraat 12, 9000 Gent"` for WGS84 `latitude` and `longitude`.
3. Optional: `basisregisters_list_building_units` with `addressId`, then `basisregisters_get_building_unit` and
   `basisregisters_get_building` for the building status and function; `basisregisters_list_parcels` for the CaPaKey.
4. `belgium_get_postcode` with `postcode` for municipality, province and region.
5. Public transport: `delijn_find_stops_nearby` with `latitude`, `longitude`, `radiusMeters: 500`. For the two closest
   stops, `delijn_get_stop` (lines serving it) and `delijn_get_stop_timetable` with a weekday `date`, `fromTime:
   "07:00"`, `toTime: "09:00"` to count morning departures.
6. Shared mobility: `mobility_be_list_shared_mobility_systems` with `city`, then `mobility_be_find_stations` with
   `system_id`, `latitude`, `longitude`, `radius_m: 500`, and `mobility_be_find_vehicles` for free-floating systems.
   In Ghent also `mobility_be_list_ghent_car_parks` with the coordinates.
7. Energy: `fluvius_get_grid_operator` with `postcode`; `fluvius_count_access_points` with `postcode` (digital meter
   share); `fluvius_summarize_ev_charge_points` with `postcode`; `fluvius_get_street_consumption` with `municipality`
   and `street` for typical use per connection in that street.

## Joining the data

- Address → coordinates (WGS84 from geocoding) → every distance-based call.
- Address → postcode → Fluvius postcode tools; → municipality name (Dutch, as Fluvius spells it) → Fluvius
  municipality tools.
- De Lijn municipality numbers are not NIS codes and not postcodes. Only use them through `delijn_list_municipalities`.

## Belgian gotchas

- Coverage: the address register and Fluvius are Flanders only; geocoding covers Flanders and Brussels; De Lijn covers
  Flanders. For a Walloon or Brussels address, say which parts cannot be answered (TEC, STIB, Sibelga, ORES are not
  wrapped here).
- Register coordinates are Lambert 72 metres; use the WGS84 values from geocoding for distances and map links.
- Shared-bike station data can be stale (`stale: true`) and some feeds are empty; check `stationsInFeed` before saying
  "nothing nearby".
- Fluvius data is aggregated per postcode or street, never per address, and the newest year can lag up to a year. The
  actual connection capacity of a building is only known through Fluvius itself.
- Municipal mergers on 1 January 2025 can change names between years in Fluvius data.

## What to show

One column per candidate: official address, region, stops within 500 m and morning departures, shared bikes and
scooters nearby, grid operator and gas type, digital meter share, EV charge points in the postcode. Then a short,
reasoned ranking for the user's stated priorities. Sources: "Basisregisters Vlaanderen", "De Lijn open data", "Fluvius
open data, last updated `<modified>`", as their licences require.

## Never without asking

- Nothing here writes. Do not contact landlords, Fluvius or the municipality on the user's behalf.
