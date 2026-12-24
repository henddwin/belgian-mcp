# Smappee

## What it is

Smappee makes energy management and EV charging hardware with a cloud platform: the Smappee Infinity energy
management system, metering, the Genius Flex, and the EV One, EV Wall, EV Dual and EV Ultra chargers, bringing
"energy production, storage and consumption under one intelligent system" ([smappee.com](https://www.smappee.com/),
checked 24 December 2026). The company has worked on this "since 2012" from Harelbeke, West Flanders
([our story](https://www.smappee.com/eu/our-story)). Its data covers consumption, solar production, grid import and
export, appliances and charging sessions (see the data model below).

## Why there is no server here

The cloud API is documented in public, but a customer cannot get credentials by themselves:

- Every call needs a `client_id` and `client_secret`. The API overview says: "For personal use, access to the API is
  free and credentials can be obtained by contacting support@smappee.com. For commercial usage, it is based on a
  recurring fee and credentials can be obtained by contacting info@smappee.com."
  ([Smappee API](https://smappee.atlassian.net/wiki/x/PQCO), page updated 25 January 2023).
- The terms of usage say: "The API is based on a recurring monthly fee"
  ([terms of usage](https://smappee.atlassian.net/wiki/x/VACO), updated 18 January 2022). The fee is not published.
- On top of the app credentials, the token call takes the customer's own Smappee username and password (OAuth
  password grant, see Auth). A server would have to hold that password.

So access depends on an email to Smappee and, for a business, a contract with an unpublished fee. This library
documents the API instead. What would change this: a self-service page where a customer creates API credentials.

## Official docs

- Developer wiki (Confluence space DEVAPI): [Smappee API](https://smappee.atlassian.net/wiki/x/PQCO), with one page
  per call. Pages read on 24 December 2026 are linked below.
- Local interfaces on the same wiki: [Local MQTT API](https://smappee.atlassian.net/wiki/x/KwDYIgE) (updated
  7 July 2026) and Modbus/TCP pages for the EV line.

## Auth

- **Get a token**: `POST https://app1pub.smappee.net/dev/v3/oauth2/token`, form-encoded, with
  `grant_type=password`, `client_id`, `client_secret`, `username` and `password` (the Smappee account). The answer
  holds `access_token`, `expires_in: 36000` (10 hours) and `refresh_token`
  ([Get token](https://smappee.atlassian.net/wiki/x/D4CC)). The page's text names `/dev/v1/oauth2/token` and its
  example uses `/dev/v3/oauth2/token`; which one to prefer is **unverified**.
- **Refresh**: the same URL with `grant_type=refresh_token`, `refresh_token`, `client_id` and `client_secret`. Each
  refresh returns a new access token and a new refresh token ([Refresh token](https://smappee.atlassian.net/wiki/x/DYCC)),
  so store the newest refresh token every time.
- **Calls** send `Authorization: Bearer <ACCESS_TOKEN>` to `https://app1pub.smappee.net/dev/v3/...`
  ([Get Servicelocations](https://smappee.atlassian.net/wiki/x/H4BhHw)).
- **Local MQTT** (Genius Flex only) uses a separate username and password that the customer creates in the Smappee
  app: Control > Smappee Store > Manage > MQTT > Install Integration. The broker runs on the local network only, at
  `genius<serial>.local` port 443 with MQTTS and a self-signed certificate
  ([Local MQTT API](https://smappee.atlassian.net/wiki/x/KwDYIgE)). This route is self-service, but it cannot run as
  a hosted cloud service and needs a machine on the same network.

## MCP servers

No official Smappee MCP server was found: nothing on smappee.com or the developer wiki, and none in the official MCP
registry (`registry.modelcontextprotocol.io`, search "smappee", 24 December 2026). No community MCP server for
Smappee was found in a web search the same day.

## Data model in plain words

- **Service location.** One installation (a home, a building, a charging park), with `serviceLocationId`,
  `serviceLocationUuid`, `name` and `deviceSerialNumber`. `GET /dev/v3/servicelocation` lists those the account can
  see; an EV Dual can appear twice with the same id and two serial numbers
  ([Get Servicelocations](https://smappee.atlassian.net/wiki/x/H4BhHw)).
- **Location info.** `GET /dev/v3/servicelocation/{id}/info` returns timezone, electricity cost and currency,
  appliances, actuators (switches and plugs with their states), gas and water sensors, and the channel configuration
  ([Get Servicelocation Info](https://smappee.atlassian.net/wiki/x/GIBjHw)). For Infinity-generation devices,
  `GET /dev/v3/servicelocation/{id}/meteringconfiguration` returns measurements (grid, solar and others) with the
  `consumptionIndex` of each channel ([Get metering configuration](https://smappee.atlassian.net/wiki/x/BYCfNg)).
- **Electricity consumption.** `GET /dev/v3/servicelocation/{id}/consumption?aggregation=&from=&to=` returns per
  interval: `consumption`, `solar`, `alwaysOn`, `gridImport`, `gridExport` (Wh), `selfConsumption` and
  `selfSufficiency` (%), plus per-channel `active` and `reactive` energy, voltages and currents. `aggregation` is 1
  (5 minutes), 2 (hour), 3 (day), 4 (month), 5 (quarter), 6 (10 minutes), 7 (15 minutes), 8 (20 minutes) or 9 (30
  minutes). Which fields come back depends on the monitor model
  ([Get Electricity Consumption](https://smappee.atlassian.net/wiki/x/NQBjHw)).
- **Sensor consumption** (gas and water) and **switch consumption** have their own calls
  ([Get Sensor Consumption](https://smappee.atlassian.net/wiki/x/OQBjHw),
  [Get Switch Consumption](https://smappee.atlassian.net/wiki/x/DoBPJw)).
- **Events.** `GET /dev/v3/servicelocation/{id}/events` returns appliance on and off events (`activePower`,
  `totalPower`, `applianceId`, `timestamp`), filtered by repeated `applianceId`, `from`, `to` and `maxNumber`
  ([Get Events](https://smappee.atlassian.net/wiki/x/GQBhHw)).
- **Cost analysis.** `GET /dev/v3/servicelocation/{id}/costanalysis` returns energy and cost per appliance, in kWh
  and EUR in the sample ([Get Cost analysis](https://smappee.atlassian.net/wiki/x/AQBvIQ)).
- **Charging.** `GET /dev/v3/chargingstations/{serialNumber}/sessions?range=<from>,<to>` returns charging sessions
  with RFID, status (`INITIAL`, `STARTED`, `CHARGING`, `SUSPENDED`, `STOPPING`, `STOPPED`), start and stop meter
  readings; `active=true` returns only sessions still running
  ([charging sessions at a station](https://smappee.atlassian.net/wiki/x/BYAHpw)). There are calls for sessions at a
  charging park, RFID card whitelists and the charging mode of a connector.
- **Control and changes.** The API can also switch actuators, set a charging mode, set a battery's power set point,
  run smart device actions, and create, update, share or delete service locations (see the page list in the
  [developer wiki](https://smappee.atlassian.net/wiki/x/PQCO)). These change real equipment.

## Belgian specifics

- **Time.** `from` and `to` are UTC timestamps in milliseconds, and ranges are closed-open: start included, end
  excluded. The wiki's own example builds a Belgian day from midnight Europe/Brussels to the next midnight
  ([Get Electricity Consumption](https://smappee.atlassian.net/wiki/x/NQBjHw)). A Belgian day is 23 or 25 hours on
  the daylight saving change days.
- **Quarter-hour data.** `aggregation=7` gives 15-minute intervals. That matches the Flemish capacity tariff
  (capaciteitstarief): the digital meter records every quarter-hour, the monthly peak is "de hoogste kwartierpiek van
  de maand", and the charge follows the average of recent monthly peaks
  ([Fluvius: op mijn factuur](https://www.fluvius.be/nl/factuur-en-tarieven/capaciteitstarief/gezinnen-en-kleine-ondernemingen/op-mijn-factuur)).
  Smappee measures behind the meter, so its peak is an estimate, not the grid operator's billing figure.
- **Energy versus power.** Interval values are energy in Wh. For a 5-minute interval, multiply by 12 to get average
  power in W, as the wiki explains; for a quarter-hour, multiply by 4
  ([Get Electricity Consumption](https://smappee.atlassian.net/wiki/x/NQBjHw)).
- **Costs** use the electricity cost and currency set on the location (`electricityCost`, `electricityCurrency`),
  not the customer's real contract ([Get Servicelocation Info](https://smappee.atlassian.net/wiki/x/GIBjHw)).

## Rate limits

None are published on the wiki pages read on 24 December 2026 (**unverified**).

## Gotchas

- Without `aggregation`, the consumption and sensor calls answer HTTP 500, not a clear error
  ([Smappee API, common pitfalls](https://smappee.atlassian.net/wiki/x/PQCO)).
- Seconds instead of milliseconds in `from` and `to` silently ask for 1970. Check the length of the number.
- The `active`, `reactive` and `current` arrays are indexed by channel; read the metering configuration to know which
  index is which circuit ([Get metering configuration](https://smappee.atlassian.net/wiki/x/BYCfNg)).
- The refresh token rotates. A tool that keeps using the first refresh token will be logged out.
- The developer wiki has pages for v1, v2 and v3 of some calls; use the v3 path where the page lists one
  ([Smappee API, versioning](https://smappee.atlassian.net/wiki/x/PQCO)).
- Actuator, charging mode and battery calls act on real devices in a building. Never call them without the user's yes.

## Good first questions

With credentials from Smappee, or with exports from the Smappee Dashboard:

- "What was our self-sufficiency last month, and how much did we export to the grid?"
- "What was the highest quarter-hour of grid import this month, and when did it happen?"
- "How many kWh did each charging station deliver last week, and how many sessions were there?"
- "Which appliances cost the most last quarter, according to Smappee's cost analysis?"
