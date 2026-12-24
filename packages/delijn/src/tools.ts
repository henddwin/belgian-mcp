import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { DeLijnClient, DeLijnError, buildPath, configFromEnv } from "./client.js";

export const SERVER_INFO = { name: "belgian-mcp-delijn", version: "0.1.0" };

export const INSTRUCTIONS =
  "Read-only access to De Lijn open data: bus and tram stops, lines, timetables, real-time departures, detours and disruptions in Flanders. " +
  "Nothing can be changed through this server and it cannot plan a route from A to B or buy tickets. " +
  "A stop is identified by an entity number plus a stop number, a line by an entity number plus an internal line number plus a direction (HEEN or TERUG). " +
  "Find those with delijn_search_stops, delijn_find_stops_nearby or delijn_search_lines first, then ask for departures or disruptions. " +
  "All times are Belgian local time. Field names in De Lijn's data are Dutch; this server returns English field names. " +
  "Attribute De Lijn as the source when you show this data.";

// One client per process, so the cache of static data stays warm across requests.
let shared: DeLijnClient | null = null;
export function sharedDeLijnClient(): DeLijnClient {
  if (!shared) shared = new DeLijnClient(configFromEnv());
  return shared;
}

export function createServer(delijn: DeLijnClient = sharedDeLijnClient()): McpServer {
  const server = new McpServer(SERVER_INFO, { instructions: INSTRUCTIONS });
  registerTools(server, delijn);
  return server;
}

// ---------- helpers ----------

function ok(data: unknown) {
  return { content: [{ type: "text" as const, text: JSON.stringify(data, null, 1) }] };
}
function fail(e: unknown) {
  const message = e instanceof Error ? e.message : String(e);
  return { content: [{ type: "text" as const, text: JSON.stringify({ error: message }) }], isError: true };
}
const READ_ONLY = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true } as const;

function limitList<T>(items: T[], limit: number) {
  return { items: items.slice(0, limit), returned: Math.min(items.length, limit), total: items.length, truncated: items.length > limit };
}

