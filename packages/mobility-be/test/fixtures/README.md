# Test fixtures

All files are synthetic: hand-made, fictional data in the documented shapes. No live data, no real IDs.

* `openholidays-*.json`: the `HolidayResponse` and `ProblemDetails` shapes from the OpenHolidays OpenAPI definition
  (https://openholidaysapi.org/swagger/v1/swagger.json). The 400 detail text mirrors what the live API answers for a range
  longer than 1095 days.
* `v2-*.json`, `ff-v2-*.json`: GBFS 2.3 feeds (https://github.com/MobilityData/gbfs/blob/v2.3/gbfs.md): auto-discovery keyed
  by language, `num_bikes_available`, POSIX timestamps, `free_bike_status.bikes`.
* `v3-*.json`, `ff-v3-*.json`: GBFS 3.0 feeds (https://github.com/MobilityData/gbfs/blob/v3.0/gbfs.md): `data.feeds`,
  localized names, `num_vehicles_available`, RFC 3339 timestamps, `vehicle_status.vehicles`.
* `gent-*.json`, `ods-error-400.json`: Opendatasoft Explore v2.1 `records` answers with the field names of the Stad Gent
  datasets `bezetting-parkeergarages-real-time` and `real-time-bezettingen-fietsenstallingen-gent`, and its error shape.
