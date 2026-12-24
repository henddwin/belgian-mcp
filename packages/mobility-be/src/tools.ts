import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { MobilityClient, MobilityError, GENT_DATASETS, configFromEnv } from "./client.js";
import { SYSTEMS, MobilitySystem } from "./systems.js";
import { WEEKDAY_NAMES, addDays, countWorkingDays, legalHolidayOn, legalHolidays, weekday } from "./holidays.js";

export const SERVER_INFO = { name: "belgian-mcp-mobility-be", version: "0.1.0" };

export const INSTRUCTIONS =
  "Read-only Belgian reference and mobility data from keyless public sources: legal public holidays and working days, " +
  "school holidays per community (Flemish BE-NL, French BE-FR, German-speaking BE-DE), live availability of shared bikes, " +
  "scooters and cars from the operators' public GBFS feeds, and live occupancy of Ghent car parks and bike parkings. " +
  "Nothing can be booked, reserved or changed. Train, STIB, De Lijn and TEC timetables, KBO, addresses, weather and air quality " +
  "are not here: use a transit or Belgian open-data server for those. " +
  "School holiday dates come from the community-maintained OpenHolidays dataset; confirm them on the community's own calendar before planning around them.";

let shared: MobilityClient | null = null;
export function sharedMobilityClient(): MobilityClient {
  if (!shared) shared = new MobilityClient(configFromEnv());
  return shared;
}

export function createServer(client: MobilityClient = sharedMobilityClient()): McpServer {
  const server = new McpServer(SERVER_INFO, { instructions: INSTRUCTIONS });
  registerTools(server, client);
  return server;
}

// ---------- helpers ----------

const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD")
  .describe("Date as YYYY-MM-DD");

const latitude = z.number().min(49.4).max(51.6).describe("Latitude in decimal degrees (WGS84), within Belgium");
const longitude = z.number().min(2.4).max(6.5).describe("Longitude in decimal degrees (WGS84), within Belgium");

function ok(data: unknown) {
  return { content: [{ type: "text" as const, text: JSON.stringify(data, null, 1) }] };
}
function fail(e: unknown) {
  const message = e instanceof Error ? e.message : String(e);
  return { content: [{ type: "text" as const, text: JSON.stringify({ error: message }) }], isError: true };
}
const READ_ONLY = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true } as const;
const LOCAL_ONLY = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false } as const;

export function today(): string {
  return new Date().toISOString().slice(0, 10);
}

/** Largest validTo - validFrom OpenHolidays answers (seen on the live API: 2027-01-01..2029-12-31, 1095 days apart, is accepted; ..2030-01-01 is HTTP 400). */
export const OPENHOLIDAYS_MAX_DAYS = 1095;

function daySpan(from: string, to: string): number {
  return Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000);
}

/** GBFS text: a plain string (v2) or an array of {text, language} (v3). */
export function localized(v: unknown, prefer = ["nl", "en", "fr", "de"]): string | null {
  if (v === undefined || v === null) return null;
  if (typeof v === "string") return v;
  if (Array.isArray(v)) {
    for (const lang of prefer) {
      const hit = v.find((x: any) => String(x?.language ?? "").toLowerCase().startsWith(lang));
      if (hit?.text) return String(hit.text);
    }
    return v[0]?.text ? String(v[0].text) : null;
  }
  return null;
}

/** GBFS timestamp: POSIX seconds (v2) or RFC 3339 string (v3) -> ISO string. */
export function gbfsTime(v: unknown): string | null {
  if (typeof v === "number" && Number.isFinite(v)) return new Date(v * 1000).toISOString();
  if (typeof v === "string" && v) {
    const t = Date.parse(v);
    return Number.isFinite(t) ? new Date(t).toISOString() : null;
  }
  return null;
}

function minutesSince(isoTime: string | null, now: number): number | null {
  if (!isoTime) return null;
  return Math.round((now - Date.parse(isoTime)) / 60_000);
}

export function distanceMeters(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6_371_000;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return Math.round(2 * R * Math.asin(Math.sqrt(a)));
}

const numOrNull = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : v !== undefined && v !== null && v !== "" && Number.isFinite(Number(v)) ? Number(v) : null);
const boolOrNull = (v: unknown) => (typeof v === "boolean" ? v : v === 1 || v === "1" || v === "true" ? true : v === 0 || v === "0" || v === "false" ? false : null);

// ---------- holiday normalizers (OpenHolidays HolidayResponse) ----------

