import { describe, expect, it } from "vitest";
import { nextOffset, parseGmlPoint, splitCapakey } from "../src/tools.js";
import { callJson, connect, makeClient, mockFetch, Reply } from "./helpers.js";

/** Routes register and Geopunt paths to the recorded fixtures. */
function router(url: URL): Reply {
  const p = url.pathname;
  if (p === "/v2/adresmatch") return { fixture: "adresmatch" };
  if (p === "/v2/adressen/zoeken")
    return { fixture: url.searchParams.get("resultaatType") === "straatnamen" ? "adressen-zoeken-straatnamen" : "adressen-zoeken" };
  if (p === "/v2/adressen/602422") return { fixture: "adres-602422" };
  if (p.startsWith("/v2/adressen/")) return { status: 404, fixture: "adres-notfound" };
  if (p === "/v2/adressen") return { fixture: "adressen-list" };
  if (p === "/v2/straatnamen") return { fixture: "straatnamen-list" };
  if (p === "/v2/gemeenten/44021") return { fixture: "gemeente-44021" };
  if (p === "/v2/gemeenten") return { fixture: "gemeenten-list" };
  if (p === "/v2/postinfo/9000") return { fixture: "postinfo-9000" };
  if (p === "/v2/postinfo") return { fixture: "postinfo-list" };
  if (p === "/v2/percelen/44803C0298-00B000") return { fixture: "perceel" };
  if (p === "/v2/percelen") return { fixture: "percelen-list" };
  if (p === "/v2/gebouwen/8316366") return { fixture: "gebouw-8316366" };
  if (p === "/v2/gebouwen") return { fixture: "gebouwen-list" };
  if (p === "/v2/gebouweenheden/8318411") return { fixture: "gebouweenheid-8318411" };
  if (p === "/v2/gebouweenheden") return { fixture: "gebouweenheden-list" };
  if (p === "/geolocation/v4/Suggestion") return { fixture: "geo-suggestion-docsample" };
  if (p === "/geolocation/v4/Location") return { fixture: url.searchParams.has("q") ? "geo-location-docsample" : "geo-reverse" };
  if (p === "/capakey/v2/parcel/44803C0298/00B000") return { fixture: "capakey-parcel" };
  if (p === "/capakey/v2/parcel") return { fixture: "capakey-parcel-xy" };
  if (p.startsWith("/capakey/v2/parcel/")) return { status: 404, fixture: "capakey-notfound.txt", contentType: "text/plain" };
  throw new Error(`unexpected request ${url}`);
}

async function setup() {
  const { impl, requests } = mockFetch(router);
  const mcp = await connect(makeClient(impl));
  return { mcp, requests };
}

describe("helpers", () => {
  it("parses a GML point", () => {
    const gml =
      '<gml:Point srsName="https://www.opengis.net/def/crs/EPSG/0/31370" xmlns:gml="http://www.opengis.net/gml/3.2"><gml:pos>104675.59 194021.93</gml:pos></gml:Point>';
    expect(parseGmlPoint(gml)).toEqual({ x: 104675.59, y: 194021.93, crs: "EPSG:31370" });
    expect(parseGmlPoint(undefined)).toBeNull();
  });

  it("splits a CaPaKey in both notations", () => {
    expect(splitCapakey("11001B0001/00S000")).toEqual(["11001B0001", "00S000"]);
    expect(splitCapakey("11001b0001-00s000")).toEqual(["11001B0001", "00S000"]);
    expect(splitCapakey("0298/00B000")).toBeNull();
  });

  it("reads the next offset from the volgende link", () => {
    expect(nextOffset("https://api.basisregisters.vlaanderen.be/v2/adressen?offset=3&limit=3")).toBe(3);
    expect(nextOffset(undefined)).toBeNull();
  });
});

