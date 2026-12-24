import { afterEach, describe, expect, it, vi } from "vitest";
import { TOOL_NAMES, brusselsNow, geo, minutesBetween, minutesUntil, asArray } from "../src/tools.js";
import { OPENAPI, Recorded, TEST_KEY, callJson, connect, makeDeLijn, mockFetch } from "./helpers.js";

/** Every request must hit a path and only query parameters that exist in De Lijn's OpenAPI definition. */
function assertOpenApiConform(requests: Recorded[]) {
  expect(requests.length).toBeGreaterThan(0);
  for (const r of requests) {
    expect(r.template, `no OpenAPI path for ${r.url.pathname}`).toBeDefined();
    const allowed = OPENAPI[r.api].paths[r.template!];
    for (const k of r.url.searchParams.keys()) expect(allowed, `${r.template} has no query parameter ${k}`).toContain(k);
    expect(r.headers["Ocp-Apim-Subscription-Key"]).toBe(TEST_KEY);
    expect(r.url.searchParams.has("subscription-key")).toBe(false);
  }
}

async function setup(overrides = {}) {
  const fx = mockFetch(overrides);
  const delijn = makeDeLijn(fx.impl);
  const client = await connect(delijn);
  return { fx, delijn, client };
}

// Synthetic real-time passages (times are Belgian wall-clock, no offset).
const passage = (over: Record<string, unknown> = {}) => ({
  doorkomstId: "2026-12-24_1000_1_1_100001",
  entiteitnummer: "3",
  lijnnummer: 335,
  richting: "HEEN",
  ritnummer: "12",
  bestemming: "LEUVEN GASTHUISB.",
  plaatsBestemming: "Leuven Gasthuisberg",
  haltenummer: "306938",
  dienstregelingTijdstip: "2026-12-24T10:00:00",
  doorkomstTijdstip: "2026-12-24T10:04:00",
  vrtnum: "100001",
  predictionStatussen: ["REALTIME"],
  ...over,
});

afterEach(() => vi.useRealTimers());

describe("tool registry", () => {
  it("exposes the 20 read-only tools, all annotated read-only and open-world", async () => {
    const { client } = await setup();
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual([...TOOL_NAMES].sort());
    expect(tools).toHaveLength(20);
    for (const t of tools) {
      expect(t.annotations?.readOnlyHint, t.name).toBe(true);
      expect(t.annotations?.destructiveHint, t.name).toBe(false);
      expect(t.annotations?.openWorldHint, t.name).toBe(true);
      expect(t.description!.startsWith("Writes:"), t.name).toBe(false);
    }
  });

  it("has no write tools even with DELIJN_ALLOW_WRITE=1 (the API is GET-only)", async () => {
    process.env.DELIJN_ALLOW_WRITE = "1";
    try {
      const { client } = await setup();
      const { tools } = await client.listTools();
      expect(tools).toHaveLength(TOOL_NAMES.length);
    } finally {
      delete process.env.DELIJN_ALLOW_WRITE;
    }
  });
});

describe("helpers", () => {
  it("accepts both geo shapes De Lijn documents", () => {
    expect(geo({ latitude: 51.05, longitude: 3.79 })).toEqual({ latitude: 51.05, longitude: 3.79 });
    expect(geo("50.98145261213046,4.823559183763914")).toEqual({ latitude: 50.98145261213046, longitude: 4.823559183763914 });
    expect(geo(null)).toBeNull();
  });
  it("treats single values as one-item lists", () => {
    expect(asArray("REALTIME")).toEqual(["REALTIME"]);
    expect(asArray(undefined)).toEqual([]);
  });
  it("computes delays on Belgian wall-clock times", () => {
    expect(minutesBetween("2026-12-24T10:00:00", "2026-12-24T10:04:00")).toBe(4);
    const now = new Date("2026-12-24T09:00:00Z"); // 10:00 in Brussels (CET)
    expect(brusselsNow(now)).toBe("2026-12-24T10:00:00");
    expect(minutesUntil("2026-12-24T10:07:00", now)).toBe(7);
  });
  it("gives no delay or countdown for a date without a time of day (as in De Lijn's examples)", () => {
    expect(minutesBetween("2016-09-13", "2016-09-13")).toBeNull();
    expect(minutesUntil("2016-09-13", new Date("2016-09-13T09:00:00Z"))).toBeNull();
  });
});

