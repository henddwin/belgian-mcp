import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { BasisregistersClient, configFromEnv } from "./client.js";

export const SERVER_INFO = { name: "belgian-mcp-basisregisters", version: "0.1.0" };

export const INSTRUCTIONS =
  "Read-only access to the official Flemish address and building register (Basisregisters Vlaanderen, " +
  "gebouwen- en adressenregister) and the Geopunt geocoding and cadastral parcel (CaPaKey) services. " +
  "Coverage is the Flemish Region; Geopunt geocoding also covers Brussels. Wallonia is not in these registers. " +
  "To check or clean up an address, start with basisregisters_match_address (structured parts) or " +
  "basisregisters_geocode_address (one free-text line). Address, street and building IDs are register object IDs. " +
  "Coordinates from the register are Belgian Lambert 72 (EPSG:31370) in metres; geocoding also returns WGS84. " +
  "Nothing can be changed through this server.";

// One client per process (serverless platforms often reuse instances).
let shared: BasisregistersClient | null = null;
export function sharedClient(): BasisregistersClient {
  if (!shared) shared = new BasisregistersClient(configFromEnv());
  return shared;
}

export function createServer(client: BasisregistersClient = sharedClient()): McpServer {
  const server = new McpServer(SERVER_INFO, { instructions: INSTRUCTIONS });
  registerTools(server, client);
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

const str = (v: unknown): string | null => (v === undefined || v === null || v === "" ? null : String(v));

/** Spelling of a register name object: {geografischeNaam:{spelling}} or {spelling}. */
export function spelling(v: any): string | null {
  if (!v || typeof v !== "object") return null;
  if (v.geografischeNaam) return str(v.geografischeNaam.spelling);
  return str(v.spelling);
}

/** Point from the register's GML (<gml:Point srsName=".../EPSG/0/31370"><gml:pos>x y</gml:pos>). */
export function parseGmlPoint(gml: unknown): { x: number; y: number; crs: string } | null {
  if (typeof gml !== "string") return null;
  const pos = gml.match(/<gml:pos>\s*([-\d.]+)\s+([-\d.]+)\s*<\/gml:pos>/);
  if (!pos) return null;
  const srs = gml.match(/EPSG\/0\/(\d+)/);
  return { x: Number(pos[1]), y: Number(pos[2]), crs: srs ? `EPSG:${srs[1]}` : "EPSG:31370" };
}

/** Number of corner points in a GML polygon, as a cheap size hint without returning the geometry. */
export function gmlPointCount(gml: unknown): number | null {
  if (typeof gml !== "string") return null;
  const list = gml.match(/<gml:posList>([^<]*)<\/gml:posList>/);
  if (!list) return null;
  return Math.floor(list[1].trim().split(/\s+/).length / 2);
}

/** Offset of the next page, read from the register's "volgende" link. */
export function nextOffset(volgende: unknown): number | null {
  if (typeof volgende !== "string" || !volgende) return null;
  try {
    const o = new URL(volgende).searchParams.get("offset");
    return o === null ? null : Number(o);
  } catch {
    return null;
  }
}

function page(items: unknown[], body: any, offset: number) {
  const next = nextOffset(body?.volgende);
  return { returned: items.length, offset, hasMore: next !== null, nextOffset: next, items };
}

const ADDRESS_STATUS = z.enum(["voorgesteld", "inGebruik", "gehistoreerd", "afgekeurd"]);
const limitSchema = (max: number, def: number) =>
  z.number().int().min(1).max(max).default(def).describe(`How many to return (1-${max}, default ${def})`);
const offsetSchema = z.number().int().min(0).max(1_000_000).default(0).describe("Zero-based offset for paging (use nextOffset)");
const objectId = (what: string) => z.number().int().positive().describe(`Object ID of the ${what} in the register`);
const nisCode = z.string().regex(/^\d{5}$/, "NIS code is 5 digits").describe("NIS code of the municipality (5 digits, e.g. 44021 for Gent)");

/** CaPaKey "11001B0001/00S000" (or with "-" instead of "/"). Returns [part before "/", part after]. */
export function splitCapakey(raw: string): [string, string] | null {
  const m = raw.trim().toUpperCase().match(/^(\d{5}[A-Z]\d{4})[/-](\d{2}[A-Z_]\d{3})$/);
  return m ? [m[1], m[2]] : null;
}
const capakeySchema = z
  .string()
  .describe('Cadastral parcel key (CaPaKey), e.g. "11001B0001/00S000" (a "-" instead of "/" is accepted)');

// ---------- normalizers (field names from the documented responses) ----------

export function normalizeAddress(a: any) {
  const pos = a?.adresPositie;
  return {
    objectId: str(a?.identificator?.objectId),
    address: spelling(a?.volledigAdres),
    street: spelling(a?.straatnaam?.straatnaam),
    streetId: str(a?.straatnaam?.objectId),
    homonymAddition: spelling(a?.homoniemToevoeging),
    houseNumber: str(a?.huisnummer),
    boxNumber: str(a?.busnummer),
    postcode: str(a?.postinfo?.objectId),
    municipality: spelling(a?.gemeente?.gemeentenaam),
    nisCode: str(a?.gemeente?.objectId),
    status: str(a?.adresStatus),
    officiallyAssigned: typeof a?.officieelToegekend === "boolean" ? a.officieelToegekend : null,
    position: pos
      ? { ...parseGmlPoint(pos?.geometrie?.gml), method: str(pos?.positieGeometrieMethode), specification: str(pos?.positieSpecificatie) }
      : null,
    houseNumberAddressId: str(a?.huisnummerObject?.objectId),
    version: str(a?.identificator?.versieId),
  };
}

export function normalizeLocation(l: any) {
  const loc = l?.Location ?? {};
  return {
    id: l?.ID ?? null,
    formattedAddress: str(l?.FormattedAddress),
    municipality: str(l?.Municipality),
    postcode: str(l?.Zipcode),
    street: str(l?.Thoroughfarename),
    houseNumber: str(l?.Housenumber),
    locationType: str(l?.LocationType),
    wgs84: { lat: loc.Lat_WGS84 ?? null, lon: loc.Lon_WGS84 ?? null },
    lambert72: { x: loc.X_Lambert72 ?? null, y: loc.Y_Lambert72 ?? null },
    lambert2008: { x: loc.X_Lambert2008 ?? null, y: loc.Y_Lambert2008 ?? null },
  };
}

/** CaPaKey geometry fields are JSON strings holding GeoJSON with a crs link. */
function parseGeoJsonString(s: unknown): any {
  if (typeof s !== "string" || !s.trim()) return null;
  try {
    const g = JSON.parse(s);
    const href: string = g?.crs?.properties?.href ?? "";
    const epsg = href.match(/EPSG\/0\/(\d+)/);
    return { type: g?.type ?? null, coordinates: g?.coordinates ?? null, crs: epsg ? `EPSG:${epsg[1]}` : null };
  } catch {
    return null;
  }
}

export function normalizeCadastralParcel(p: any, includeShape: boolean) {
  // The documented ParcelObject carries result {succes, errorMessage}. A 200 with succes=false is an error, not data.
  if (p?.result && p.result.succes === false) {
    throw new Error(`Geopunt (geo.api.vlaanderen.be) CaPaKey reported a failure: ${str(p.result.errorMessage) ?? "no message"}.`);
  }
  const g = p?.geometry ?? {};
  const out: Record<string, unknown> = {
    capakey: str(p?.capakey),
    registerParcelId: p?.capakey ? String(p.capakey).replace("/", "-") : null,
    perceelnummer: str(p?.perceelnummer),
    municipalityNisCode: str(p?.municipalityCode),
    municipalityName: str(p?.municipalityName),
    departmentCode: str(p?.departmentCode),
    departmentName: str(p?.departmentName),
    sectionCode: str(p?.sectionCode),
    grondnummer: str(p?.grondnummer),
    exponent: str(p?.exponent),
    macht: str(p?.macht),
    bisnummer: str(p?.bisnummer),
    addresses: Array.isArray(p?.adres) ? p.adres : [],
    center: parseGeoJsonString(g.center),
    boundingBox: parseGeoJsonString(g.boundingBox),
  };
  if (includeShape) out.shape = parseGeoJsonString(g.shape);
  return out;
}

// ---------- tools ----------

export function registerTools(server: McpServer, br: BasisregistersClient) {
  // 1. adresmatch
  server.registerTool(
    "basisregisters_match_address",
    {
      title: "Match an address against the register",
      description:
        "Checks a structured address against the official Flemish address register and returns up to 10 candidate " +
        "addresses with a match score (0-100), the official spelling, register IDs, status and position (Lambert 72). " +
        "Use it to validate or clean a customer or delivery address. Needs the street name plus a municipality name, NIS code or postcode.",
      inputSchema: {
        street: z.string().min(1).describe("Street name (straatnaam), e.g. Korenmarkt"),
        houseNumber: z.string().optional().describe("House number, e.g. 10 or 12A"),
        boxNumber: z.string().optional().describe("Box number (busnummer), if any"),
        postcode: z.string().optional().describe("Postcode, e.g. 9000"),
        municipality: z.string().optional().describe("Municipality name (gemeentenaam), e.g. Gent"),
        nisCode: nisCode.optional(),
        status: ADDRESS_STATUS.optional().describe("Only addresses with this status (inGebruik = in use)"),
      },
      annotations: READ_ONLY,
    },
    async (a) => {
      try {
        if (!a.postcode && !a.municipality && !a.nisCode) {
          throw new Error("Give at least one of postcode, municipality or nisCode together with the street.");
        }
        const body = await br.register("/v2/adresmatch", {
          straatnaam: a.street,
          huisnummer: a.houseNumber,
          busnummer: a.boxNumber,
          postcode: a.postcode,
          gemeentenaam: a.municipality,
          niscode: a.nisCode,
          status: a.status,
        });
        const matches = (body?.adresMatches ?? []).map((m: any) => ({ score: typeof m.score === "number" ? Math.round(m.score * 10) / 10 : null, ...normalizeAddress(m) }));
        const warnings = (body?.warnings ?? []).map((w: any) => ({ code: str(w.code), message: str(w.message) }));
        return ok({ returned: matches.length, matches, warnings });
      } catch (e) {
        return fail(e);
      }
    },
  );

  // 2. adressen/zoeken
  server.registerTool(
    "basisregisters_search_addresses",
    {
      title: "Search addresses or street names",
      description:
        "Free-text search in the Flemish address register for full addresses or street names, e.g. 'Korenmarkt 10' or 'Veldstr'. " +
        "Returns the text of each hit and its register object ID (address or street). Use it when the user types a partial address.",
      inputSchema: {
        query: z.string().min(2).describe("Search text"),
        municipality: z.string().optional().describe("Only within this municipality name (exact)"),
        nisCode: nisCode.optional(),
        resultType: z.enum(["adressen", "straatnamen"]).optional().describe("Only addresses or only street names"),
        status: ADDRESS_STATUS.optional(),
        limit: limitSchema(50, 10),
      },
      annotations: READ_ONLY,
    },
    async (a) => {
      try {
        const body = await br.register("/v2/adressen/zoeken", {
          q: a.query,
          gemeenteNaam: a.municipality,
          niscode: a.nisCode,
          resultaatType: a.resultType,
          status: a.status,
          limit: a.limit,
        });
        const results = (body?.resultaten ?? []).map((r: any) => ({
          kind: String(r.id ?? "").includes("/straatnaam/") ? "street" : String(r.id ?? "").includes("/adres/") ? "address" : null,
          objectId: str(r.objectId),
          text: str(r.result),
        }));
        return ok({ returned: results.length, results });
      } catch (e) {
        return fail(e);
      }
    },
  );

  // 3. Geolocation suggestion
  server.registerTool(
    "basisregisters_suggest_addresses",
    {
      title: "Autocomplete an address (Geopunt)",
      description:
        "Autocomplete suggestions from the Geopunt Geolocation service for a partial address line (Flanders and Brussels), " +
        "as plain text lines like 'Trambergstraat 1, 3520 Zonhoven'. Feed a chosen line into basisregisters_geocode_address.",
      inputSchema: {
        query: z.string().min(2).describe("Partial address, street or municipality"),
        limit: limitSchema(25, 5),
      },
      annotations: READ_ONLY,
    },
    async (a) => {
      try {
        const body = await br.geo("/geolocation/v4/Suggestion", { q: a.query, c: a.limit });
        const suggestions: string[] = body?.SuggestionResult ?? [];
        return ok({ returned: suggestions.length, suggestions });
      } catch (e) {
        return fail(e);
      }
    },
  );

  // 4. Geolocation geocoding
  server.registerTool(
    "basisregisters_geocode_address",
    {
      title: "Geocode an address (Geopunt)",
      description:
        "Turns one free-text address line (Flanders and Brussels) into coordinates (WGS84, Lambert 72, Lambert 2008) with the " +
        "split address parts and an accuracy type. Use it to put an address on a map or compute distances. " +
        "The id is the ID of the most distinctive address part; for house-number hits it matched the register address object ID " +
        "in live checks, which the docs do not state (unverified).",
      inputSchema: {
        query: z.string().min(2).describe("Address line, e.g. 'Veldstraat 12, 9000 Gent'"),
        type: z
          .enum(["Municipality", "Thoroughfarename", "Housenumber"])
          .optional()
          .describe("Only municipalities, street names or full addresses"),
        limit: limitSchema(5, 1),
      },
      annotations: READ_ONLY,
    },
    async (a) => {
      try {
        const body = await br.geo("/geolocation/v4/Location", { q: a.query, type: a.type, c: a.limit });
        const results = (body?.LocationResult ?? []).map(normalizeLocation);
        return ok({ returned: results.length, results });
      } catch (e) {
        return fail(e);
      }
    },
  );

  // 5. Geolocation reverse geocoding
  server.registerTool(
    "basisregisters_find_nearest_address",
    {
      title: "Nearest address to a point (Geopunt)",
      description:
        "Reverse geocoding: the closest address to a coordinate in Flanders or Brussels, within 1,000 m (otherwise nothing). " +
        "Give latitude and longitude (WGS84), or x and y in Lambert 72 or Lambert 2008 metres.",
      inputSchema: {
        latitude: z.number().min(-90).max(90).optional(),
        longitude: z.number().min(-180).max(180).optional(),
        x: z.number().optional().describe("Lambert 72 or Lambert 2008 x in metres"),
        y: z.number().optional().describe("Lambert 72 or Lambert 2008 y in metres"),
        limit: limitSchema(5, 1),
      },
      annotations: READ_ONLY,
    },
    async (a) => {
      try {
        let query: Record<string, string | number>;
        if (a.latitude !== undefined && a.longitude !== undefined) query = { latlon: `${a.latitude},${a.longitude}` };
        else if (a.x !== undefined && a.y !== undefined) query = { xy: `${a.x},${a.y}` };
        else throw new Error("Give latitude and longitude, or x and y.");
        const body = await br.geo("/geolocation/v4/Location", { ...query, c: a.limit });
        const results = (body?.LocationResult ?? []).map(normalizeLocation);
        return ok({ returned: results.length, results, note: results.length ? undefined : "No address within 1,000 m of this point." });
      } catch (e) {
        return fail(e);
      }
    },
  );

  // 6. adres detail
  server.registerTool(
    "basisregisters_get_address",
    {
      title: "Address by register ID",
      description:
        "One address from the register by its object ID: official full address, street and street ID, house and box number, " +
        "postcode, municipality and NIS code, status, whether it is officially assigned, and its position (Lambert 72).",
      inputSchema: { addressId: objectId("address") },
      annotations: READ_ONLY,
    },
    async (a) => {
      try {
        return ok(normalizeAddress(await br.register(`/v2/adressen/${a.addressId}`)));
      } catch (e) {
        return fail(e);
      }
    },
  );

  // 7. adressen list
  server.registerTool(
    "basisregisters_list_addresses",
    {
      title: "List addresses with exact filters",
      description:
        "Addresses from the register that match exact filters, e.g. every box number (busnummer) at one house number, or all " +
        "addresses in one street. Returns ID, full address, house and box number and status, with paging. At least one filter is required.",
      inputSchema: {
        municipality: z.string().optional().describe("Municipality name (exact)"),
        nisCode: nisCode.optional(),
        postcode: z.number().int().min(1000).max(9999).optional(),
        street: z.string().optional().describe("Street name (exact)"),
        streetId: z.number().int().positive().optional().describe("Street object ID"),
        houseNumber: z.string().optional(),
        boxNumber: z.string().optional(),
        status: ADDRESS_STATUS.optional(),
        limit: limitSchema(500, 50),
        offset: offsetSchema,
      },
      annotations: READ_ONLY,
    },
    async (a) => {
      try {
        if (!a.municipality && !a.nisCode && !a.postcode && !a.street && !a.streetId) {
          throw new Error("Give at least one of municipality, nisCode, postcode, street or streetId.");
        }
        const body = await br.register("/v2/adressen", {
          gemeentenaam: a.municipality,
          niscode: a.nisCode,
          postcode: a.postcode,
          straatnaam: a.street,
          straatnaamObjectId: a.streetId,
          huisnummer: a.houseNumber,
          busnummer: a.boxNumber,
          status: a.status,
          limit: a.limit,
          offset: a.offset,
        });
        const items = (body?.adressen ?? []).map((x: any) => ({
          objectId: str(x?.identificator?.objectId),
          address: spelling(x?.volledigAdres),
          houseNumber: str(x?.huisnummer),
          boxNumber: str(x?.busnummer),
          status: str(x?.adresStatus),
        }));
        return ok(page(items, body, a.offset));
      } catch (e) {
        return fail(e);
      }
    },
  );

  // 8. straatnamen list
  server.registerTool(
    "basisregisters_list_streets",
    {
      title: "List street names",
      description:
        "Official street names from the register, filtered by name and/or municipality, with their street object ID and status. " +
        "Use it to check the official spelling of a street or to get the streetId for basisregisters_list_addresses.",
      inputSchema: {
        street: z.string().optional().describe("Street name (exact)"),
        municipality: z.string().optional().describe("Municipality name (exact)"),
        nisCode: nisCode.optional(),
        status: ADDRESS_STATUS.optional(),
        limit: limitSchema(500, 50),
        offset: offsetSchema,
      },
      annotations: READ_ONLY,
    },
    async (a) => {
      try {
        if (!a.street && !a.municipality && !a.nisCode) throw new Error("Give at least one of street, municipality or nisCode.");
        const body = await br.register("/v2/straatnamen", {
          straatnaam: a.street,
          gemeentenaam: a.municipality,
          niscode: a.nisCode,
          status: a.status,
          limit: a.limit,
          offset: a.offset,
        });
        const items = (body?.straatnamen ?? []).map((s: any) => ({
          streetId: str(s?.identificator?.objectId),
          name: spelling(s?.straatnaam),
          homonymAddition: spelling(s?.homoniemToevoeging),
          status: str(s?.straatnaamStatus),
        }));
        return ok(page(items, body, a.offset));
      } catch (e) {
        return fail(e);
      }
    },
  );

  // 9. gemeente detail
  server.registerTool(
    "basisregisters_get_municipality",
    {
      title: "Municipality by NIS code",
      description:
        "One Flemish municipality by NIS code: its names in each language, official and facility languages, and status. " +
        "Facility languages are the languages with language facilities in that municipality.",
      inputSchema: { nisCode },
      annotations: READ_ONLY,
    },
    async (a) => {
      try {
        const m = await br.register(`/v2/gemeenten/${a.nisCode}`);
        return ok({
          nisCode: str(m?.identificator?.objectId),
          names: (m?.gemeentenamen ?? []).map((n: any) => ({ language: str(n.taal), name: str(n.spelling) })),
          officialLanguages: m?.officieleTalen ?? [],
          facilityLanguages: m?.faciliteitenTalen ?? [],
          status: str(m?.gemeenteStatus),
        });
      } catch (e) {
        return fail(e);
      }
    },
  );

  // 10. gemeenten list
  server.registerTool(
    "basisregisters_list_municipalities",
    {
      title: "List municipalities",
      description:
        "Municipalities in the register with NIS code, name and status, optionally filtered by exact name. " +
        "Use it to find the NIS code for a municipality name. Municipalities that no longer exist have status gehistoreerd.",
      inputSchema: {
        municipality: z.string().optional().describe("Municipality name (exact)"),
        status: z.enum(["inGebruik", "gehistoreerd", "voorgesteld"]).optional(),
        limit: limitSchema(500, 100),
        offset: offsetSchema,
      },
      annotations: READ_ONLY,
    },
    async (a) => {
      try {
        const body = await br.register("/v2/gemeenten", {
          gemeentenaam: a.municipality,
          status: a.status,
          limit: a.limit,
          offset: a.offset,
        });
        const items = (body?.gemeenten ?? []).map((m: any) => ({
          nisCode: str(m?.identificator?.objectId),
          name: spelling(m?.gemeentenaam),
          status: str(m?.gemeenteStatus),
        }));
        return ok(page(items, body, a.offset));
      } catch (e) {
        return fail(e);
      }
    },
  );

  // 11. postinfo detail
  server.registerTool(
    "basisregisters_get_postal_code",
    {
      title: "Postcode details",
      description:
        "One Belgian postcode from the register: the municipality it belongs to (name and NIS code), its postal names, " +
        "status and NUTS3 region code. Use it to check that a postcode and municipality belong together.",
      inputSchema: { postcode: z.string().regex(/^\d{4}$/, "Postcode is 4 digits").describe("Postcode, e.g. 9000") },
      annotations: READ_ONLY,
    },
    async (a) => {
      try {
        const p = await br.register(`/v2/postinfo/${a.postcode}`);
        return ok({
          postcode: str(p?.identificator?.objectId),
          municipality: spelling(p?.gemeente?.gemeentenaam),
          nisCode: str(p?.gemeente?.objectId),
          postalNames: (p?.postnamen ?? []).map((n: any) => spelling(n)).filter(Boolean),
          status: str(p?.postInfoStatus),
          nuts3: str(p?.nuts3),
        });
      } catch (e) {
        return fail(e);
      }
    },
  );

  // 12. postinfo list
  server.registerTool(
    "basisregisters_list_postal_codes",
    {
      title: "Postcodes of a municipality",
      description:
        "Postcodes from the register filtered by municipality name or postal name (exact), with their postal names and status. " +
        "Use it for 'which postcodes does this municipality have'.",
      inputSchema: {
        municipality: z.string().optional().describe("Municipality name (exact)"),
        postalName: z.string().optional().describe("Postal name (postnaam, exact)"),
        limit: limitSchema(500, 100),
        offset: offsetSchema,
      },
      annotations: READ_ONLY,
    },
    async (a) => {
      try {
        if (!a.municipality && !a.postalName) throw new Error("Give municipality or postalName.");
        const body = await br.register("/v2/postinfo", {
          gemeentenaam: a.municipality,
          postnaam: a.postalName,
          limit: a.limit,
          offset: a.offset,
        });
        const items = (body?.postInfoObjecten ?? []).map((p: any) => ({
          postcode: str(p?.identificator?.objectId),
          postalNames: (p?.postnamen ?? []).map((n: any) => spelling(n)).filter(Boolean),
          status: str(p?.postInfoStatus),
        }));
        return ok(page(items, body, a.offset));
      } catch (e) {
        return fail(e);
      }
    },
  );

  // 13. perceel detail (register)
  server.registerTool(
    "basisregisters_get_parcel",
    {
      title: "Parcel in the register by CaPaKey",
      description:
        "One cadastral parcel as the building and address register knows it: status and the IDs of the addresses linked to it. " +
        "Use basisregisters_get_cadastral_parcel for the municipality, section, centre point and outline.",
      inputSchema: { capakey: capakeySchema },
      annotations: READ_ONLY,
    },
    async (a) => {
      try {
        const parts = splitCapakey(a.capakey);
        if (!parts) throw new Error(`"${a.capakey}" is not a CaPaKey like 11001B0001/00S000.`);
        const p = await br.register(`/v2/percelen/${parts[0]}-${parts[1]}`);
        return ok({
          registerParcelId: str(p?.identificator?.objectId),
          capakey: str(p?.caPaKey),
          status: str(p?.perceelStatus),
          addressIds: (p?.adressen ?? []).map((x: any) => str(x.objectId)),
        });
      } catch (e) {
        return fail(e);
      }
    },
  );

  // 14. percelen list
  server.registerTool(
    "basisregisters_list_parcels",
    {
      title: "Parcels linked to an address",
      description: "Cadastral parcels (CaPaKey and status) that the register links to one address ID. Use it to go from an address to its parcel.",
      inputSchema: {
        addressId: objectId("address"),
        status: z.enum(["gerealiseerd", "gehistoreerd"]).optional(),
        limit: limitSchema(500, 50),
        offset: offsetSchema,
      },
      annotations: READ_ONLY,
    },
    async (a) => {
      try {
        const body = await br.register("/v2/percelen", { adresObjectId: a.addressId, status: a.status, limit: a.limit, offset: a.offset });
        const items = (body?.percelen ?? []).map((p: any) => ({
          registerParcelId: str(p?.identificator?.objectId),
          capakey: str(p?.caPaKey),
          status: str(p?.perceelStatus),
        }));
        return ok(page(items, body, a.offset));
      } catch (e) {
        return fail(e);
      }
    },
  );

  const srsSchema = z.enum(["31370", "4326", "3812", "3857"]).default("31370").describe("Coordinate system of the result: 31370 Lambert 72 (default), 4326 WGS84, 3812 Lambert 2008, 3857 Web Mercator");
  const stateSchema = z.enum(["fiscal", "actual"]).default("fiscal").describe("fiscal = fiscal state on 1 January of the latest year (default), actual = current state");

  // 15. CaPaKey parcel
  server.registerTool(
    "basisregisters_get_cadastral_parcel",
    {
      title: "Cadastral parcel details (CaPaKey)",
      description:
        "One cadastral parcel from the Geopunt CaPaKey service (Flanders only): municipality and NIS code, cadastral department " +
        "and section, parcel number parts, the addresses on it, and its centre point and bounding box. Set includeShape for the outline.",
      inputSchema: { capakey: capakeySchema, srs: srsSchema, state: stateSchema, includeShape: z.boolean().default(false) },
      annotations: READ_ONLY,
    },
    async (a) => {
      try {
        const parts = splitCapakey(a.capakey);
        if (!parts) throw new Error(`"${a.capakey}" is not a CaPaKey like 11001B0001/00S000.`);
        const p = await br.geo(`/capakey/v2/parcel/${encodeURIComponent(parts[0])}/${encodeURIComponent(parts[1])}`, {
          geometry: a.includeShape ? "full" : "bbox",
          srs: a.srs,
          status: a.state,
        });
        return ok(normalizeCadastralParcel(p, a.includeShape));
      } catch (e) {
        return fail(e);
      }
    },
  );

  // 16. CaPaKey parcel at point
  server.registerTool(
    "basisregisters_find_parcel_at_point",
    {
      title: "Cadastral parcel at a point (CaPaKey)",
      description:
        "The cadastral parcel that contains a coordinate in Flanders, from the Geopunt CaPaKey service. Give latitude and longitude " +
        "(WGS84) or x and y with their coordinate system. Returns the same fields as basisregisters_get_cadastral_parcel; " +
        "the centre and bounding box come back in the coordinate system of the input (WGS84 for latitude and longitude).",
      inputSchema: {
        latitude: z.number().min(-90).max(90).optional(),
        longitude: z.number().min(-180).max(180).optional(),
        x: z.number().optional().describe("x in metres"),
        y: z.number().optional().describe("y in metres"),
        xySrs: z.enum(["31370", "3812", "3857"]).default("31370").describe("Coordinate system of x and y: 31370 Lambert 72 (default), 3812 Lambert 2008, 3857 Web Mercator"),
        state: stateSchema,
      },
      annotations: READ_ONLY,
    },
    async (a) => {
      try {
        let query: Record<string, string | number>;
        // The CaPaKey docs name x "coordinate (Latitude)" and y "coordinate (Longitude)" for srs 4326.
        if (a.latitude !== undefined && a.longitude !== undefined) query = { x: a.latitude, y: a.longitude, srs: "4326" };
        else if (a.x !== undefined && a.y !== undefined) query = { x: a.x, y: a.y, srs: a.xySrs };
        else throw new Error("Give latitude and longitude, or x and y.");
        const p = await br.geo("/capakey/v2/parcel", { ...query, geometry: "bbox", status: a.state });
        return ok(normalizeCadastralParcel(p, false));
      } catch (e) {
        return fail(e);
      }
    },
  );

  // 17. gebouw detail
  server.registerTool(
    "basisregisters_get_building",
    {
      title: "Building by register ID",
      description:
        "One building from the register: status (gepland, inAanbouw, gerealiseerd, ...), how its outline was measured, " +
        "its building units with status, and the parcels it stands on. Set includeGeometry for the outline as GML (Lambert 72).",
      inputSchema: { buildingId: objectId("building"), includeGeometry: z.boolean().default(false) },
      annotations: READ_ONLY,
    },
    async (a) => {
      try {
        const b = await br.register(`/v2/gebouwen/${a.buildingId}`);
        const gml = b?.gebouwPolygoon?.geometrie?.gml;
        return ok({
          buildingId: str(b?.identificator?.objectId),
          status: str(b?.gebouwStatus),
          geometryMethod: str(b?.gebouwPolygoon?.geometrieMethode),
          outlinePoints: gmlPointCount(gml),
          buildingUnits: (b?.gebouweenheden ?? []).map((u: any) => ({ buildingUnitId: str(u.objectId), status: str(u.status) })),
          parcelIds: (b?.percelen ?? []).map((p: any) => str(p.objectId)),
          geometryGml: a.includeGeometry ? str(gml) : undefined,
          version: str(b?.identificator?.versieId),
        });
      } catch (e) {
        return fail(e);
      }
    },
  );

  // 18. gebouwen list
  server.registerTool(
    "basisregisters_list_buildings",
    {
      title: "Buildings on a parcel",
      description: "Buildings (ID and status) that stand on one cadastral parcel. Use it to go from a parcel to its buildings.",
      inputSchema: {
        capakey: capakeySchema,
        status: z.enum(["gepland", "inAanbouw", "gerealiseerd", "gehistoreerd", "nietGerealiseerd"]).optional(),
        limit: limitSchema(500, 50),
        offset: offsetSchema,
      },
      annotations: READ_ONLY,
    },
    async (a) => {
      try {
        const parts = splitCapakey(a.capakey);
        if (!parts) throw new Error(`"${a.capakey}" is not a CaPaKey like 11001B0001/00S000.`);
        const body = await br.register("/v2/gebouwen", { caPaKey: `${parts[0]}-${parts[1]}`, status: a.status, limit: a.limit, offset: a.offset });
        const items = (body?.gebouwen ?? []).map((b: any) => ({ buildingId: str(b?.identificator?.objectId), status: str(b?.gebouwStatus) }));
        return ok(page(items, body, a.offset));
      } catch (e) {
        return fail(e);
      }
    },
  );

  // 19. gebouweenheid detail
  server.registerTool(
    "basisregisters_get_building_unit",
    {
      title: "Building unit by register ID",
      description:
        "One building unit (gebouweenheid, e.g. a flat, shop or office in a building): status, function, position (Lambert 72), " +
        "the building it belongs to and the address IDs linked to it.",
      inputSchema: { buildingUnitId: objectId("building unit") },
      annotations: READ_ONLY,
    },
    async (a) => {
      try {
        const u = await br.register(`/v2/gebouweenheden/${a.buildingUnitId}`);
        return ok({
          buildingUnitId: str(u?.identificator?.objectId),
          status: str(u?.gebouweenheidStatus),
          function: str(u?.functie),
          position: u?.gebouweenheidPositie
            ? { ...parseGmlPoint(u.gebouweenheidPositie?.geometrie?.gml), method: str(u.gebouweenheidPositie?.positieGeometrieMethode) }
            : null,
          buildingId: str(u?.gebouw?.objectId),
          addressIds: (u?.adressen ?? []).map((x: any) => str(x.objectId)),
          deviationFound: typeof u?.afwijkingVastgesteld === "boolean" ? u.afwijkingVastgesteld : null,
        });
      } catch (e) {
        return fail(e);
      }
    },
  );

  // 20. gebouweenheden list
  server.registerTool(
    "basisregisters_list_building_units",
    {
      title: "Building units of an address or building",
      description:
        "Building units (ID and status) linked to one address ID or one building ID. Use it to go from an address to its building " +
        "(then basisregisters_get_building_unit gives the building ID).",
      inputSchema: {
        addressId: z.number().int().positive().optional().describe("Address object ID"),
        buildingId: z.number().int().positive().optional().describe("Building object ID"),
        status: z.enum(["gepland", "gerealiseerd", "gehistoreerd", "nietGerealiseerd"]).optional(),
        limit: limitSchema(500, 50),
        offset: offsetSchema,
      },
      annotations: READ_ONLY,
    },
    async (a) => {
      try {
        if (!a.addressId && !a.buildingId) throw new Error("Give addressId or buildingId.");
        const body = await br.register("/v2/gebouweenheden", {
          adresObjectId: a.addressId,
          gebouwObjectId: a.buildingId,
          status: a.status,
          limit: a.limit,
          offset: a.offset,
        });
        const items = (body?.gebouweenheden ?? []).map((u: any) => ({
          buildingUnitId: str(u?.identificator?.objectId),
          status: str(u?.gebouweenheidStatus),
        }));
        return ok(page(items, body, a.offset));
      } catch (e) {
        return fail(e);
      }
    },
  );
}

export const TOOL_NAMES = [
  "basisregisters_match_address",
  "basisregisters_search_addresses",
  "basisregisters_suggest_addresses",
  "basisregisters_geocode_address",
  "basisregisters_find_nearest_address",
  "basisregisters_get_address",
  "basisregisters_list_addresses",
  "basisregisters_list_streets",
  "basisregisters_get_municipality",
  "basisregisters_list_municipalities",
  "basisregisters_get_postal_code",
  "basisregisters_list_postal_codes",
  "basisregisters_get_parcel",
  "basisregisters_list_parcels",
  "basisregisters_get_cadastral_parcel",
  "basisregisters_find_parcel_at_point",
  "basisregisters_get_building",
  "basisregisters_list_buildings",
  "basisregisters_get_building_unit",
  "basisregisters_list_building_units",
] as const;