describe("address tools", () => {
  it("match_address sends the documented parameters and normalizes matches", async () => {
    const { mcp, requests } = await setup();
    const { isError, data } = await callJson(mcp, "basisregisters_match_address", { street: "Korenmarkt", houseNumber: "10", postcode: "9000" });
    expect(isError).toBe(false);
    const q = requests[0].url.searchParams;
    expect(requests[0].url.pathname).toBe("/v2/adresmatch");
    expect(q.get("straatnaam")).toBe("Korenmarkt");
    expect(q.get("huisnummer")).toBe("10");
    expect(q.get("postcode")).toBe("9000");
    expect(data.returned).toBe(1);
    expect(data.matches[0]).toMatchObject({
      score: 94.9,
      objectId: "602422",
      address: "Korenmarkt 10, 9000 Gent",
      street: "Korenmarkt",
      streetId: "70762",
      houseNumber: "10",
      postcode: "9000",
      municipality: "Gent",
      nisCode: "44021",
      status: "inGebruik",
      officiallyAssigned: true,
      position: { x: 104675.59, y: 194021.93, crs: "EPSG:31370", method: "aangeduidDoorBeheerder", specification: "perceel" },
    });
  });

  it("match_address refuses a street without a place, before calling the API", async () => {
    const { mcp, requests } = await setup();
    const { isError, data } = await callJson(mcp, "basisregisters_match_address", { street: "Korenmarkt" });
    expect(isError).toBe(true);
    expect(data.error).toMatch(/postcode, municipality or nisCode/);
    expect(requests).toHaveLength(0);
  });

  it("search_addresses labels address and street hits", async () => {
    const { mcp, requests } = await setup();
    const streets = await callJson(mcp, "basisregisters_search_addresses", { query: "Korenmarkt", resultType: "straatnamen" });
    expect(requests[0].url.searchParams.get("limit")).toBe("10");
    expect(streets.data.results[2]).toEqual({ kind: "street", objectId: "70762", text: "Korenmarkt, Gent" });
    const addr = await callJson(mcp, "basisregisters_search_addresses", { query: "Korenmarkt 10" });
    expect(addr.data.results[0]).toEqual({ kind: "address", objectId: "602422", text: "Korenmarkt 10, 9000 Gent" });
  });

  it("get_address returns the normalized address", async () => {
    const { mcp } = await setup();
    const { data } = await callJson(mcp, "basisregisters_get_address", { addressId: 602422 });
    expect(data).toMatchObject({ objectId: "602422", address: "Korenmarkt 10, 9000 Gent", boxNumber: null, status: "inGebruik" });
  });

  it("get_address surfaces the register's 404 message", async () => {
    const { mcp } = await setup();
    const { isError, data } = await callJson(mcp, "basisregisters_get_address", { addressId: 999999999 });
    expect(isError).toBe(true);
    expect(data.error).toMatch(/HTTP 404: .*Onbestaand adres/);
  });

  it("list_addresses pages with nextOffset and requires a filter", async () => {
    const { mcp, requests } = await setup();
    const none = await callJson(mcp, "basisregisters_list_addresses", {});
    expect(none.isError).toBe(true);
    const { data } = await callJson(mcp, "basisregisters_list_addresses", { municipality: "Gent", street: "Korenmarkt", limit: 3 });
    const q = requests[0].url.searchParams;
    expect(q.get("gemeentenaam")).toBe("Gent");
    expect(q.get("straatnaam")).toBe("Korenmarkt");
    expect(q.get("limit")).toBe("3");
    expect(q.get("offset")).toBe("0");
    expect(data).toMatchObject({ returned: 3, hasMore: true, nextOffset: 3 });
    expect(data.items[0]).toEqual({ objectId: "208935", address: "Korenmarkt 35, 9000 Gent", houseNumber: "35", boxNumber: null, status: "inGebruik" });
  });

  it("list_streets returns street IDs", async () => {
    const { mcp } = await setup();
    const { data } = await callJson(mcp, "basisregisters_list_streets", { street: "Korenmarkt", municipality: "Gent" });
    expect(data.items[0]).toEqual({ streetId: "70762", name: "Korenmarkt", homonymAddition: null, status: "inGebruik" });
    expect(data.hasMore).toBe(false);
  });
});

describe("municipality and postcode tools", () => {
  it("get_municipality lists names per language", async () => {
    const { mcp } = await setup();
    const { data } = await callJson(mcp, "basisregisters_get_municipality", { nisCode: "44021" });
    expect(data).toEqual({
      nisCode: "44021",
      names: [
        { language: "nl", name: "Gent" },
        { language: "fr", name: "Gand" },
        { language: "de", name: "Gent" },
      ],
      officialLanguages: ["nl"],
      facilityLanguages: [],
      status: "inGebruik",
    });
  });

  it("list_municipalities resolves a name to a NIS code", async () => {
    const { mcp, requests } = await setup();
    const { data } = await callJson(mcp, "basisregisters_list_municipalities", { municipality: "Gent" });
    expect(requests[0].url.searchParams.get("gemeentenaam")).toBe("Gent");
    expect(data.items[0]).toEqual({ nisCode: "44021", name: "Gent", status: "inGebruik" });
  });

  it("get_postal_code links a postcode to its municipality", async () => {
    const { mcp } = await setup();
    const { data } = await callJson(mcp, "basisregisters_get_postal_code", { postcode: "9000" });
    expect(data).toEqual({ postcode: "9000", municipality: "Gent", nisCode: "44021", postalNames: ["GENT"], status: "gerealiseerd", nuts3: "BE234" });
  });

  it("list_postal_codes reads postInfoObjecten", async () => {
    const { mcp } = await setup();
    const { data } = await callJson(mcp, "basisregisters_list_postal_codes", { municipality: "Gent" });
    expect(data.returned).toBeGreaterThan(0);
    expect(data.items[0]).toEqual({ postcode: "9000", postalNames: ["GENT"], status: "gerealiseerd" });
  });
});