export interface HolidayRow {
  name: string | null;
  startDate: string;
  endDate: string;
  type: string;
  nationwide: boolean;
  regionalScope: string | null;
  temporalScope: string | null;
  communities: string[];
  comment: string | null;
}

export function normalizeHoliday(h: any): HolidayRow {
  return {
    name: Array.isArray(h?.name) && h.name[0]?.text ? String(h.name[0].text) : null,
    startDate: String(h?.startDate ?? ""),
    endDate: String(h?.endDate ?? ""),
    type: String(h?.type ?? ""),
    nationwide: Boolean(h?.nationwide),
    regionalScope: h?.regionalScope ? String(h.regionalScope) : null,
    temporalScope: h?.temporalScope ? String(h.temporalScope) : null,
    communities: Array.isArray(h?.groups) ? h.groups.map((g: any) => String(g.code)) : [],
    comment: Array.isArray(h?.comment) && h.comment[0]?.text ? String(h.comment[0].text) : null,
  };
}

const COMMUNITY_CODES = { nl: "BE-NL", fr: "BE-FR", de: "BE-DE" } as const;
const COMMUNITY_NAMES: Record<string, string> = {
  "BE-NL": "Flemish community (Dutch-language schools, also in Brussels)",
  "BE-FR": "French community (French-language schools, also in Brussels)",
  "BE-DE": "German-speaking community",
};

const language = z
  .enum(["EN", "NL", "FR", "DE"])
  .default("EN")
  .describe("Language of the holiday names: EN, NL, FR or DE");

// ---------- GBFS normalizers ----------

export interface StationRow {
  stationId: string;
  name: string | null;
  address: string | null;
  lat: number | null;
  lon: number | null;
  capacity: number | null;
  vehiclesAvailable: number | null;
  vehiclesByType: { vehicleTypeId: string; type: string | null; count: number }[];
  docksAvailable: number | null;
  vehiclesDisabled: number | null;
  docksDisabled: number | null;
  isInstalled: boolean | null;
  isRenting: boolean | null;
  isReturning: boolean | null;
  lastReported: string | null;
  minutesSinceReport: number | null;
  /** True when the station last reported more than STALE_MINUTES ago. */
  stale: boolean | null;
  distanceM?: number;
}

export const STALE_MINUTES = 180;

function vehicleTypeLabels(typesPayload: any): Map<string, string> {
  const out = new Map<string, string>();
  const list: any[] = typesPayload?.data?.vehicle_types ?? [];
  for (const t of list) {
    const name = localized(t?.name);
    const label = [t?.form_factor, t?.propulsion_type].filter(Boolean).join(", ");
    out.set(String(t?.vehicle_type_id), name ? `${name} (${label})` : label || String(t?.vehicle_type_id));
  }
  return out;
}

export function mergeStations(infoPayload: any, statusPayload: any, typesPayload: any, now = Date.now()): StationRow[] {
  const info: any[] = infoPayload?.data?.stations ?? [];
  const status: any[] = statusPayload?.data?.stations ?? [];
  const byId = new Map(status.map((s) => [String(s.station_id), s]));
  const labels = vehicleTypeLabels(typesPayload);
  return info.map((i) => {
    const s = byId.get(String(i.station_id)) ?? {};
    const last = gbfsTime(s.last_reported);
    return {
      stationId: String(i.station_id),
      name: localized(i.name),
      address: typeof i.address === "string" ? i.address : null,
      lat: numOrNull(i.lat),
      lon: numOrNull(i.lon),
      capacity: numOrNull(i.capacity),
      // v2.x: num_bikes_available, v3.0: num_vehicles_available
      vehiclesAvailable: numOrNull(s.num_vehicles_available ?? s.num_bikes_available),
      vehiclesByType: Array.isArray(s.vehicle_types_available)
        ? s.vehicle_types_available.map((v: any) => ({
            vehicleTypeId: String(v.vehicle_type_id),
            type: labels.get(String(v.vehicle_type_id)) ?? null,
            count: Number(v.count ?? 0),
          }))
        : [],
      docksAvailable: numOrNull(s.num_docks_available),
      vehiclesDisabled: numOrNull(s.num_vehicles_disabled ?? s.num_bikes_disabled),
      docksDisabled: numOrNull(s.num_docks_disabled),
      isInstalled: boolOrNull(s.is_installed),
      isRenting: boolOrNull(s.is_renting),
      isReturning: boolOrNull(s.is_returning),
      lastReported: last,
      minutesSinceReport: minutesSince(last, now),
      stale: last === null ? null : minutesSince(last, now)! > STALE_MINUTES,
    };
  });
}