describe("search", () => {
  it("delijn_search_stops sends the search text in the path and normalizes the documented sample", async () => {
    const { client, fx } = await setup();
    const { isError, data } = await callJson(client, "delijn_search_stops", { query: "Butsel Kerk", near: { latitude: 50.9, longitude: 4.8 }, limit: 5 });
    expect(isError).toBe(false);
    expect(data.totalHits).toBe(320);
    expect(data.stops[0]).toMatchObject({ entity: 3, stopNumber: 306938, name: "Butsel Kerk", municipality: "Leuven", accessibility: ["VISUELE_BEPERKING"] });
    expect(data.stops[0].location.latitude).toBeCloseTo(50.981, 2);
    expect(fx.requests[0].api).toBe("search");
    expect(fx.requests[0].url.pathname).toBe("/DLZoekOpenData/v1/zoek/haltes/Butsel%20Kerk");
    expect(fx.requests[0].url.searchParams.get("maxAantalHits")).toBe("5");
    expect(fx.requests[0].url.searchParams.get("huidigePositie")).toBe("50.9,4.8");
    assertOpenApiConform(fx.requests);
  });

  it("delijn_search_lines returns line directions", async () => {
    const { client, fx } = await setup();
    const { data } = await callJson(client, "delijn_search_lines", { query: "335" });
    expect(data.lineDirections[0]).toMatchObject({ entity: 3, lineNumber: 335, publicLineNumber: "335", direction: "HEEN", destination: "LEUVEN GASTHUISB." });
    assertOpenApiConform(fx.requests);
  });

  it("delijn_find_stops_nearby reads the stop key from the link", async () => {
    const { client, fx } = await setup({
      "/haltes/indebuurt/{latlng}": {
        punten: [{ id: "306938", naam: "Butsel Kerk", afstand: 120, geoCoordinaat: { latitude: 50.98, longitude: 4.82 }, links: [{ rel: "detail", url: "https://api.delijn.be/DLKernOpenData/api/v1/haltes/3/306938" }] }],
      },
    });
    const { data } = await callJson(client, "delijn_find_stops_nearby", { latitude: 50.98, longitude: 4.82, radiusMeters: 300 });
    expect(data.stops[0]).toMatchObject({ entity: 3, stopNumber: 306938, name: "Butsel Kerk", distanceMeters: 120 });
    expect(fx.requests[0].url.pathname).toBe("/DLKernOpenData/api/v1/haltes/indebuurt/50.98%2C4.82");
    expect(fx.requests[0].url.searchParams.get("radius")).toBe("300");
    assertOpenApiConform(fx.requests);
  });
});

