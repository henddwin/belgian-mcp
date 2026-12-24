# Basisregisters Vlaanderen and Geopunt for agents

This server reads the official Flemish address and building register and two Geopunt services. All data is public
and the server cannot change anything. Use it whenever a question depends on whether an address really exists, how
it is spelled officially, where it is, or which parcel and building it belongs to.

## The data model in plain words

* **Address (adres)**: one house number in one street, optionally with a box number (busnummer). Flats or offices in one
  building can be separate addresses with the same house number and their own box number. A box-number address points to
  its house-number address (`houseNumberAddressId`). Every address has an object ID, a status and one position.
* **Street name (straatnaam)**: belongs to one municipality. The same street name can exist in many municipalities,
  and inside one municipality a homonym addition (homoniemtoevoeging) tells two equal names apart.
* **Municipality (gemeente)**: identified by its 5-digit NIS code (for example 44021 for Gent). It has names in each
  language, its official language(s) and, for facility municipalities, the facility languages.
* **Postal info (postinfo)**: a 4-digit postcode with its postal names. A postcode belongs to a municipality, and a
  municipality can have several postcodes. Postal names are the place names attached to the postcode (for example GENT for 9000).
* **Parcel (perceel)**: a cadastral parcel, identified by its CaPaKey such as `11001B0001/00S000`. The register uses
  the same key with `-` instead of `/` as object ID. The register links parcels to addresses; the CaPaKey service
  adds the cadastral department and section, the parcel number parts, a centre point, a bounding box and the outline.
* **Building (gebouw)** and **building unit (gebouweenheid)**: a building stands on one or more parcels and contains
  building units. Addresses are linked to building units, not to buildings directly. Address to building is therefore
  `list_building_units(addressId)` then `get_building_unit` (gives `buildingId`) then `get_building`.

Statuses you will see:

* Address and street: `voorgesteld` (proposed), `inGebruik` (in use), `gehistoreerd` (retired), `afgekeurd` (rejected).
* Building: `gepland`, `inAanbouw`, `gerealiseerd`, `gehistoreerd`, `nietGerealiseerd`.
* Parcel: `gerealiseerd`, `gehistoreerd`.

A retired (`gehistoreerd`) address used to exist. If a customer address only matches as retired, tell the user; do not
silently use it.

## Two ways to look up an address

* **`basisregisters_match_address`** takes structured parts (street, number, box, and at least one of postcode,
  municipality name or NIS code) and returns up to 10 candidates with a score from 0 to 100, best first. Use it to
  validate addresses from a CRM, an invoice or a delivery list. A score of 100 is an exact match; lower scores mean
  the register corrected something, so compare the returned `address` with the input and report the difference.
* **`basisregisters_geocode_address`** takes one free-text line and returns coordinates plus split parts. Use it when the
  input is a single line or when you need WGS84 coordinates. Use `basisregisters_suggest_addresses` first when the
  line is incomplete.

`basisregisters_search_addresses` is the register's own free-text search; it returns only text and IDs.

## Belgian specifics

* **Region.** The register and CaPaKey cover the Flemish Region only. Geolocation covers Flanders and Brussels.
  Addresses in Wallonia are not in these sources; say so instead of guessing.
* **Coordinates.** The register gives positions in Belgian Lambert 72 (EPSG:31370), in metres. Geolocation returns
  WGS84 latitude and longitude, Lambert 72 and Lambert 2008 (EPSG:3812). For a map link or a distance in km, use the
  WGS84 values from `basisregisters_geocode_address`.
* **Postcode and municipality.** A postcode does not always map to one municipality name a person would write. Use
  `basisregisters_get_postal_code` to check that a postcode and municipality belong together.
* **Languages.** Names come in Dutch and, where they exist, French and German. `facilityLanguages` on a municipality
  lists the languages with language facilities there.
* **Parcels.** A CaPaKey starts with the 5-digit cadastral department code, which is not the NIS code of the
  municipality (Gent 3rd department is 44803, Gent's NIS code is 44021). The CaPaKey service returns both.
  By default it answers the fiscal state on 1 January of the latest year; pass `state: "actual"` for today's state.

## Limits

* The register allows 25 requests per second for all anonymous users together, and 10, 40 or 70 per second per API
  key depending on the plan ([limits](https://basisregisters.vlaanderen.be/apikey/limieten)).
* The address match endpoint has an extra limit shared by all users, so it can answer HTTP 429 even when you are under
  your own limit. The server retries once after a short pause, then returns the error.
* For the register's free-text search, Digitaal Vlaanderen asks clients to wait at least 300 ms after the last keystroke
  and to filter by municipality where possible. Do not call it once per character.
* List endpoints return at most 500 items per call (free-text search at most 50, autocomplete 25, geocoding 5).
  Page with `offset` and the returned `nextOffset`.

## Gotchas

* Register list filters are exact matches: `municipality: "Gent"` works, `"gent "` or `"Ghent"` may not. When unsure,
  resolve names first with `basisregisters_search_addresses` or `basisregisters_list_municipalities`.
* `basisregisters_list_addresses` needs at least one filter; listing all of Flanders is not useful.
* Reverse geocoding returns nothing if no address lies within 1,000 m.
* The Geolocation `id` points to different things depending on `locationType` (a municipality, a street or an address).
  For house-number hits it matched the register address ID in live checks, but the Geopunt docs only call it "the id of the most distinctive address component" (unverified).
* Errors come back with the HTTP status and the vendor's own message, in Dutch for the register
  (for example "Onbestaand adres." for an unknown address ID).

## Good first questions

* "Is 'Korenmarkt 10, 9000 Gent' a real address, and how is it spelled officially?"
* "Check these 20 delivery addresses and list the ones that do not match exactly."
* "Which box numbers exist at this house number?"
* "What are the coordinates of our warehouse address?"
* "Which cadastral parcel is this address on, and what is its CaPaKey?"
* "Which postcodes belong to this municipality, and what is its NIS code?"