export interface VehicleRow {
  vehicleTypeId: string | null;
  type: string | null;
  lat: number | null;
  lon: number | null;
  distanceM: number;
  isReserved: boolean | null;
  isDisabled: boolean | null;
  currentRangeKm: number | null;
  batteryPercent: number | null;
  stationId: string | null;
  lastReported: string | null;
}

// ---------- tools ----------

export function registerTools(server: McpServer, client: MobilityClient) {
  // 1. Public holidays
  server.registerTool(
    "mobility_be_list_public_holidays",
    {
      title: "Belgian public holidays",
      description:
        "Belgian public holidays in a year or date range from OpenHolidays, each flagged legalPaidHoliday (one of the ten legal " +
        "holidays on which employees in principle do not work and are paid) and with its weekday. Use for payroll, " +
        "opening hours, delivery planning and deadline questions. A legal holiday on a Sunday needs a replacement day, which " +
        "each company or joint committee sets; that day is not in this data.",
      inputSchema: {
        year: z.number().int().min(2000).max(2100).optional().describe("Calendar year. Ignored when from/to are given. Default: this year."),
        from: isoDate.optional().describe("Start date YYYY-MM-DD (with to)"),
        to: isoDate.optional().describe("End date YYYY-MM-DD (with from); at most 1095 days after from"),
        language,
      },
      annotations: READ_ONLY,
    },
    async ({ year, from, to, language: lang }) => {
      try {
        if ((from === undefined) !== (to === undefined)) throw new MobilityError("Give both from and to, or neither (then year is used).");
        let start = from;
        let end = to;
        if (!start || !end) {
          const y = year ?? Number(today().slice(0, 4));
          start = `${y}-01-01`;
          end = `${y}-12-31`;
        }
        if (end < start) throw new MobilityError("to is before from.");
        if (daySpan(start, end) > OPENHOLIDAYS_MAX_DAYS) throw new MobilityError(`OpenHolidays accepts at most ${OPENHOLIDAYS_MAX_DAYS} days between from and to. Split the range.`);
        const raw = await client.openHolidays("PublicHolidays", {
          countryIsoCode: "BE",
          validFrom: start,
          validTo: end,
          languageIsoCode: lang,
        });
        const holidays = raw.map((h) => {
          const row = normalizeHoliday(h);
          const legal = legalHolidayOn(row.startDate);
          const wd = weekday(row.startDate);
          return {
            ...row,
            weekday: WEEKDAY_NAMES[wd],
            legalPaidHoliday: Boolean(legal),
            fallsOnWeekend: wd === 0 || wd === 6,
          };
        });
        // Cross-check against the legal list computed from the law, so a gap upstream is visible.
        const years = new Set<number>();
        for (let y = Number(start.slice(0, 4)); y <= Number(end.slice(0, 4)); y++) years.add(y);
        const expected = [...years].flatMap((y) => legalHolidays(y)).filter((h) => h.date >= start! && h.date <= end!);
        const seen = new Set(holidays.map((h) => h.startDate));
        const missing = expected.filter((h) => !seen.has(h.date)).map((h) => ({ date: h.date, name: h.en }));
        return ok({
          from: start,
          to: end,
          count: holidays.length,
          legalPaidHolidays: holidays.filter((h) => h.legalPaidHoliday).length,
          holidays,
          legalHolidaysMissingUpstream: missing,
          source: "OpenHolidays API (openholidaysapi.org); legal flag from werk.belgie.be",
        });
      } catch (e) {
        return fail(e);
      }
    },
  );

  // 2. School holidays
  server.registerTool(
    "mobility_be_list_school_holidays",
    {
      title: "Belgian school holidays per community",
      description:
        "School holiday periods (start and end date, name) for the Flemish (BE-NL), French (BE-FR) and/or German-speaking (BE-DE) " +
        "community from OpenHolidays. The Flemish and French calendars differ for several breaks, so ask which community matters " +
        "(the language of the school, also in Brussels). Use for staffing, opening hours, traffic and demand planning. " +
        "Default range: today plus 365 days.",
      inputSchema: {
        community: z.enum(["nl", "fr", "de", "all"]).default("all").describe("nl = Flemish, fr = French, de = German-speaking, all = every community"),
        from: isoDate.optional().describe("Start date YYYY-MM-DD. Default: today"),
        to: isoDate.optional().describe("End date YYYY-MM-DD. Default: from + 365 days; at most 1095 days after from"),
        language,
      },
      annotations: READ_ONLY,
    },
    async ({ community, from, to, language: lang }) => {
      try {
        const start = from ?? today();
        const end = to ?? addDays(start, 365);
        if (end < start) throw new MobilityError("to is before from.");
        if (daySpan(start, end) > OPENHOLIDAYS_MAX_DAYS) throw new MobilityError(`OpenHolidays accepts at most ${OPENHOLIDAYS_MAX_DAYS} days between from and to. Split the range.`);
        const raw = await client.openHolidays("SchoolHolidays", {
          countryIsoCode: "BE",
          validFrom: start,
          validTo: end,
          languageIsoCode: lang,
          groupCode: community === "all" ? undefined : COMMUNITY_CODES[community],
        });
        const holidays = raw
          .map(normalizeHoliday)
          .sort((a, b) => a.startDate.localeCompare(b.startDate) || a.communities.join().localeCompare(b.communities.join()))
          .map((h) => ({ ...h, days: daySpan(h.startDate, h.endDate) + 1 }));
        const asked = community === "all" ? Object.values(COMMUNITY_CODES) : [COMMUNITY_CODES[community]];
        const withData = new Set(holidays.flatMap((h) => h.communities));
        const communitiesWithoutData = asked.filter((c) => !withData.has(c));
        return ok({
          from: start,
          to: end,
          community: community === "all" ? "all" : COMMUNITY_CODES[community],
          communities: COMMUNITY_NAMES,
          count: holidays.length,
          holidays,
          communitiesWithoutData,
          note: communitiesWithoutData.length
            ? `OpenHolidays has no school holidays for ${communitiesWithoutData.join(", ")} in this range. That usually means the calendar is not entered yet, not that there are no holidays.`
            : undefined,
          source: "OpenHolidays API (openholidaysapi.org), community-maintained; check the official calendar of the community",
        });
      } catch (e) {
        return fail(e);
      }
    },
  );

  // 3. Check one date
  server.registerTool(
    "mobility_be_check_date",
    {
      title: "Is this date a holiday in Belgium",
      description:
        "For one date: the weekday, whether it is a legal public holiday, any other public holiday OpenHolidays lists, and which " +
        "communities (BE-NL, BE-FR, BE-DE) have school holidays that day. communitiesWithoutSchoolData lists communities for which " +
        "OpenHolidays has no school holidays within six months of the date (calendar not entered yet), so 'no holiday' is unknown for them. " +
        "Use for 'are we open on ...', 'will schools be off', 'is this a working day' questions.",
      inputSchema: { date: isoDate },
      annotations: READ_ONLY,
    },
    async ({ date }) => {
      try {
        const [pub, school] = await Promise.all([
          client.openHolidays("PublicHolidays", { countryIsoCode: "BE", validFrom: date, validTo: date, languageIsoCode: "EN" }),
          // A window around the date, so a community with no data at all can be told apart from one with no holiday that day.
          client.openHolidays("SchoolHolidays", { countryIsoCode: "BE", validFrom: addDays(date, -183), validTo: addDays(date, 183), languageIsoCode: "EN" }),
        ]);
        const wd = weekday(date);
        const legal = legalHolidayOn(date);
        const windowRows = school.map(normalizeHoliday);
        const schoolRows = windowRows.filter((h) => h.startDate <= date && h.endDate >= date);
        const communitiesOff = [...new Set(schoolRows.flatMap((h) => h.communities))].sort();
        const withData = new Set(windowRows.flatMap((h) => h.communities));
        const communitiesWithoutSchoolData = Object.values(COMMUNITY_CODES).filter((c) => !withData.has(c));
        return ok({
          date,
          weekday: WEEKDAY_NAMES[wd],
          isWeekend: wd === 0 || wd === 6,
          legalPublicHoliday: legal ? { name: legal.en, nl: legal.nl, fr: legal.fr } : null,
          isOrdinaryWorkingDay: !(wd === 0 || wd === 6) && !legal,
          publicHolidays: pub.map(normalizeHoliday),
          schoolHolidays: schoolRows,
          communitiesWithSchoolHoliday: communitiesOff,
          communitiesWithoutSchoolData,
          note: legal && (wd === 0 || wd === 6) ? "This legal holiday falls on a weekend: the company or joint committee sets a replacement day." : undefined,
        });
      } catch (e) {
        return fail(e);
      }
    },
  );

  // 4. Working days (local computation)
  server.registerTool(
    "mobility_be_count_working_days",
    {
      title: "Count Belgian working days",
      description:
        "Number of working days (Monday to Friday minus the ten Belgian legal public holidays) between two dates, both inclusive, " +
        "with the holidays it skipped and the ones that fell on a weekend (those need a replacement day the company sets, which is " +
        "not subtracted). Some sectors move a legal holiday to another date (for example joint committee 104 replaces 11 November " +
        "by 1 December) or add extra days; those are not applied. Computed locally from the law, no network call. " +
        "Use for payment terms, delivery promises and staffing.",
      inputSchema: {
        from: isoDate.describe("First day YYYY-MM-DD (included)"),
        to: isoDate.describe("Last day YYYY-MM-DD (included); at most 10 years after from"),
      },
      annotations: LOCAL_ONLY,
    },
    async ({ from, to }) => {
      try {
        if (to < from) throw new MobilityError("to is before from.");
        if (daySpan(from, to) > 3660) throw new MobilityError("Range too long: at most 10 years.");
        return ok({ ...countWorkingDays(from, to), source: "werk.belgie.be legal public holidays" });
      } catch (e) {
        return fail(e);
      }
    },
  );

  // 5. Shared-mobility systems
  server.registerTool(
    "mobility_be_list_shared_mobility_systems",
    {
      title: "Belgian shared bike, scooter and car systems",
      description:
        "The Belgian bike-share, e-scooter, moped and car-share systems this server can read, with their system_id, city and kind " +
        "(docked_bikes = stations with docks or hubs, free_floating = vehicles parked anywhere, car_sharing). Call this first to get " +
        "the system_id for the station and vehicle tools. No network call.",
      inputSchema: {
        city: z.string().optional().describe("Filter on city text, e.g. Gent, Ghent, Antwerp, Brussels, Leuven"),
        kind: z.enum(["docked_bikes", "free_floating", "car_sharing"]).optional(),
      },
      annotations: LOCAL_ONLY,
    },
    async ({ city, kind }) => {
      const aliases: Record<string, string[]> = {
        gent: ["ghent", "gent"], ghent: ["ghent", "gent"], antwerpen: ["antwerp"], anvers: ["antwerp"],
        brussel: ["brussels"], bruxelles: ["brussels"], liège: ["liege"], luik: ["liege"], namen: ["namur"], bergen: ["mons"],
      };
      const c = city?.trim().toLowerCase();
      const needles = c ? aliases[c] ?? [c] : [];
      const rows = SYSTEMS.filter((s) => (!kind || s.kind === kind) && (!needles.length || needles.some((n) => s.city.toLowerCase().includes(n) || s.name.toLowerCase().includes(n))))
        .map(({ id, name, operator, city: sc, kind: k, site }) => ({ systemId: id, name, operator, city: sc, kind: k, site }));
      return ok({
        count: rows.length,
        systems: rows,
        note: "Blue-bike sits at railway stations and other hubs all over Belgium. Not every operator publishes a feed; the source list is the MobilityData GBFS catalogue.",
      });
    },
  );

  async function loadStations(system: MobilitySystem) {
    const [info, status, types] = await Promise.all([
      client.feed(system, ["station_information"]),
      client.feed(system, ["station_status"]),
      client.optionalFeed(system, "vehicle_types"),
    ]);
    return { stations: mergeStations(info.payload, status.payload, types), version: status.version, statusUpdated: gbfsTime(status.payload?.last_updated) };
  }

  // 6. Find stations
  server.registerTool(
    "mobility_be_find_stations",
    {
      title: "Find shared-bike stations with live availability",
      description:
        "Stations of one system (from mobility_be_list_shared_mobility_systems) with live counts: vehicles available (per type, " +
        "e.g. electric vs mechanical), free docks, whether the station rents and accepts returns, and minutes since it last " +
        "reported. Give latitude/longitude to sort by distance within radius_m, and/or a name query. Use for 'where can I pick up " +
        "a Blue-bike near Gent-Sint-Pieters' or 'is there a free Villo dock near our office'.",
      inputSchema: {
        system_id: z.string().describe("System id, e.g. bluebike, bruxelles (Villo), cc_smartbike_antwerp (Velo), namur, nextbike_hf, donkey_gh"),
        latitude: latitude.optional(),
        longitude: longitude.optional(),
        radius_m: z.number().int().min(50).max(50_000).default(1000).describe("Search radius in metres around latitude/longitude"),
        query: z.string().optional().describe("Part of the station name or address, case-insensitive"),
        min_vehicles: z.number().int().min(0).default(0).describe("Only stations with at least this many vehicles available"),
        include_out_of_service: z.boolean().default(false).describe("Also return stations that are not installed (removed or planned)"),
        limit: z.number().int().min(1).max(100).default(20),
      },
      annotations: READ_ONLY,
    },
    async ({ system_id, latitude: lat, longitude: lon, radius_m, query, min_vehicles, include_out_of_service, limit }) => {
      try {
        if ((lat === undefined) !== (lon === undefined)) throw new MobilityError("Give both latitude and longitude, or neither.");
        const system = client.system(system_id);
        const { stations, version, statusUpdated } = await loadStations(system);
        let rows = include_out_of_service ? stations : stations.filter((s) => s.isInstalled !== false);
        const q = query?.trim().toLowerCase();
        if (q) rows = rows.filter((s) => `${s.name ?? ""} ${s.address ?? ""}`.toLowerCase().includes(q));
        if (min_vehicles > 0) rows = rows.filter((s) => (s.vehiclesAvailable ?? 0) >= min_vehicles);
        if (lat !== undefined && lon !== undefined) {
          rows = rows
            .filter((s) => s.lat !== null && s.lon !== null)
            .map((s) => ({ ...s, distanceM: distanceMeters(lat, lon, s.lat!, s.lon!) }))
            .filter((s) => s.distanceM! <= radius_m)
            .sort((a, b) => a.distanceM! - b.distanceM!);
        }
        return ok({
          system: { systemId: system.id, name: system.name, gbfsVersion: version, statusUpdated },
          stationsInFeed: stations.length,
          matched: rows.length,
          returned: Math.min(rows.length, limit),
          truncated: rows.length > limit,
          stations: rows.slice(0, limit),
          note:
            stations.length === 0
              ? `${system.name} published an empty station list. The feed answers but holds no stations right now, so this is not proof that there are none.`
              : `stale = true when the station last reported more than ${STALE_MINUTES} minutes ago; treat its counts with care.`,
        });
      } catch (e) {
        return fail(e);
      }
    },
  );

  // 7. One station
  server.registerTool(
    "mobility_be_get_station",
    {
      title: "One shared-bike station",
      description:
        "Live status of one station by station_id (from mobility_be_find_stations): capacity, vehicles available per type, free docks, " +
        "renting/returning flags and last report time. Use to re-check a station just before leaving.",
      inputSchema: {
        system_id: z.string().describe("System id from mobility_be_list_shared_mobility_systems"),
        station_id: z.string().describe("station_id from mobility_be_find_stations"),
      },
      annotations: READ_ONLY,
    },
    async ({ system_id, station_id }) => {
      try {
        const system = client.system(system_id);
        const { stations, version, statusUpdated } = await loadStations(system);
        const station = stations.find((s) => s.stationId === station_id);
        if (!station) throw new MobilityError(`Station ${station_id} not found in ${system.name}.`);
        return ok({ system: { systemId: system.id, name: system.name, gbfsVersion: version, statusUpdated }, station });
      } catch (e) {
        return fail(e);
      }
    },
  );

  // 8. Free-floating vehicles
  server.registerTool(
    "mobility_be_find_vehicles",
    {
      title: "Shared scooters, bikes and cars near a point",
      description:
        "Rentable vehicles of one system parked near a point (GBFS free_bike_status or vehicle_status): how many within radius_m, " +
        "split by type, and the nearest ones with distance, remaining range and battery. Reserved and disabled vehicles are " +
        "left out unless include_unavailable is true. Vehicle ids are not returned (operators rotate them for privacy). " +
        "Use for 'how many Dott scooters are near the station' or 'is there a Getaround car near our office'.",
      inputSchema: {
        system_id: z.string().describe("System id, e.g. dott-ghent, lime_brussels, BoltEU_Brussels, voi_Antwerp, getaround_gent"),
        latitude,
        longitude,
        radius_m: z.number().int().min(50).max(10_000).default(500),
        include_unavailable: z.boolean().default(false).describe("Also count reserved and disabled vehicles"),
        limit: z.number().int().min(1).max(50).default(10).describe("How many nearest vehicles to list"),
      },
      annotations: READ_ONLY,
    },
    async ({ system_id, latitude: lat, longitude: lon, radius_m, include_unavailable, limit }) => {
      try {
        const system = client.system(system_id);
        const [status, types] = await Promise.all([
          client.feed(system, ["vehicle_status", "free_bike_status"]),
          client.optionalFeed(system, "vehicle_types"),
        ]);
        const labels = vehicleTypeLabels(types);
        const raw: any[] = status.payload?.data?.vehicles ?? status.payload?.data?.bikes ?? [];
        // GBFS lets a vehicle parked at a station omit lat/lon (it then carries station_id); those cannot be placed here.
        const withoutCoordinates = raw.filter((v) => numOrNull(v.lat) === null || numOrNull(v.lon) === null).length;
        const rows: VehicleRow[] = raw
          .filter((v) => numOrNull(v.lat) !== null && numOrNull(v.lon) !== null)
          .map((v) => {
            const range = numOrNull(v.current_range_meters);
            const fuel = numOrNull(v.current_fuel_percent);
            return {
              vehicleTypeId: v.vehicle_type_id ? String(v.vehicle_type_id) : null,
              type: v.vehicle_type_id ? labels.get(String(v.vehicle_type_id)) ?? null : null,
              lat: Number(v.lat),
              lon: Number(v.lon),
              distanceM: distanceMeters(lat, lon, Number(v.lat), Number(v.lon)),
              isReserved: boolOrNull(v.is_reserved),
              isDisabled: boolOrNull(v.is_disabled),
              currentRangeKm: range === null ? null : Math.round(range / 100) / 10,
              // GBFS current_fuel_percent is a fraction 0..1
              batteryPercent: fuel === null ? null : Math.round(fuel * 100),
              stationId: v.station_id ? String(v.station_id) : null,
              lastReported: gbfsTime(v.last_reported),
            };
          })
          .filter((v) => v.distanceM <= radius_m)
          .filter((v) => include_unavailable || (!v.isReserved && !v.isDisabled))
          .sort((a, b) => a.distanceM - b.distanceM);
        const byType: Record<string, number> = {};
        for (const v of rows) {
          const k = v.type ?? v.vehicleTypeId ?? "unknown";
          byType[k] = (byType[k] ?? 0) + 1;
        }
        return ok({
          system: { systemId: system.id, name: system.name, gbfsVersion: status.version, feed: status.name, updated: gbfsTime(status.payload?.last_updated) },
          center: { latitude: lat, longitude: lon, radiusM: radius_m },
          vehiclesInFeed: raw.length,
          count: rows.length,
          byType,
          nearest: rows.slice(0, limit),
          vehiclesWithoutCoordinates: withoutCoordinates,
          note:
            raw.length === 0
              ? `${system.name} published an empty vehicle list. The feed answers but lists no vehicles anywhere, so count 0 says nothing about this spot.`
              : withoutCoordinates
                ? `${withoutCoordinates} vehicles in the feed have no coordinates (parked at a station); use mobility_be_find_stations for those.`
                : undefined,
        });
      } catch (e) {
        return fail(e);
      }
    },
  );

  // 9. Ghent car parks
  server.registerTool(
    "mobility_be_list_ghent_car_parks",
    {
      title: "Ghent car parks, live occupancy",
      description:
        "Ghent's public car parks (Mobiliteitsbedrijf Gent) with free spaces, total capacity, occupation percentage, open now, " +
        "temporarily closed, opening hours, address and whether it lies inside the low-emission zone. Updated every few minutes. " +
        "Use for 'where can a visitor park near the Vrijdagmarkt' or 'is Sint-Pietersplein full'.",
      inputSchema: {
        only_open: z.boolean().default(false).describe("Only car parks that are open now and not temporarily closed"),
        latitude: latitude.optional(),
        longitude: longitude.optional(),
      },
      annotations: READ_ONLY,
    },
    async ({ only_open, latitude: lat, longitude: lon }) => {
      try {
        if ((lat === undefined) !== (lon === undefined)) throw new MobilityError("Give both latitude and longitude, or neither.");
        const { total, results } = await client.gentRecords(GENT_DATASETS.carParks, { order_by: "name" });
        let rows = results.map(normalizeGentCarPark);
        if (only_open) rows = rows.filter((r) => r.isOpenNow === true && r.temporarilyClosed !== true);
        if (lat !== undefined && lon !== undefined) {
          rows = rows
            .map((r) => ({ ...r, distanceM: r.lat !== null && r.lon !== null ? distanceMeters(lat, lon, r.lat, r.lon) : null }))
            .sort((a, b) => (a.distanceM ?? Infinity) - (b.distanceM ?? Infinity));
        }
        return ok({
          total,
          returned: rows.length,
          freeSpacesTotal: rows.reduce((s, r) => s + (r.availableSpaces ?? 0), 0),
          carParks: rows,
          source: `data.stad.gent dataset ${GENT_DATASETS.carParks} (Modellicentie Gratis Hergebruik)`,
        });
      } catch (e) {
        return fail(e);
      }
    },
  );

  // 10. Ghent bike parkings
  server.registerTool(
    "mobility_be_list_ghent_bike_parkings",
    {
      title: "Ghent bike parkings, live occupancy",
      description:
        "Free and occupied places in Ghent's monitored indoor bike parkings, with the time of the last count. Use for " +
        "'can I still park my bike in the city centre'. Only the bike parkings the city publishes in real time are included.",
      inputSchema: {},
      annotations: READ_ONLY,
    },
    async () => {
      try {
        const { total, results } = await client.gentRecords(GENT_DATASETS.bikeParkings);
        const rows = results.map((r) => ({
          id: r.id ? String(r.id) : null,
          name: r.facilityname ? String(r.facilityname) : null,
          freePlaces: numOrNull(r.freeplaces),
          occupiedPlaces: numOrNull(r.occupiedplaces),
          totalPlaces: numOrNull(r.totalplaces),
          occupationPercent: numOrNull(r.occupation ?? r.bezetting),
          lat: numOrNull(r.geo_point_2d?.lat),
          lon: numOrNull(r.geo_point_2d?.lon),
          updated: r.time ? String(r.time) : null,
        }));
        return ok({
          total,
          bikeParkings: rows,
          source: `data.stad.gent dataset ${GENT_DATASETS.bikeParkings} (Modellicentie Gratis Hergebruik)`,
        });
      } catch (e) {
        return fail(e);
      }
    },
  );
}