describe("stops", () => {
  it("delijn_get_stop combines the stop and its line directions", async () => {
    const { client, fx } = await setup();
    const { isError, data } = await callJson(client, "delijn_get_stop", { entity: 3, stopNumber: 306938 });
    expect(isError).toBe(false);
    expect(data.stop.entity).toBe(3);
    expect(Array.isArray(data.lineDirections)).toBe(true);
    expect(fx.requests.map((r) => r.template).sort()).toEqual(["/haltes/{entiteitnummer}/{haltenummer}", "/haltes/{entiteitnummer}/{haltenummer}/lijnrichtingen"]);
    assertOpenApiConform(fx.requests);
  });

  it("delijn_get_stop_departures computes delay and minutes until, and is never cached", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-24T09:00:00Z"));
    const fx = mockFetch({
      "/haltes/{entiteitnummer}/{haltenummer}/real-time": {
        halteDoorkomsten: [{ haltenummer: "306938", doorkomsten: [passage(), passage({ ritnummer: "13", status: "CANCELLED", predictionStatussen: ["GESCHRAPT"], doorkomstTijdstip: undefined, dienstregelingTijdstip: "2026-12-24T10:30:00" })] }],
        ritNotas: [{ id: 1, titel: "Werken", omschrijving: "Rijdt via een andere straat.", entiteitnummer: 3, lijnnummer: 335, richting: "HEEN", ritnummer: "12" }],
      },
      "/haltes/{entiteitnummer}/{haltenummer}/lijnrichtingen": {
        lijnrichtingen: [{ entiteitnummer: "3", lijnnummer: "335", lijnNummerPubliek: "335", richting: "HEEN", omschrijving: "Leuven - Aarschot" }],
      },
    });
    const client = await connect(makeDeLijn(fx.impl, { cacheSeconds: 300 }));
    const { data } = await callJson(client, "delijn_get_stop_departures", { entity: 3, stopNumber: 306938, limit: 5 });
    expect(data.askedAt).toBe("2026-12-24T10:00:00");
    expect(data.departures[0]).toMatchObject({ publicLineNumber: "335", lineDescription: "Leuven - Aarschot", delayMinutes: 4, minutesUntil: 4, realtime: true, cancelled: false, destination: "Leuven Gasthuisberg" });
    expect(data.departures[1]).toMatchObject({ cancelled: true, delayMinutes: null, minutesUntil: 30 });
    expect(data.tripNotes[0].title).toBe("Werken");
    await callJson(client, "delijn_get_stop_departures", { entity: 3, stopNumber: 306938, limit: 5 });
    const rt = fx.requests.filter((r) => r.template?.endsWith("/real-time"));
    const dirs = fx.requests.filter((r) => r.template?.endsWith("/lijnrichtingen"));
    expect(rt).toHaveLength(2); // real-time: no cache
    expect(dirs).toHaveLength(1); // static data: cached
    expect(rt[0].url.searchParams.get("maxAantalDoorkomsten")).toBe("5");
    assertOpenApiConform(fx.requests);
  });

  it("delijn_get_stop_timetable filters by line and time", async () => {
    const { client, fx } = await setup({
      "/haltes/{entiteitnummer}/{haltenummer}/dienstregelingen": {
        halteDoorkomsten: [{ haltenummer: "306938", doorkomsten: [
          passage({ dienstregelingTijdstip: "2026-12-25T06:50:00", doorkomstTijdstip: undefined }),
          passage({ dienstregelingTijdstip: "2026-12-25T07:40:00", doorkomstTijdstip: undefined }),
          passage({ lijnnummer: 1, dienstregelingTijdstip: "2026-12-25T07:45:00", doorkomstTijdstip: undefined }),
        ] }],
      },
    });
    const { data } = await callJson(client, "delijn_get_stop_timetable", { entity: 3, stopNumber: 306938, date: "2026-12-25", lineNumber: 335, fromTime: "07:30" });
    expect(data.total).toBe(1);
    expect(data.passages[0].scheduledTime).toBe("2026-12-25T07:40:00");
    const tt = fx.requests.find((r) => r.template?.endsWith("/dienstregelingen"))!;
    expect(tt.url.searchParams.get("datum")).toBe("2026-12-25");
    assertOpenApiConform(fx.requests);
  });

  it("delijn_get_stop_timetable keeps passages without a time of day and warns instead of dropping them", async () => {
    const { client } = await setup({
      "/haltes/{entiteitnummer}/{haltenummer}/dienstregelingen": {
        halteDoorkomsten: [{ haltenummer: "306938", doorkomsten: [passage({ dienstregelingTijdstip: "2026-12-25", doorkomstTijdstip: undefined })] }],
      },
    });
    const { data } = await callJson(client, "delijn_get_stop_timetable", { entity: 3, stopNumber: 306938, date: "2026-12-25", fromTime: "07:30" });
    expect(data.total).toBe(1);
    expect(data.warning).toMatch(/no time of day/);
  });

  it("delijn_list_stop_disruptions splits detours and disruptions from the documented sample", async () => {
    const { client, fx } = await setup();
    const { isError, data } = await callJson(client, "delijn_list_stop_disruptions", { entity: 3, stopNumber: 306938, date: "2026-12-24" });
    expect(isError).toBe(false);
    expect(data.detourCount + data.disruptionCount).toBeGreaterThan(0);
    for (const r of fx.requests) expect(r.url.searchParams.get("datum")).toBe("2026-12-24");
    assertOpenApiConform(fx.requests);
  });

  it("delijn_list_stop_disruptions reports the documented 404 on storingen as a note, but fails on other errors", async () => {
    const notFound = () => new Response(JSON.stringify({ statusCode: 404, message: "omleiding is niet gevonden" }), { status: 404 });
    const a = await setup({ "/haltes/{entiteitnummer}/{haltenummer}/storingen": notFound });
    const ok = await callJson(a.client, "delijn_list_stop_disruptions", { entity: 3, stopNumber: 306938, date: "2026-12-24" });
    expect(ok.isError).toBe(false);
    expect(ok.data.note).toContain("HTTP 404");

    const down = () => new Response(JSON.stringify({ statusCode: 500, message: "service niet beschikbaar" }), { status: 500 });
    const b = await setup({ "/haltes/{entiteitnummer}/{haltenummer}/storingen": down });
    const bad = await callJson(b.client, "delijn_list_stop_disruptions", { entity: 3, stopNumber: 306938, date: "2026-12-24" });
    expect(bad.isError).toBe(true);
    expect(bad.data.error).toContain("HTTP 500");
    expect(bad.data.error).toContain("service niet beschikbaar");
  });

  it("a tool surfaces De Lijn's status and message, never the key", async () => {
    const denied = () => new Response(JSON.stringify({ statusCode: 401, message: "Access denied due to invalid subscription key." }), { status: 401 });
    const { client } = await setup({ "/haltes/{entiteitnummer}/{haltenummer}": denied });
    const { isError, data } = await callJson(client, "delijn_get_stop", { entity: 3, stopNumber: 306938 });
    expect(isError).toBe(true);
    expect(data.error).toContain("HTTP 401");
    expect(data.error).toContain("invalid subscription key");
    expect(data.error).not.toContain(TEST_KEY);
  });

  it("delijn_list_municipality_stops filters accessible stops", async () => {
    const { client, fx } = await setup();
    const { data } = await callJson(client, "delijn_list_municipality_stops", { municipalityNumber: 57, accessibleOnly: true });
    expect(data.total).toBe(1);
    expect(data.stops[0].accessibility).toContain("MOTORISCHE_BEPERKING");
    assertOpenApiConform(fx.requests);
  });
});

