# Fixtures

All fixtures are public open data or vendor documentation samples. None of them is customer data.

- `*-docsample.json`: the response samples printed on the Geopunt Geolocation v4 help pages
  (https://geo.api.vlaanderen.be/geolocation/Help/Api/GET-v4-Location_q_latlon_xy_type_c and
  https://geo.api.vlaanderen.be/geolocation/Help/Api/GET-v4-Suggestion_q_c).
- The other `.json` files (adresmatch, adres, adressen, straatnamen, gemeente, postinfo, perceel, gebouw,
  gebouweenheid, geo-*, capakey-*) are responses of the public, anonymous register and Geopunt endpoints for
  the Korenmarkt in Gent, a public square, recorded in December 2026 to match the field names in the OpenAPI document
  at https://docs.basisregisters.vlaanderen.be/docs/v2/docs.json. Some were trimmed to a few items.
- `adres-notfound.json`, `adresmatch-bad.json`: the register's documented RFC 7807 problem format for 404 and 400.
- `capakey-notfound.txt`: the plain-text body the CaPaKey service sends with HTTP 404 for an unknown department code (recorded; an unknown parcel in a known department answers `notfound:Parcel not found`).
- `synthetic-429.json`: synthetic, in the problem format, for the rate-limit test.
- `capakey-succes-false.json`: synthetic, in the documented CaPaKey ParcelObject shape (`result.succes` false with an
  `errorMessage`), for the test that such an answer surfaces as an error.
