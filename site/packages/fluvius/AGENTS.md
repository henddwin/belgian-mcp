# Fluvius open data: what an agent should know

## What this is

Fluvius is the distribution grid operator (distributienetbeheerder, DNB) for electricity and natural gas in all of
Flanders. Its open data portal, <https://opendata.fluvius.be>, runs on Opendatasoft and publishes about 28 datasets
about the grid. This server reads them. It cannot change anything and it never sees a single customer: every dataset
is aggregated per municipality, postcode, street, statistical sector, NACE sector or month.

For a Belgian SME this answers questions about the place a business is in, not about the business's own meter. Own
meter readings and quarter-hour data live in Mijn Fluvius and are not part of this API.

## The data model in plain words

* **Dataset**: one table, with a dataset ID such as `1_33-lp-open-data-fluvius`. The ID is what every tool takes.
  `fluvius_list_datasets` lists them; `fluvius_get_dataset` shows the fields.
* **Record**: one row. Field names are Dutch and lower case (`hoofdgemeente`, `afname`, `postcode`).
* **Facet**: a field you can filter on cheaply and whose distinct values you can list with
  `fluvius_list_facet_values`.
* **Attachment**: a file next to a dataset. The two `1_50-verbruiksprofielen-...` datasets have no rows; their content
  is zipped consumption profiles of digital meters, found with `fluvius_list_attachments`. Several datasets attach an
  Excel legend that explains codes.

Words you will meet:

| Dutch | Meaning |
| --- | --- |
| afname | Energy taken from the grid (off-take) |
| injectie | Energy fed back into the grid |
| Gecombineerd | A third direction value in the consumption datasets; its exact meaning is not documented (unverified) |
| toegangspunt / markttoegangspunt | Access point: one connection identified by an EAN code |
| hoofdgemeente | Main municipality, derived from the postcode of the delivery address |
| DNB | Distribution grid operator. Fluvius works for several DNBs (Fluvius Imewo, Fluvius Antwerpen, ...) |
| LS / MS | Low voltage (up to 1 kV) / medium voltage (1 to 30 kV) |
| Digitaal, Jaarlijks, Maandelijks, Continu | Metering type: digital meter, read yearly, monthly, or continuously (AMR) |
| Thuisbatterij / Batterij ZHV | Home battery up to 25 kVA / larger battery |
| peildatum, rapporteringsmaand | Snapshot date or reporting month |
| energiedelen | Energy sharing. Group types: 1NU with yourself, APP within one building, P2P person to person, MPP several persons, REC renewable energy community, CEC citizens' energy community |

## Belgian and Flemish specifics

* **Only Flanders.** Brussels (Sibelga) and Wallonia (ORES, RESA and others) are not in these datasets. A Brussels or
  Walloon postcode returns no rows; say so instead of guessing.
* **Municipality names are Dutch and upper case** in most datasets (`GENT`, `SINT-NIKLAAS`). The named tools
  upper-case what you pass. In `fluvius_query_records` you write the filter yourself, so use upper case, or first check
  spellings with `fluvius_list_facet_values`. The grid operator dataset is the exception: it uses `Gent`, and the tool
  searches it full-text.
* **Municipal mergers.** Several Flemish municipalities merged on 1 January 2025 (not checked against a source here, unverified). Older years in the data may use the old main
  municipality; compare years with care.
* **Gas spelling changed.** The street dataset writes gas as `Gas` in older years and `Aardgas` in newer ones.
  `fluvius_get_street_consumption` with `energy: "Gas"` matches both. Watch for this in your own queries.
* **Sectors** follow NACE codes as translated by VITO: Huishoudens, Industrie, Tertiaire sector, Landbouw, Transport,
  Energiesector, Openbare verlichting, and `Empty/onbekend` for unknown.
* **Consumption years** are calendar years (1 January to 31 December). The latest year can lag by up to a year.
* **Statistical sectors** (`1_06a`, `1_06b`) use a 9-character code; the first 5 digits are the municipality's NIS
  code. The legend is an attachment.

## How to query (ODSQL)

`fluvius_query_records` passes Opendatasoft Query Language straight to the API.

* Strings in double quotes: `hoofdgemeente="AALST"`. Escape a quote inside with a backslash.
* Dates: `verbruiksjaar=date'2024'`, `rapporteringsmaand=date'2026-11'`, `periode=date'2026-09-01'`.
* Full text in one field: `search(straat, "veldstraat")`. In the catalogue: `search("zonnepanelen")`.
* Aggregation: `select=sector, sum(afname) as total` with `group_by=sector`.
* In `order_by`, use either the group fields or the aggregate aliases, not both: the portal rejected
  `order_by=energie, afname desc` on a grouped query with "Aggregation functions are only available in a select or an
  order by clause" (observed 24 December 2026).