export function normalizeGentCarPark(r: any) {
  let address: string | null = null;
  let phone: string | null = null;
  if (typeof r?.locationanddimension === "string" && r.locationanddimension) {
    try {
      const l = JSON.parse(r.locationanddimension);
      // The feed uses "?" for an unknown value (seen in roadName and roadNumber).
      address = l?.roadName && String(l.roadName).trim() !== "?" ? String(l.roadName).replace(/\s*\n\s*/g, ", ") : null;
      phone = l?.contactDetailsTelephoneNumber ? String(l.contactDetailsTelephoneNumber).replace(/\s*\n\s*/g, " ") : null;
    } catch {
      // leave address and phone empty; the raw string is not reliable JSON
    }
  }
  const toBool = (v: unknown) => (v === 1 || v === "1" || v === true ? true : v === 0 || v === "0" || v === false ? false : null);
  return {
    name: r?.name ? String(r.name) : null,
    availableSpaces: numOrNull(r?.availablecapacity),
    totalCapacity: numOrNull(r?.totalcapacity),
    occupationPercent: numOrNull(r?.occupation),
    isOpenNow: toBool(r?.isopennow),
    temporarilyClosed: toBool(r?.temporaryclosed),
    freeParking: toBool(r?.freeparking),
    openingTimes: r?.openingtimesdescription ? String(r.openingtimesdescription) : null,
    category: r?.categorie ? String(r.categorie) : null,
    type: r?.type ? String(r.type) : null,
    operator: r?.operatorinformation ? String(r.operatorinformation) : null,
    address,
    phone,
    lat: numOrNull(r?.location?.lat),
    lon: numOrNull(r?.location?.lon),
    url: r?.urllinkaddress ? String(r.urllinkaddress) : null,
    lastUpdate: r?.lastupdate ? String(r.lastupdate) : null,
    distanceM: null as number | null,
  };
}

export const TOOL_NAMES = [
  "mobility_be_list_public_holidays",
  "mobility_be_list_school_holidays",
  "mobility_be_check_date",
  "mobility_be_count_working_days",
  "mobility_be_list_shared_mobility_systems",
  "mobility_be_find_stations",
  "mobility_be_get_station",
  "mobility_be_find_vehicles",
  "mobility_be_list_ghent_car_parks",
  "mobility_be_list_ghent_bike_parkings",
];