/** De Lijn's documented samples sometimes show a single value where the schema says list. Accept both. */
export function asArray<T = any>(v: unknown): T[] {
  if (v === undefined || v === null) return [];
  return Array.isArray(v) ? (v as T[]) : [v as T];
}
const str = (v: unknown): string | null => (v === undefined || v === null || v === "" ? null : String(v));
const int = (v: unknown): number | null => {
  if (v === undefined || v === null || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};
/** Keep an object only when it has content (multilingual maps are often empty). */
const obj = (v: unknown): Record<string, unknown> | null =>
  v && typeof v === "object" && !Array.isArray(v) && Object.keys(v as object).length > 0 ? (v as Record<string, unknown>) : null;

/** geoCoordinaat is {latitude, longitude} in the schema and "lat,lng" in some samples. */
export function geo(v: unknown): { latitude: number; longitude: number } | null {
  if (!v) return null;
  if (typeof v === "string") {
    const [a, b] = v.split(",").map((x) => Number(x.trim()));
    return Number.isFinite(a) && Number.isFinite(b) ? { latitude: a, longitude: b } : null;
  }
  if (typeof v === "object") {
    const a = Number((v as any).latitude);
    const b = Number((v as any).longitude);
    return Number.isFinite(a) && Number.isFinite(b) ? { latitude: a, longitude: b } : null;
  }
  return null;
}

/** Current wall-clock time in Belgium as "YYYY-MM-DDTHH:mm:ss". */
export function brusselsNow(now: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat("sv-SE", {
    timeZone: "Europe/Brussels",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  }).format(now);
  return parts.replace(" ", "T");
}
export function brusselsToday(now: Date = new Date()): string {
  return brusselsNow(now).slice(0, 10);
}

const HAS_OFFSET = /(Z|[+-]\d{2}:?\d{2})$/;
/**
 * Milliseconds for a De Lijn timestamp. Timestamps without an offset are Belgian wall-clock time;
 * they are placed on a "wall clock" axis so that two of them, or one and brusselsNow(), can be subtracted.
 */
function wallMs(ts: string | null): { ms: number; absolute: boolean } | null {
  // A date without a time of day (as in De Lijn's OpenAPI examples) cannot give a delay or a countdown.
  if (!ts || !/T\d{2}:\d{2}/.test(ts)) return null;
  if (HAS_OFFSET.test(ts)) {
    const ms = Date.parse(ts);
    return Number.isFinite(ms) ? { ms, absolute: true } : null;
  }
  const ms = Date.parse(`${ts}Z`);
  return Number.isFinite(ms) ? { ms, absolute: false } : null;
}
export function minutesBetween(from: string | null, to: string | null): number | null {
  const a = wallMs(from);
  const b = wallMs(to);
  if (!a || !b || a.absolute !== b.absolute) return null;
  return Math.round((b.ms - a.ms) / 60_000);
}
export function minutesUntil(ts: string | null, now: Date = new Date()): number | null {
  const t = wallMs(ts);
  if (!t) return null;
  const ref = t.absolute ? now.getTime() : Date.parse(`${brusselsNow(now)}Z`);
  return Math.round((t.ms - ref) / 60_000);
}
const UNTIMED_WARNING =
  "Some times from De Lijn carry no time of day, so the fromTime/toTime filter could not be applied to them. They are kept in the list; check them yourself.";
/** "HH:mm" of a timestamp, or null for a date without time. */
function clock(ts: string | null): string | null {
  const m = ts?.match(/T(\d{2}:\d{2})/);
  return m ? m[1] : null;
}

// ---------- normalizers (field names from De Lijn's OpenAPI schemas) ----------

export function normStop(h: any) {
  const place = h?.plaats;
  return {
    entity: int(h?.entiteitnummer),
    stopNumber: int(h?.haltenummer),
    name: str(h?.omschrijving),
    longName: str(h?.omschrijvingLang),
    municipalityNumber: int(h?.gemeentenummer),
    municipality: str(h?.omschrijvingGemeente),
    districtCode: str(h?.districtCode),
    location: geo(h?.geoCoordinaat),
    accessibility: asArray<string>(h?.halteToegankelijkheden),
    language: str(h?.taal),
    classification: str(h?.classificatie),
    vehicleTypes: asArray<string>(h?.bedieningsTypes),
    place: place ? { name: str(place.plaatsNaam), shortName: str(place.verkortePlaatsNaam), location: geo(place.geoCoordinaat) } : null,
  };
}

export function normDirection(l: any) {
  return {
    entity: int(l?.entiteitnummer),
    lineNumber: int(l?.lijnnummer),
    publicLineNumber: str(l?.lijnNummerPubliek),
    direction: str(l?.richting),
    description: str(l?.omschrijving),
    destination: str(l?.bestemming),
    colors: {
      foreground: str(l?.kleurVoorGrond),
      background: str(l?.kleurAchterGrond),
      foregroundBorder: str(l?.kleurVoorGrondRand),
      backgroundBorder: str(l?.kleurAchterGrondRand),
    },
  };
}

export function normLine(l: any) {
  return {
    entity: int(l?.entiteitnummer),
    lineNumber: int(l?.lijnnummer),
    publicLineNumber: str(l?.lijnnummerPubliek),
    description: str(l?.omschrijving),
    transportRegionCode: str(l?.vervoerRegioCode),
    public: typeof l?.publiek === "boolean" ? l.publiek : null,
    vehicleType: str(l?.vervoertype),
    serviceType: str(l?.bedieningtype),
    networkLayer: str(l?.vervoerslaag),
    validFrom: str(l?.lijnGeldigVan),
    validUntil: str(l?.lijnGeldigTot),
  };
}

export function normPassage(d: any, now: Date = new Date()) {
  const scheduled = str(d?.dienstregelingTijdstip);
  const expected = str(d?.doorkomstTijdstip);
  const statuses = asArray<string>(d?.predictionStatussen);
  return {
    passageId: str(d?.doorkomstId),
    entity: int(d?.entiteitnummer),
    lineNumber: int(d?.lijnnummer),
    direction: str(d?.richting),
    tripNumber: str(d?.ritnummer),
    stopNumber: int(d?.haltenummer),
    destination: str(d?.plaatsBestemming) ?? str(d?.bestemming),
    destinationShort: str(d?.bestemming),
    via: asArray<string>(d?.vias),
    scheduledTime: scheduled,
    expectedTime: expected,
    /** Positive = late. Null when there is no real-time prediction. */
    delayMinutes: expected ? minutesBetween(scheduled, expected) : null,
    minutesUntil: minutesUntil(expected ?? scheduled, now),
    predictionStatuses: statuses,
    realtime: statuses.includes("REALTIME"),
    cancelled: d?.status === "CANCELLED" || statuses.includes("GESCHRAPT"),
    status: str(d?.status),
    vehicleNumber: str(d?.vrtnum),
  };
}

export function normNote(n: any) {
  return {
    id: int(n?.id),
    title: str(n?.titel),
    description: str(n?.omschrijving),
    entity: int(n?.entiteitnummer),
    lineNumber: int(n?.lijnnummer),
    direction: str(n?.richting),
    tripNumber: str(n?.ritnummer),
    stopNumber: int(n?.haltenummer),
  };
}
function notes(body: any) {
  return {
    tripNotes: asArray(body?.ritNotas).map(normNote),
    passageNotes: asArray(body?.doorkomstNotas).map(normNote),
    timetableNotes: asArray(body?.dienstregelingNotas).map(normNote),
  };
}

const briefDirection = (l: any) => {
  const d = normDirection(l);
  return { entity: d.entity, lineNumber: d.lineNumber, publicLineNumber: d.publicLineNumber, direction: d.direction, description: d.description };
};
const briefStop = (h: any) => {
  const s = normStop(h);
  return { entity: s.entity, stopNumber: s.stopNumber, name: s.longName ?? s.name, municipality: s.municipality };
};

export function normDetour(o: any) {
  return {
    reference: int(o?.referentieOmleiding),
    title: str(o?.titel),
    description: str(o?.omschrijving),
    type: str(o?.type),
    period: { start: str(o?.periode?.startDatum), end: str(o?.periode?.eindDatum) },
    days: asArray<string>(o?.omleidingsDagen),
    titleByLanguage: obj(o?.titelMeertalig),
    descriptionByLanguage: obj(o?.omschrijvingMeertalig),
    lines: asArray(o?.lijnrichtingen).map(briefDirection),
    stopsNotServed: asArray(o?.haltes).map(briefStop),
  };
}

export function normMessage(b: any) {
  return {
    id: str(b?.id),
    type: str(b?.type),
    subType: str(b?.subType),
    titleByLanguage: obj(b?.titel),
    shortDescriptionByLanguage: obj(b?.omschrijvingKort),
    mediumDescriptionByLanguage: obj(b?.omschrijvingMedium),
    descriptionByLanguage: obj(b?.omschrijving),
    period: { start: str(b?.periode?.startDatum), end: str(b?.periode?.eindDatum) },
    periodDescriptionByLanguage: obj(b?.periodeOmschrijving),
    urlByLanguage: obj(b?.url),
    urlTextByLanguage: obj(b?.urlTekst),
    createdAt: str(b?.aangemaaktOp),
    modifiedAt: str(b?.gewijzigdOp),
    lines: asArray(b?.lijnrichtingen).map(briefDirection),
    stops: asArray(b?.haltes).map(briefStop),
  };
}

/** "Omleidingen" answers carry planned detours (omleidingen) and unplanned disruptions (storingen). */
function splitDetours(...bodies: any[]) {
  const seen = new Set<string>();
  const uniq = (list: any[]) =>
    list.map(normDetour).filter((d) => {
      const k = JSON.stringify([d.reference, d.title, d.period]);
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
  const detours = uniq(bodies.flatMap((b) => asArray(b?.omleidingen)));
  seen.clear();
  const disruptions = uniq(bodies.flatMap((b) => asArray(b?.storingen)));
  return { detours, disruptions };
}

function matches(needle: string | undefined, ...haystack: (string | null | undefined)[]): boolean {
  if (!needle) return true;
  const n = needle.toLowerCase();
  return haystack.some((h) => h && h.toLowerCase().includes(n));
}

/** Entity and stop number from a HATEOAS link such as ".../haltes/3/303980". */
function stopKeyFromLinks(links: unknown): { entity: number; stopNumber: number } | null {
  for (const l of asArray<any>(links)) {
    const m = typeof l?.url === "string" ? l.url.match(/\/haltes\/(\d+)\/(\d+)(?:[/?]|$)/) : null;
    if (m) return { entity: Number(m[1]), stopNumber: Number(m[2]) };
  }
  return null;
}

function daysApart(a: string, b: string): number {
  return Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);
}

// ---------- input schemas ----------

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD").describe("Date as YYYY-MM-DD");
const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Use HH:MM (24 hours)");
const entity = z
  .number()
  .int()
  .min(1)
  .describe("Entity number (entiteitnummer) of the stop or line, as returned by the search tools. delijn_list_entities lists them.");
const stopNumber = z.number().int().min(1).describe("Stop number (haltenummer) from a search or stop result.");
const lineNumber = z
  .number()
  .int()
  .min(0)
  .describe("Internal line number (lijnnummer) from a search result. It can differ from the public number on the vehicle.");
const direction = z.enum(["HEEN", "TERUG"]).describe("Direction of the line: HEEN (outbound) or TERUG (return).");
const latitude = z.number().min(-90).max(90).describe("Latitude in decimal degrees (WGS84), for example 51.056064");
const longitude = z.number().min(-180).max(180).describe("Longitude in decimal degrees (WGS84), for example 3.797336");
const near = z
  .object({ latitude, longitude })
  .optional()
  .describe("Optional position of the user. De Lijn uses it to rank closer results first.");

export const TOOL_NAMES = [
  "delijn_search_stops",
  "delijn_search_lines",
  "delijn_find_stops_nearby",
  "delijn_get_stop",
  "delijn_get_stop_departures",
  "delijn_get_stop_timetable",
  "delijn_list_stop_disruptions",
  "delijn_get_line",
  "delijn_list_line_stops",
  "delijn_get_line_timetable",
  "delijn_get_line_realtime",
  "delijn_get_trip",
  "delijn_list_line_disruptions",
  "delijn_list_detours",
  "delijn_list_messages",
  "delijn_list_lines",
  "delijn_list_entities",
  "delijn_list_municipalities",
  "delijn_list_municipality_stops",
  "delijn_list_transport_regions",
] as const;

// ---------- tools ----------

export function registerTools(server: McpServer, delijn: DeLijnClient) {
  const core = (path: string, query = {}, opts: { cache?: boolean } = {}) => delijn.get("core", path, query, opts);
  const search = (path: string, query = {}) => delijn.get("search", path, query);

  /** Stop number -> name for one line direction (cached static data). */
  async function stopNames(e: number, l: number, d: string): Promise<Map<number, string>> {
    const body = await core(buildPath("lijnen", e, l, "lijnrichtingen", d, "haltes"));
    const map = new Map<number, string>();
    for (const h of asArray(body?.haltes)) {
      const s = normStop(h);
      if (s.stopNumber !== null) map.set(s.stopNumber, s.longName ?? s.name ?? "");
    }
    return map;
  }

  /** Trips ("ritten") of one line direction with their passages, shared by timetable, real-time and trip tools. */
  function normTrips(body: any, names: Map<number, string>, now: Date) {
    return asArray(body?.ritDoorkomsten).map((r: any) => {
      const passages = asArray(r?.doorkomsten).map((d) => {
        const p = normPassage(d, now);
        return {
          stopNumber: p.stopNumber,
          stopName: p.stopNumber !== null ? names.get(p.stopNumber) ?? null : null,
          scheduledTime: p.scheduledTime,
          expectedTime: p.expectedTime,
          delayMinutes: p.delayMinutes,
          realtime: p.realtime,
          cancelled: p.cancelled,
          vehicleNumber: p.vehicleNumber,
        };
      });
      return {
        tripNumber: str(r?.ritnummer),
        destination: str(r?.plaatsBestemming) ?? str(r?.bestemming),
        destinationShort: str(r?.bestemming),
        via: asArray<string>(r?.vias),
        firstStopTime: passages[0]?.scheduledTime ?? null,
        lastStopTime: passages.at(-1)?.scheduledTime ?? null,
        passages,
      };
    });
  }

  // 1. Search stops
  server.registerTool(
    "delijn_search_stops",
    {
      title: "Search De Lijn stops by name",
      description:
        "Finds stops by (part of) their name or place, for example \"Veemarkt\" or \"Gent Sint-Pieters\". Returns each stop's entity number and stop number " +
        "(needed by every other stop tool), name, municipality, coordinates and accessibility, plus the total number of hits. Use this first when the user names a stop.",
      inputSchema: {
        query: z.string().min(1).describe("Text to search for: stop name, street or place"),
        near,
        limit: z.number().int().min(1).max(100).optional().describe("Maximum number of stops (default 10)"),
        offset: z.number().int().min(0).optional().describe("Start position in the hit list, for paging (default 0)"),
      },
      annotations: READ_ONLY,
    },
    async (a) => {
      try {
        const body = await search(buildPath("zoek", "haltes", a.query), {
          huidigePositie: a.near ? `${a.near.latitude},${a.near.longitude}` : undefined,
          startIndex: a.offset,
          maxAantalHits: a.limit ?? 10,
        });
        const stops = asArray(body?.haltes).map(normStop);
        return ok({ query: a.query, totalHits: int(body?.aantalHits), returned: stops.length, offset: a.offset ?? 0, stops });
      } catch (e) {
        return fail(e);
      }
    },
  );

  // 2. Search lines
  server.registerTool(
    "delijn_search_lines",
    {
      title: "Search De Lijn lines by number or name",
      description:
        "Finds line directions by public line number or description, for example \"48\" or \"Hamont\". Returns one row per direction with entity number, " +
        "internal line number, public line number, direction (HEEN/TERUG), description, destination and colours. Use this first when the user names a line; " +
        "the same public number can exist in several entities, so check the description.",
      inputSchema: {
        query: z.string().min(1).describe("Public line number or text from the line description"),
        near,
        limit: z.number().int().min(1).max(100).optional().describe("Maximum number of line directions (default 10)"),
        offset: z.number().int().min(0).optional().describe("Start position in the hit list, for paging (default 0)"),
      },
      annotations: READ_ONLY,
    },
    async (a) => {
      try {
        const body = await search(buildPath("zoek", "lijnrichtingen", a.query), {
          huidigePositie: a.near ? `${a.near.latitude},${a.near.longitude}` : undefined,
          startIndex: a.offset,
          maxAantalHits: a.limit ?? 10,
        });
        const lines = asArray(body?.lijnrichtingen).map(normDirection);
        return ok({ query: a.query, totalHits: int(body?.aantalHits), returned: lines.length, offset: a.offset ?? 0, lineDirections: lines });
      } catch (e) {
        return fail(e);
      }
    },
  );

  // 3. Stops nearby
  server.registerTool(
    "delijn_find_stops_nearby",
    {
      title: "Find stops near a coordinate",
      description:
        "Returns the stops within a radius of a latitude/longitude, with name, distance in metres and coordinates, nearest first as De Lijn orders them. " +
        "Use it for \"which stops are near our office\" once you have coordinates. The entity number is read from the link De Lijn adds to each stop when present; " +
        "if it is null, look the stop up with delijn_search_stops.",
      inputSchema: {
        latitude,
        longitude,
        radiusMeters: z.number().int().min(1).max(5000).optional().describe("Search radius in metres (De Lijn's default is 750)"),
        limit: z.number().int().min(1).max(50).optional().describe("Maximum number of stops (De Lijn's default and maximum is 50)"),
      },
      annotations: READ_ONLY,
    },
    async (a) => {
      try {
        const body = await core(buildPath("haltes", "indebuurt", `${a.latitude},${a.longitude}`), {
          radius: a.radiusMeters,
          maxAantalHaltes: a.limit,
        });
        const stops = asArray(body?.punten).map((p: any) => {
          const key = stopKeyFromLinks(p?.links);
          return {
            id: str(p?.id),
            entity: key?.entity ?? null,
            stopNumber: key?.stopNumber ?? int(p?.id),
            name: str(p?.naam),
            distanceMeters: int(p?.afstand),
            location: geo(p?.geoCoordinaat),
          };
        });
        return ok({ center: { latitude: a.latitude, longitude: a.longitude }, radiusMeters: a.radiusMeters ?? 750, returned: stops.length, stops });
      } catch (e) {
        return fail(e);
      }
    },
  );

  // 4. One stop
  server.registerTool(
    "delijn_get_stop",
    {
      title: "Details of one stop",
      description:
        "Returns one stop (name, municipality, coordinates, accessibility, language, classification) and every line direction that serves it. " +
        "Use it to answer \"which lines stop here\" or to confirm a stop before asking for departures.",
      inputSchema: { entity, stopNumber },
      annotations: READ_ONLY,
    },
    async (a) => {
      try {
        const [stop, dirs] = await Promise.all([
          core(buildPath("haltes", a.entity, a.stopNumber)),
          core(buildPath("haltes", a.entity, a.stopNumber, "lijnrichtingen")),
        ]);
        return ok({ stop: normStop(stop), lineDirections: asArray(dirs?.lijnrichtingen).map(normDirection) });
      } catch (e) {
        return fail(e);
      }
    },
  );

  // 5. Real-time departures
  server.registerTool(
    "delijn_get_stop_departures",
    {
      title: "Real-time departures at a stop",
      description:
        "Returns the next vehicles passing a stop right now: public line number, destination, scheduled time, expected time, delay in minutes, minutes until " +
        "passage, whether the prediction is real-time and whether the trip is cancelled, plus notes about detours. Use it for \"when is the next bus at stop X\". " +
        "This answer is never cached. For another day or a fixed hour use delijn_get_stop_timetable.",
      inputSchema: {
        entity,
        stopNumber,
        limit: z.number().int().min(1).max(100).optional().describe("Maximum number of passages (De Lijn's default is 10)"),
      },
      annotations: READ_ONLY,
    },
    async (a) => {
      try {
        const now = new Date();
        const [body, dirs] = await Promise.all([
          core(buildPath("haltes", a.entity, a.stopNumber, "real-time"), { maxAantalDoorkomsten: a.limit }, { cache: false }),
          core(buildPath("haltes", a.entity, a.stopNumber, "lijnrichtingen")),
        ]);
        const lineInfo = new Map<string, ReturnType<typeof normDirection>>();
        for (const d of asArray(dirs?.lijnrichtingen).map(normDirection)) lineInfo.set(`${d.entity}/${d.lineNumber}/${d.direction}`, d);
        const departures = asArray(body?.halteDoorkomsten).flatMap((h: any) =>
          asArray(h?.doorkomsten).map((d) => {
            const p = normPassage(d, now);
            const info = lineInfo.get(`${p.entity}/${p.lineNumber}/${p.direction}`);
            return { publicLineNumber: info?.publicLineNumber ?? null, lineDescription: info?.description ?? null, ...p };
          }),
        );
        return ok({
          stop: { entity: a.entity, stopNumber: a.stopNumber },
          askedAt: brusselsNow(now),
          timezone: "Europe/Brussels",
          returned: departures.length,
          departures,
          ...notes(body),
        });
      } catch (e) {
        return fail(e);
      }
    },
  );

  // 6. Stop timetable
  server.registerTool(
    "delijn_get_stop_timetable",
    {
      title: "Scheduled passages at a stop on a day",
      description:
        "Returns the planned timetable of a stop for one day (default today in Belgium): time, line, destination and trip number per passage, plus timetable notes. " +
        "Use it for future days or \"first bus after 07:30 tomorrow\". Filter with lineNumber and fromTime to keep the answer small. " +
        "These are scheduled times, not real-time predictions.",
      inputSchema: {
        entity,
        stopNumber,
        date: isoDate.optional().describe("Day as YYYY-MM-DD (default: today in Belgium)"),
        lineNumber: lineNumber.optional().describe("Only passages of this internal line number"),
        fromTime: hhmm.optional().describe("Only passages at or after this time, HH:MM"),
        toTime: hhmm.optional().describe("Only passages at or before this time, HH:MM"),
        limit: z.number().int().min(1).max(500).optional().describe("Maximum number of passages (default 40)"),
      },
      annotations: READ_ONLY,
    },
    async (a) => {
      try {
        const now = new Date();
        const date = a.date ?? brusselsToday(now);
        const [body, dirs] = await Promise.all([
          core(buildPath("haltes", a.entity, a.stopNumber, "dienstregelingen"), { datum: date }),
          core(buildPath("haltes", a.entity, a.stopNumber, "lijnrichtingen")),
        ]);
        const lineInfo = new Map<string, ReturnType<typeof normDirection>>();
        for (const d of asArray(dirs?.lijnrichtingen).map(normDirection)) lineInfo.set(`${d.entity}/${d.lineNumber}/${d.direction}`, d);
        let untimed = 0;
        const all = asArray(body?.halteDoorkomsten)
          .flatMap((h: any) => asArray(h?.doorkomsten))
          .map((d) => {
            const p = normPassage(d, now);
            return {
              scheduledTime: p.scheduledTime,
              publicLineNumber: lineInfo.get(`${p.entity}/${p.lineNumber}/${p.direction}`)?.publicLineNumber ?? null,
              entity: p.entity,
              lineNumber: p.lineNumber,
              direction: p.direction,
              destination: p.destination,
              via: p.via,
              tripNumber: p.tripNumber,
            };
          })
          .filter((p) => a.lineNumber === undefined || p.lineNumber === a.lineNumber)
          .filter((p) => {
            if (!a.fromTime && !a.toTime) return true;
            const c = clock(p.scheduledTime);
            if (!c) {
              untimed++;
              return true;
            }
            return (!a.fromTime || c >= a.fromTime) && (!a.toTime || c <= a.toTime);
          });
        const list = limitList(all, a.limit ?? 40);
        return ok({
          stop: { entity: a.entity, stopNumber: a.stopNumber },
          date,
          timezone: "Europe/Brussels",
          returned: list.returned,
          total: list.total,
          truncated: list.truncated,
          passages: list.items,
          ...notes(body),
          warning: untimed > 0 ? UNTIMED_WARNING : undefined,
        });
      } catch (e) {
        return fail(e);
      }
    },
  );

  // 7. Stop disruptions
  server.registerTool(
    "delijn_list_stop_disruptions",
    {
      title: "Detours and disruptions at a stop",
      description:
        "Returns the planned detours (omleidingen) and unplanned disruptions (storingen) that affect one stop on a day (default today): title, description, " +
        "period, the lines involved and the stops that are not served. Use it for \"is my stop served today\" or before sending staff or visitors to a stop.",
      inputSchema: { entity, stopNumber, date: isoDate.optional().describe("Day as YYYY-MM-DD (default: today in Belgium)") },
      annotations: READ_ONLY,
    },
    async (a) => {
      try {
        const date = a.date ?? brusselsToday();
        const q = { datum: date };
        let disruptionNote: string | undefined;
        const [det, dis] = await Promise.all([
          core(buildPath("haltes", a.entity, a.stopNumber, "omleidingen"), q, { cache: false }),
          core(buildPath("haltes", a.entity, a.stopNumber, "storingen"), q, { cache: false }).catch((e) => {
            // The OpenAPI definition documents 404 on this one operation as "omleiding is niet gevonden" (nothing found).
            if (e instanceof DeLijnError && e.status === 404) {
              disruptionNote = `De Lijn answered HTTP 404 for disruptions at this stop, which its API definition documents as "omleiding is niet gevonden" (none found). ${e.message}`;
              return {};
            }
            throw e;
          }),
        ]);
        const out = splitDetours(det, dis);
        return ok({
          stop: { entity: a.entity, stopNumber: a.stopNumber },
          date,
          detourCount: out.detours.length,
          disruptionCount: out.disruptions.length,
          ...out,
          note: disruptionNote,
        });
      } catch (e) {
        return fail(e);
      }
    },
  );

  // 8. One line
  server.registerTool(
    "delijn_get_line",
    {
      title: "Details of one line",
      description:
        "Returns one line (public number, description, vehicle type such as BUS or TRAM, service type such as NORMAAL or BELBUS, network layer, transport region, " +
        "validity dates) and its directions with destination and colours. Use it after delijn_search_lines to confirm the line and to see which directions exist.",
      inputSchema: { entity, lineNumber },
      annotations: READ_ONLY,
    },
    async (a) => {
      try {
        const [line, dirs] = await Promise.all([
          core(buildPath("lijnen", a.entity, a.lineNumber)),
          core(buildPath("lijnen", a.entity, a.lineNumber, "lijnrichtingen")),
        ]);
        return ok({ line: normLine(line), directions: asArray(dirs?.lijnrichtingen).map(normDirection) });
      } catch (e) {
        return fail(e);
      }
    },
  );

  // 9. Stops of a line direction
  server.registerTool(
    "delijn_list_line_stops",
    {
      title: "Stops served by a line direction",
      description:
        "Returns the stops of one line in one direction, in the order De Lijn returns them, with stop number, name, municipality and coordinates. " +
        "Use it for \"does line 48 stop near X\" or to pick a stop number on a known line.",
      inputSchema: { entity, lineNumber, direction },
      annotations: READ_ONLY,
    },
    async (a) => {
      try {
        const body = await core(buildPath("lijnen", a.entity, a.lineNumber, "lijnrichtingen", a.direction, "haltes"));
        const stops = asArray(body?.haltes).map(normStop);
        return ok({ line: { entity: a.entity, lineNumber: a.lineNumber, direction: a.direction }, count: stops.length, stops });
      } catch (e) {
        return fail(e);
      }
    },
  );

  const tripFilters = {
    stopNumber: stopNumber.optional().describe("Only show the passage at this stop for each trip"),
    includeStops: z.boolean().optional().describe("Include every stop passage of each trip (default false: only first and last time)"),
    limit: z.number().int().min(1).max(200).optional().describe("Maximum number of trips (default 20)"),
  };
  function shapeTrips(
    trips: ReturnType<typeof normTrips>,
    a: { stopNumber?: number; includeStops?: boolean; limit?: number; fromTime?: string },
  ) {
    let rows = trips.map((t) => {
      const passages = a.stopNumber !== undefined ? t.passages.filter((p) => p.stopNumber === a.stopNumber) : t.passages;
      return { ...t, passages };
    });
    if (a.stopNumber !== undefined) rows = rows.filter((t) => t.passages.length > 0);
    let untimed = 0;
    if (a.fromTime) {
      const from = a.fromTime;
      rows = rows.filter((t) => {
        const ref = a.stopNumber !== undefined ? t.passages[0]?.scheduledTime ?? null : t.firstStopTime;
        const c = clock(ref);
        if (c === null) {
          untimed++;
          return true;
        }
        return c >= from;
      });
    }
    const list = limitList(rows, a.limit ?? 20);
    const keepPassages = a.includeStops || a.stopNumber !== undefined;
    return {
      returned: list.returned,
      total: list.total,
      truncated: list.truncated,
      trips: list.items.map((t) => (keepPassages ? t : { ...t, passages: undefined, stopCount: t.passages.length })),
      warning: untimed > 0 ? UNTIMED_WARNING : undefined,
    };
  }

  // 10. Line timetable
  server.registerTool(
    "delijn_get_line_timetable",
    {
      title: "Timetable of a line direction on a day",
      description:
        "Returns the planned trips of one line in one direction for a day (default today): trip number, destination, first and last stop time, and optionally the " +
        "time at every stop or at one chosen stop. Use it for \"how often does line X run on Sunday\" or \"last tram tonight\". The full day can be large, so use " +
        "fromTime, stopNumber and limit.",
      inputSchema: {
        entity,
        lineNumber,
        direction,
        date: isoDate.optional().describe("Day as YYYY-MM-DD (default: today in Belgium)"),
        fromTime: hhmm.optional().describe("Only trips whose first stop (or the chosen stop) is at or after this time, HH:MM"),
        ...tripFilters,
      },
      annotations: READ_ONLY,
    },
    async (a) => {
      try {
        const now = new Date();
        const date = a.date ?? brusselsToday(now);
        const [body, names] = await Promise.all([
          core(buildPath("lijnen", a.entity, a.lineNumber, "lijnrichtingen", a.direction, "dienstregelingen"), { datum: date }),
          stopNames(a.entity, a.lineNumber, a.direction),
        ]);
        return ok({
          line: { entity: a.entity, lineNumber: a.lineNumber, direction: a.direction },
          date,
          timezone: "Europe/Brussels",
          ...shapeTrips(normTrips(body, names, now), a),
          ...notes(body),
        });
      } catch (e) {
        return fail(e);
      }
    },
  );

  // 11. Line real-time
  server.registerTool(
    "delijn_get_line_realtime",
    {
      title: "Real-time trips on a line direction",
      description:
        "Returns the trips currently running or about to run on one line in one direction, with scheduled time, expected time, delay and vehicle number per stop " +
        "passage. Use it for \"where is line X now\" or \"is line X running late\". Never cached. Set stopNumber to see only one stop.",
      inputSchema: { entity, lineNumber, direction, ...tripFilters },
      annotations: READ_ONLY,
    },
    async (a) => {
      try {
        const now = new Date();
        const [body, names] = await Promise.all([
          core(buildPath("lijnen", a.entity, a.lineNumber, "lijnrichtingen", a.direction, "real-time"), {}, { cache: false }),
          stopNames(a.entity, a.lineNumber, a.direction),
        ]);
        const trips = normTrips(body, names, now).map((t) => {
          const delays = t.passages.map((p) => p.delayMinutes).filter((d): d is number => d !== null);
          return {
            ...t,
            maxDelayMinutes: delays.length ? Math.max(...delays) : null,
            cancelled: t.passages.length > 0 && t.passages.every((p) => p.cancelled),
          };
        });
        return ok({
          line: { entity: a.entity, lineNumber: a.lineNumber, direction: a.direction },
          askedAt: brusselsNow(now),
          timezone: "Europe/Brussels",
          ...shapeTrips(trips, a),
          ...notes(body),
        });
      } catch (e) {
        return fail(e);
      }
    },
  );

  // 12. One trip
  server.registerTool(
    "delijn_get_trip",
    {
      title: "One trip with all its stops",
      description:
        "Returns one trip (rit) of a line direction on an operating day with every stop passage: stop number and name, scheduled time, and expected time and delay " +
        "when real-time is known. Use it after a departures or timetable tool gave you a tripNumber, to answer \"when does this bus reach stop Y\".",
      inputSchema: {
        entity,
        lineNumber,
        direction,
        tripNumber: z.string().min(1).describe("Trip number (ritnummer) from a departures or timetable answer"),
        date: isoDate.optional().describe("Operating day as YYYY-MM-DD (default: today in Belgium)"),
      },
      annotations: READ_ONLY,
    },
    async (a) => {
      try {
        const now = new Date();
        const date = a.date ?? brusselsToday(now);
        const [body, names] = await Promise.all([
          core(buildPath("lijnen", a.entity, a.lineNumber, "lijnrichtingen", a.direction, "rit", a.tripNumber), { datum: date }, { cache: false }),
          stopNames(a.entity, a.lineNumber, a.direction),
        ]);
        const trips = normTrips(body, names, now);
        return ok({
          line: { entity: a.entity, lineNumber: a.lineNumber, direction: a.direction },
          date,
          timezone: "Europe/Brussels",
          found: trips.length > 0,
          trips,
          ...notes(body),
        });
      } catch (e) {
        return fail(e);
      }
    },
  );

  // 13. Line disruptions
  server.registerTool(
    "delijn_list_line_disruptions",
    {
      title: "Detours and disruptions on a line direction",
      description:
        "Returns the planned detours (omleidingen) and unplanned disruptions (storingen) for one line in one direction on a day (default today): title, description, " +
        "period, lines involved and stops not served. Use it for \"is line X diverted today\".",
      inputSchema: { entity, lineNumber, direction, date: isoDate.optional().describe("Day as YYYY-MM-DD (default: today in Belgium)") },
      annotations: READ_ONLY,
    },
    async (a) => {
      try {
        const date = a.date ?? brusselsToday();
        const base = ["lijnen", a.entity, a.lineNumber, "lijnrichtingen", a.direction] as const;
        const [det, dis] = await Promise.all([
          core(buildPath(...base, "omleidingen"), { datum: date }, { cache: false }),
          core(buildPath(...base, "storingen"), { datum: date }, { cache: false }),
        ]);
        const out = splitDetours(det, dis);
        return ok({
          line: { entity: a.entity, lineNumber: a.lineNumber, direction: a.direction },
          date,
          detourCount: out.detours.length,
          disruptionCount: out.disruptions.length,
          ...out,
        });
      } catch (e) {
        return fail(e);
      }
    },
  );

  // 14. Network-wide detours
  server.registerTool(
    "delijn_list_detours",
    {
      title: "All detours in a period",
      description:
        "Returns every detour (and any disruption De Lijn includes) across the whole network for a period of at most one month (default: today), with title, " +
        "description, period, lines and stops not served. Use it for an overview such as \"what is diverted in Gent this week\"; filter with contains " +
        "(matches title and description) or publicLineNumber. For one stop or one line the dedicated tools are cheaper.",
      inputSchema: {
        startDate: isoDate.optional().describe("First day, YYYY-MM-DD (default: today in Belgium)"),
        endDate: isoDate.optional().describe("Last day, YYYY-MM-DD (default: the start day). At most 31 days after the start."),
        contains: z.string().optional().describe("Only items whose title or description contains this text, for example a city name"),
        publicLineNumber: z.string().optional().describe("Only items that involve this public line number"),
        limit: z.number().int().min(1).max(500).optional().describe("Maximum number of items per list (default 50)"),
      },
      annotations: READ_ONLY,
    },
    async (a) => {
      try {
        const start = a.startDate ?? brusselsToday();
        const end = a.endDate ?? start;
        const span = daysApart(start, end);
        if (span < 0) throw new Error("endDate is before startDate.");
        if (span > 31) throw new Error("De Lijn returns detours for a period of at most one month. Choose a shorter period.");
        const body = await core("/omleidingen", { startDatum: `${start}T00:00:00`, eindDatum: `${end}T23:59:59` }, { cache: false });
        const keep = (d: ReturnType<typeof normDetour>) =>
          matches(a.contains, d.title, d.description) &&
          (!a.publicLineNumber || d.lines.some((l) => l.publicLineNumber === a.publicLineNumber));
        const out = splitDetours(body);
        const detours = limitList(out.detours.filter(keep), a.limit ?? 50);
        const disruptions = limitList(out.disruptions.filter(keep), a.limit ?? 50);
        return ok({
          period: { start, end },
          detours: { returned: detours.returned, total: detours.total, truncated: detours.truncated, items: detours.items },
          disruptions: { returned: disruptions.returned, total: disruptions.total, truncated: disruptions.truncated, items: disruptions.items },
        });
      } catch (e) {
        return fail(e);
      }
    },
  );

  // 15. Messages
  server.registerTool(
    "delijn_list_messages",
    {
      title: "Traveller messages (berichten)",
      description:
        "Returns De Lijn's traveller messages for a period (default today): type and sub-type, title and descriptions per language code, period, link, and the " +
        "lines and stops concerned. Without a scope it returns the whole network; give entity + stopNumber for one stop, or entity + lineNumber + direction for " +
        "one line direction. Use it for multilingual texts about works, events or strikes; delijn_list_stop_disruptions and delijn_list_line_disruptions give " +
        "the detour detail.",
      inputSchema: {
        entity: entity.optional(),
        stopNumber: stopNumber.optional(),
        lineNumber: lineNumber.optional(),
        direction: direction.optional(),
        startDate: isoDate.optional().describe("First day, YYYY-MM-DD (default: today in Belgium)"),
        endDate: isoDate.optional().describe("Last day, YYYY-MM-DD (default: the start day)"),
        limit: z.number().int().min(1).max(500).optional().describe("Maximum number of messages (default 50)"),
      },
      annotations: READ_ONLY,
    },
    async (a) => {
      try {
        const start = a.startDate ?? brusselsToday();
        const end = a.endDate ?? start;
        if (daysApart(start, end) < 0) throw new Error("endDate is before startDate.");
        const byStop = a.stopNumber !== undefined;
        const byLine = a.lineNumber !== undefined;
        if (byStop && byLine) throw new Error("Give either stopNumber or lineNumber, not both.");
        if ((byStop || byLine) && a.entity === undefined) throw new Error("entity is required together with stopNumber or lineNumber.");
        if (byLine && !a.direction) throw new Error("direction (HEEN or TERUG) is required together with lineNumber.");
        let body: any;
        let scope: Record<string, unknown>;
        if (byStop) {
          scope = { entity: a.entity, stopNumber: a.stopNumber };
          body = await core(buildPath("haltes", a.entity!, a.stopNumber!, "berichten"), { startDatum: start, eindDatum: end }, { cache: false });
        } else if (byLine) {
          scope = { entity: a.entity, lineNumber: a.lineNumber, direction: a.direction };
          body = await core(
            buildPath("lijnen", a.entity!, a.lineNumber!, "lijnrichtingen", a.direction!, "berichten"),
            { startDatum: start, eindDatum: end },
            { cache: false },
          );
        } else {
          scope = { network: true };
          body = await core("/berichten", { startDatum: `${start}T00:00:00`, eindDatum: `${end}T23:59:59` }, { cache: false });
        }
        const list = limitList(asArray(body?.berichten).map(normMessage), a.limit ?? 50);
        return ok({ scope, period: { start, end }, returned: list.returned, total: list.total, truncated: list.truncated, messages: list.items });
      } catch (e) {
        return fail(e);
      }
    },
  );

  // 16. Lines
  server.registerTool(
    "delijn_list_lines",
    {
      title: "List lines",
      description:
        "Returns lines with public number, internal number, entity, description, vehicle type, service type and validity dates: all of De Lijn, or the lines of " +
        "one entity, or the lines that serve one municipality. Use it for \"which lines serve Aalter\" or \"all tram lines in entity 1\". The full list is long, " +
        "so filter with contains, vehicleType or a scope.",
      inputSchema: {
        entity: entity.optional().describe("Only lines of this entity number"),
        municipalityNumber: z.number().int().min(1).optional().describe("Only lines that serve this municipality number (from delijn_list_municipalities)"),
        contains: z.string().optional().describe("Only lines whose public number or description contains this text"),
        vehicleType: z.string().optional().describe("Only lines of this vehicle type as De Lijn names it, for example BUS, TRAM or METRO"),
        limit: z.number().int().min(1).max(1000).optional().describe("Maximum number of lines (default 100)"),
      },
      annotations: READ_ONLY,
    },
    async (a) => {
      try {
        if (a.entity !== undefined && a.municipalityNumber !== undefined) throw new Error("Give either entity or municipalityNumber, not both.");
        const path =
          a.municipalityNumber !== undefined
            ? buildPath("gemeenten", a.municipalityNumber, "lijnen")
            : a.entity !== undefined
              ? buildPath("entiteiten", a.entity, "lijnen")
              : "/lijnen";
        const body = await core(path);
        const vt = a.vehicleType?.toUpperCase();
        const all = asArray(body?.lijnen)
          .map(normLine)
          .filter((l) => matches(a.contains, l.publicLineNumber, l.description))
          .filter((l) => !vt || l.vehicleType?.toUpperCase() === vt);
        const list = limitList(all, a.limit ?? 100);
        return ok({ returned: list.returned, total: list.total, truncated: list.truncated, lines: list.items });
      } catch (e) {
        return fail(e);
      }
    },
  );

  // 17. Entities
  server.registerTool(
    "delijn_list_entities",
    {
      title: "List De Lijn entities",
      description:
        "Returns De Lijn's entities (its regional operating units) with number, code and name. The entity number is part of every stop and line key. " +
        "Use it to explain an entity number or to test that the subscription key works.",
      inputSchema: {},
      annotations: READ_ONLY,
    },
    async () => {
      try {
        const body = await core("/entiteiten");
        const entities = asArray(body?.entiteiten).map((e: any) => ({ entity: int(e?.entiteitnummer), code: str(e?.entiteitcode), name: str(e?.omschrijving) }));
        return ok({ count: entities.length, entities });
      } catch (e) {
        return fail(e);
      }
    },
  );

  // 18. Municipalities
  server.registerTool(
    "delijn_list_municipalities",
    {
      title: "List municipalities",
      description:
        "Returns the municipalities De Lijn knows, with De Lijn's own municipality number (not the NIS code or the postcode), name and parent municipality. " +
        "Use it to find the number needed by delijn_list_municipality_stops and delijn_list_lines.",
      inputSchema: {
        entity: entity.optional().describe("Only municipalities of this entity number"),
        contains: z.string().optional().describe("Only municipalities whose name contains this text"),
        limit: z.number().int().min(1).max(2000).optional().describe("Maximum number of municipalities (default 100)"),
      },
      annotations: READ_ONLY,
    },
    async (a) => {
      try {
        const body = await core(a.entity !== undefined ? buildPath("entiteiten", a.entity, "gemeenten") : "/gemeenten");
        const all = asArray(body?.gemeenten)
          .map((g: any) => ({
            municipalityNumber: int(g?.gemeentenummer),
            name: str(g?.omschrijving),
            parent: obj(g?.hoofdGemeente)
              ? { municipalityNumber: int(g.hoofdGemeente.gemeentenummer), name: str(g.hoofdGemeente.omschrijving) }
              : null,
          }))
          .filter((g) => matches(a.contains, g.name));
        const list = limitList(all, a.limit ?? 100);
        return ok({ returned: list.returned, total: list.total, truncated: list.truncated, municipalities: list.items });
      } catch (e) {
        return fail(e);
      }
    },
  );

  // 19. Stops in a municipality
  server.registerTool(
    "delijn_list_municipality_stops",
    {
      title: "Stops in a municipality",
      description:
        "Returns the stops located in one municipality, with entity number, stop number, name, coordinates and accessibility. Use it for \"all stops in Aalter\" " +
        "or to find wheelchair-accessible stops in a town (accessibleOnly). Get the municipality number from delijn_list_municipalities.",
      inputSchema: {
        municipalityNumber: z.number().int().min(1).describe("De Lijn municipality number (gemeentenummer)"),
        contains: z.string().optional().describe("Only stops whose name contains this text"),
        accessibleOnly: z.boolean().optional().describe("Only stops marked accessible for reduced mobility (MOTORISCHE_BEPERKING or MOTORISCH_MET_ASSIST)"),
        limit: z.number().int().min(1).max(2000).optional().describe("Maximum number of stops (default 100)"),
      },
      annotations: READ_ONLY,
    },
    async (a) => {
      try {
        const body = await core(buildPath("gemeenten", a.municipalityNumber, "haltes"));
        const all = asArray(body?.haltes)
          .map(normStop)
          .filter((s) => matches(a.contains, s.name, s.longName))
          .filter((s) => !a.accessibleOnly || s.accessibility.some((x) => x === "MOTORISCHE_BEPERKING" || x === "MOTORISCH_MET_ASSIST"));
        const list = limitList(all, a.limit ?? 100);
        return ok({ municipalityNumber: a.municipalityNumber, returned: list.returned, total: list.total, truncated: list.truncated, stops: list.items });
      } catch (e) {
        return fail(e);
      }
    },
  );

  // 20. Transport regions
  server.registerTool(
    "delijn_list_transport_regions",
    {
      title: "List transport regions (vervoerregio's)",
      description:
        "Returns the Flemish transport regions with code, name and number. Lines carry a transport region code; use this to translate it, " +
        "for example VR = Vlaamse Rand.",
      inputSchema: {},
      annotations: READ_ONLY,
    },
    async () => {
      try {
        const body = await core("/vervoerregios");
        const regions = asArray(body?.vervoerRegios).map((r: any) => ({ code: str(r?.code), name: str(r?.naam), number: str(r?.nr) }));
        return ok({ count: regions.length, regions });
      } catch (e) {
        return fail(e);
      }
    },
  );
}