* Without `group_by` you get at most 100 rows per call and `offset + limit` may not exceed 10,000 (20,000 with
  `group_by`). For counts and
  totals, always aggregate instead of paging through rows.

## Licence

The datasets fall under the "Open data license - FLUVIUS" (<https://opendata.fluvius.be/p/licentieopendatafluvius>,
read 24 December 2026): free reuse, commercial use included, on condition that every reuse names Fluvius as the source
and the date of the last update. When you put Fluvius numbers in a report or a page for the user, add that line (the
`modified` field of `fluvius_list_datasets` gives the date).

## Rate limits

Observed on 24 December 2026: anonymous calls carry `x-ratelimit-limit: 5000` per day, reset at midnight UTC. A 429
error names the limit and the reset time. The server caches identical calls for 5 minutes. Prefer one grouped query
over many small ones.

## Gotchas

* Dataset IDs are long and some are cut off (`...-distributiene`). Copy them exactly from `fluvius_list_datasets`.
* The named tools pin dataset IDs from 24 December 2026. If Fluvius renames a dataset, a named tool returns a 404 with
  the vendor's message; use `fluvius_list_datasets` to find the new ID and `fluvius_query_records` meanwhile.
* "Latest" in the named tools means the latest value present for that place, found with one extra call. A small
  municipality can have an older latest year than Gent.
* Fluvius itself warns that data can be incomplete, especially for recent months of battery and installation data,
  and that EV charge points only include those registered with Fluvius. Say this when a number matters.
* In energy sharing, a group with members in several postcodes is counted in each postcode, so group counts do not
  add up across postcodes.
* The unit of `afname` in the per-sector dataset is not stated (unverified, likely kWh). The street dataset is in kWh.
  The field descriptions also say the values are measured only for continuous and digital access points; whether
  yearly-read meters are in the totals is unclear (unverified).
* `1_33` (local production per municipality) held a single snapshot (2026-11) on 24 December 2026. For growth over
  time use `fluvius_summarize_production_installations` with `groupBy: "year"`.
* Electricity injection has its own access points (EANs) in `1_17`, with market services `S_PURINJ`/`S_PURINJE`,
  `S_COCOINJ`, `S_COMINJE` and `S_COMPROD`. `fluvius_count_access_points` returns `byEnergy.<energy>.offtake` with only
  `S_PUROFFT` and `S_COMPENS`; use that for "what share of connections has a digital meter", since injection points
  are mostly digital and push the overall share up.
* The grid operator dataset has two gas type fields (`gastype`, `gastype_fluvius`) with the same description that can
  disagree (2800 Mechelen: L and H on 24 December 2026, during the L-to-H gas conversion). Report both; the difference
  is not documented (unverified). `gastype` also has mixed forms such as `H(L)`, `L(H)` and `H-L`; `gastype_fluvius`
  holds `H` or `Niet Fluvius` (24 December 2026).
* From consumption year 2022 the electricity rows in `1_01` and `1_03` carry a third direction, `Gecombineerd`, next
  to `Afname` and `Injectie`. In `1_03` it is the most common electricity direction (65,471 of 72,710 rows for 2025);
  in `1_01` about a third of the 2025 electricity rows (observed 24 December 2026). A filter on `richting="Afname"`
  alone therefore misses a large part of electricity use from 2022 on. The named consumption tools do not filter on
  direction and return each direction as its own row.

## Good first questions

* "Which grid operator serves postcode 2800, and is it high or low calorific gas?" → `fluvius_get_grid_operator`
* "How much electricity did industry in Aalst take from the grid last year, compared to households?" →
  `fluvius_get_consumption_by_sector`
* "What does an average connection on the Veldstraat in Gent use?" → `fluvius_get_street_consumption`
* "How much solar power is installed in Kortrijk?" → `fluvius_get_local_production`
* "How many home batteries and private charge points are there in 9000?" → `fluvius_summarize_storage_systems`,
  `fluvius_summarize_ev_charge_points`
* "What share of connections in 3000 has a digital meter?" → `fluvius_count_access_points`
* "Which datasets are there about complaints?" → `fluvius_list_datasets` with `search: "klachten"`