describe("Geopunt tools", () => {
  it("suggest_addresses returns the documented sample lines", async () => {
    const { mcp, requests } = await setup();
    const { data } = await callJson(mcp, "basisregisters_suggest_addresses", { query: "Trambergstr" });
    expect(requests[0].url.searchParams.get("c")).toBe("5");
    expect(data.suggestions[0]).toBe("Trambergstraat 1, 3520 Zonhoven");
  });

  it("geocode_address returns coordinates in three systems (documented sample)", async () => {
    const { mcp, requests } = await setup();
    const { data } = await callJson(mcp, "basisregisters_geocode_address", { query: "Trambergstraat 1, 3520 Zonhoven", type: "Housenumber" });
    expect(requests[0].url.searchParams.get("type")).toBe("Housenumber");
    expect(requests[0].url.searchParams.get("c")).toBe("1");
    expect(data.results[0]).toEqual({
      id: 1234,
      formattedAddress: "Trambergstraat 1, 3520 Zonhoven",
      municipality: "Zonhoven",
      postcode: "3520",
      street: "Trambergstraat",
      houseNumber: "1",
      locationType: "basisregisters_huisnummer_afgeleidVanObject",
      wgs84: { lat: 50.991974017459327, lon: 5.3517046535166282 },
      lambert72: { x: 219009.14, y: 187317.72 },
      lambert2008: { x: 719006.2, y: 687326.21 },
    });
  });

  it("find_nearest_address sends latlon or xy", async () => {
    const { mcp, requests } = await setup();
    const a = await callJson(mcp, "basisregisters_find_nearest_address", { latitude: 51.0546, longitude: 3.7223 });
    expect(requests[0].url.searchParams.get("latlon")).toBe("51.0546,3.7223");
    expect(a.data.results[0].formattedAddress).toBe("Korenmarkt 10, 9000 Gent");
    await callJson(mcp, "basisregisters_find_nearest_address", { x: 104675.59, y: 194021.93 });
    expect(requests[1].url.searchParams.get("xy")).toBe("104675.59,194021.93");
    const none = await callJson(mcp, "basisregisters_find_nearest_address", { latitude: 51 });
    expect(none.isError).toBe(true);
  });
});