describe("lines", () => {
  it("delijn_get_line returns line and directions", async () => {
    const { client, fx } = await setup();
    const { data } = await callJson(client, "delijn_get_line", { entity: 3, lineNumber: 335 });
    expect(data.line.publicLineNumber).toBeDefined();
    assertOpenApiConform(fx.requests);
  });

  it("delijn_list_line_stops calls the line direction stops path", async () => {
    const { client, fx } = await setup();
    const { data } = await callJson(client, "delijn_list_line_stops", { entity: 3, lineNumber: 335, direction: "TERUG" });
    expect(data.count).toBe(1);
    expect(fx.requests[0].url.pathname).toBe("/DLKernOpenData/api/v1/lijnen/3/335/lijnrichtingen/TERUG/haltes");
    assertOpenApiConform(fx.requests);
  });

  const trips = {
    ritDoorkomsten: [
      { ritnummer: "12", bestemming: "LEUVEN GASTHUISB.", doorkomsten: [passage({ haltenummer: "306938" }), passage({ haltenummer: "306939", dienstregelingTijdstip: "2026-12-24T10:10:00", doorkomstTijdstip: "2026-12-24T10:16:00" })] },
      { ritnummer: "14", bestemming: "LEUVEN GASTHUISB.", doorkomsten: [passage({ ritnummer: "14", haltenummer: "306938", dienstregelingTijdstip: "2026-12-24T11:00:00" })] },
    ],
  };
  const lineStops = { haltes: [{ entiteitnummer: "3", haltenummer: "306938", omschrijving: "Butsel Kerk" }, { entiteitnummer: "3", haltenummer: "306939", omschrijving: "Butsel Dorp" }] };

  it("delijn_get_line_timetable summarizes trips and filters by time", async () => {
    const { client, fx } = await setup({
      "/lijnen/{entiteitnummer}/{lijnnummer}/lijnrichtingen/{richting}/dienstregelingen": trips,
      "/lijnen/{entiteitnummer}/{lijnnummer}/lijnrichtingen/{richting}/haltes": lineStops,
    });
    const { data } = await callJson(client, "delijn_get_line_timetable", { entity: 3, lineNumber: 335, direction: "HEEN", date: "2026-12-24", fromTime: "10:30" });
    expect(data.total).toBe(1);
    expect(data.trips[0]).toMatchObject({ tripNumber: "14", stopCount: 1 });
    assertOpenApiConform(fx.requests);
  });

  it("delijn_get_line_realtime adds stop names and max delay", async () => {
    const { client, fx } = await setup({
      "/lijnen/{entiteitnummer}/{lijnnummer}/lijnrichtingen/{richting}/real-time": trips,
      "/lijnen/{entiteitnummer}/{lijnnummer}/lijnrichtingen/{richting}/haltes": lineStops,
    });
    const { data } = await callJson(client, "delijn_get_line_realtime", { entity: 3, lineNumber: 335, direction: "HEEN", includeStops: true });
    expect(data.trips[0].maxDelayMinutes).toBe(6);
    expect(data.trips[0].passages[1].stopName).toBe("Butsel Dorp");
    assertOpenApiConform(fx.requests);
  });

  it("delijn_get_trip sends the required datum", async () => {
    const { client, fx } = await setup({
      "/lijnen/{entiteitnummer}/{lijnnummer}/lijnrichtingen/{richting}/rit/{ritnummer}": { ritDoorkomsten: [trips.ritDoorkomsten[0]] },
      "/lijnen/{entiteitnummer}/{lijnnummer}/lijnrichtingen/{richting}/haltes": lineStops,
    });
    const { data } = await callJson(client, "delijn_get_trip", { entity: 3, lineNumber: 335, direction: "HEEN", tripNumber: "12", date: "2026-12-24" });
    expect(data.found).toBe(true);
    expect(data.trips[0].passages).toHaveLength(2);
    const r = fx.requests.find((x) => x.template?.includes("/rit/"))!;
    expect(r.url.searchParams.get("datum")).toBe("2026-12-24");
    assertOpenApiConform(fx.requests);
  });

  it("delijn_list_line_disruptions calls omleidingen and storingen", async () => {
    const { client, fx } = await setup();
    const { isError } = await callJson(client, "delijn_list_line_disruptions", { entity: 3, lineNumber: 335, direction: "HEEN" });
    expect(isError).toBe(false);
    expect(fx.requests.map((r) => r.template!.split("/").pop()).sort()).toEqual(["omleidingen", "storingen"]);
    assertOpenApiConform(fx.requests);
  });

  it("delijn_list_lines picks the municipality path", async () => {
    const { client, fx } = await setup();
    const { data } = await callJson(client, "delijn_list_lines", { municipalityNumber: 57 });
    expect(data.total).toBe(1);
    expect(fx.requests[0].template).toBe("/gemeenten/{gemeenteNummer}/lijnen");
    assertOpenApiConform(fx.requests);
  });
});