describe("parcel and building tools", () => {
  it("get_parcel accepts both CaPaKey notations", async () => {
    const { mcp, requests } = await setup();
    const { data } = await callJson(mcp, "basisregisters_get_parcel", { capakey: "44803C0298/00B000" });
    expect(requests[0].url.pathname).toBe("/v2/percelen/44803C0298-00B000");
    expect(data).toEqual({ registerParcelId: "44803C0298-00B000", capakey: "44803C0298/00B000", status: "gerealiseerd", addressIds: ["602422"] });
    const bad = await callJson(mcp, "basisregisters_get_parcel", { capakey: "0298/00B000" });
    expect(bad.isError).toBe(true);
  });

  it("list_parcels filters on the address", async () => {
    const { mcp, requests } = await setup();
    const { data } = await callJson(mcp, "basisregisters_list_parcels", { addressId: 602422 });
    expect(requests[0].url.searchParams.get("adresObjectId")).toBe("602422");
    expect(data.items[0].capakey).toBe("44803C0298/00B000");
  });

  it("get_cadastral_parcel calls CaPaKey v2 and parses centre and bounding box", async () => {
    const { mcp, requests } = await setup();
    const { data } = await callJson(mcp, "basisregisters_get_cadastral_parcel", { capakey: "44803C0298-00B000", srs: "4326" });
    expect(requests[0].url.pathname).toBe("/capakey/v2/parcel/44803C0298/00B000");
    expect(requests[0].url.searchParams.get("srs")).toBe("4326");
    expect(requests[0].url.searchParams.get("geometry")).toBe("bbox");
    expect(requests[0].url.searchParams.get("status")).toBe("fiscal");
    expect(data).toMatchObject({
      capakey: "44803C0298/00B000",
      registerParcelId: "44803C0298-00B000",
      municipalityNisCode: "44021",
      municipalityName: "Gent",
      departmentCode: "44803",
      sectionCode: "C",
      perceelnummer: "0298/00B000",
      addresses: ["Korenmarkt 10, 9000 Gent"],
    });
    expect(data.center.type).toBe("Point");
    expect(data.center.crs).toBe("EPSG:4326");
    expect(data.boundingBox.type).toBe("Polygon");
    expect(data.shape).toBeUndefined();
  });

  it("get_cadastral_parcel surfaces CaPaKey's 404 text", async () => {
    const { mcp } = await setup();
    const { isError, data } = await callJson(mcp, "basisregisters_get_cadastral_parcel", { capakey: "99999X9999/00A000" });
    expect(isError).toBe(true);
    expect(data.error).toMatch(/HTTP 404: notfound/);
  });

  it("get_cadastral_parcel treats a documented result.succes=false as an error", async () => {
    const { impl } = mockFetch(() => ({ fixture: "capakey-succes-false" }));
    const mcp = await connect(makeClient(impl));
    const r = await callJson(mcp, "basisregisters_get_cadastral_parcel", { capakey: "11001B0001/00S000" });
    expect(r.isError).toBe(true);
    expect(r.data.error).toMatch(/CaPaKey reported a failure: synthetic failure message/);
  });

  it("find_parcel_at_point maps WGS84 to x=latitude, y=longitude as documented", async () => {
    const { mcp, requests } = await setup();
    const { data } = await callJson(mcp, "basisregisters_find_parcel_at_point", { latitude: 51.05458, longitude: 3.72231 });
    const q = requests[0].url.searchParams;
    expect([q.get("x"), q.get("y"), q.get("srs")]).toEqual(["51.05458", "3.72231", "4326"]);
    expect(data.capakey).toBe("44803C0298/00B000");
    await callJson(mcp, "basisregisters_find_parcel_at_point", { x: 104675.59, y: 194021.93 });
    expect(requests[1].url.searchParams.get("srs")).toBe("31370");
  });

  it("get_building summarizes units and parcels without geometry by default", async () => {
    const { mcp } = await setup();
    const { data } = await callJson(mcp, "basisregisters_get_building", { buildingId: 8316366 });
    expect(data).toMatchObject({
      buildingId: "8316366",
      status: "gerealiseerd",
      geometryMethod: "ingemetenGRB",
      outlinePoints: 13,
      buildingUnits: [{ buildingUnitId: "8318411", status: "gerealiseerd" }],
      parcelIds: ["44803C0298-00B000"],
    });
    expect(data.geometryGml).toBeUndefined();
    const full = await callJson(mcp, "basisregisters_get_building", { buildingId: 8316366, includeGeometry: true });
    expect(full.data.geometryGml).toMatch(/^<gml:Polygon/);
  });

  it("list_buildings filters on the parcel in dash notation", async () => {
    const { mcp, requests } = await setup();
    const { data } = await callJson(mcp, "basisregisters_list_buildings", { capakey: "44803C0298/00B000" });
    expect(requests[0].url.searchParams.get("caPaKey")).toBe("44803C0298-00B000");
    expect(data.items[0]).toEqual({ buildingId: "8316366", status: "gerealiseerd" });
  });

  it("get_building_unit and list_building_units connect addresses to buildings", async () => {
    const { mcp, requests } = await setup();
    const list = await callJson(mcp, "basisregisters_list_building_units", { addressId: 602422 });
    expect(requests[0].url.searchParams.get("adresObjectId")).toBe("602422");
    expect(list.data.items[0]).toEqual({ buildingUnitId: "8318411", status: "gerealiseerd" });
    const { data } = await callJson(mcp, "basisregisters_get_building_unit", { buildingUnitId: 8318411 });
    expect(data).toEqual({
      buildingUnitId: "8318411",
      status: "gerealiseerd",
      function: "nietGekend",
      position: { x: 104675.59, y: 194021.93, crs: "EPSG:31370", method: "aangeduidDoorBeheerder" },
      buildingId: "8316366",
      addressIds: ["602422"],
      deviationFound: false,
    });
    const none = await callJson(mcp, "basisregisters_list_building_units", {});
    expect(none.isError).toBe(true);
  });
});

describe("secrets", () => {
  it("never echoes the register API key in tool output, also on errors", async () => {
    const key = "synthetic-key-0123456789";
    const { impl } = mockFetch((url) => (url.pathname === "/v2/adressen/602422" ? { fixture: "adres-602422" } : { status: 404, fixture: "adres-notfound" }));
    const mcp = await connect(makeClient(impl, { apiKey: key }));
    for (const id of [602422, 1]) {
      const res: any = await mcp.callTool({ name: "basisregisters_get_address", arguments: { addressId: id } });
      expect(JSON.stringify(res)).not.toContain(key);
    }
  });
});