describe("network", () => {
  it("delijn_list_detours sends date-times and refuses periods over a month", async () => {
    const { client, fx } = await setup();
    const { isError } = await callJson(client, "delijn_list_detours", { startDate: "2026-12-24", endDate: "2026-12-31" });
    expect(isError).toBe(false);
    expect(fx.requests[0].url.searchParams.get("startDatum")).toBe("2026-12-24T00:00:00");
    expect(fx.requests[0].url.searchParams.get("eindDatum")).toBe("2026-12-31T23:59:59");
    assertOpenApiConform(fx.requests);
    const tooLong = await callJson(client, "delijn_list_detours", { startDate: "2026-12-01", endDate: "2027-02-01" });
    expect(tooLong.isError).toBe(true);
    expect(fx.requests).toHaveLength(1);
  });

  it("delijn_list_messages uses dates for a stop and date-times for the network", async () => {
    const { client, fx } = await setup();
    await callJson(client, "delijn_list_messages", { entity: 3, stopNumber: 306938, startDate: "2026-12-24" });
    await callJson(client, "delijn_list_messages", { startDate: "2026-12-24" });
    expect(fx.requests[0].url.searchParams.get("startDatum")).toBe("2026-12-24");
    expect(fx.requests[1].url.searchParams.get("startDatum")).toBe("2026-12-24T00:00:00");
    assertOpenApiConform(fx.requests);
    const bad = await callJson(client, "delijn_list_messages", { lineNumber: 335 });
    expect(bad.isError).toBe(true);
  });

  it("delijn_list_entities, municipalities and transport regions read reference data", async () => {
    const { client, fx } = await setup();
    const e = await callJson(client, "delijn_list_entities");
    expect(e.data.entities[0]).toEqual({ entity: 1, code: "A", name: "Antwerpen" });
    const m = await callJson(client, "delijn_list_municipalities", {});
    expect(m.isError).toBe(false);
    const r = await callJson(client, "delijn_list_transport_regions");
    expect(r.isError).toBe(false);
    assertOpenApiConform(fx.requests);
  });
});
