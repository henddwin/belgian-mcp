import { describe, expect, it } from "vitest";
import { TOOL_NAMES } from "../src/tools.js";
import { ALLOWED_HOSTS, upstreamMessage } from "../src/client.js";
import { SYSTEMS } from "../src/systems.js";
import { Route, callJson, connect, makeClient, mockFetch, path } from "./helpers.js";

const OH = "openholidaysapi.org";
const GENT = "data.stad.gent";
const BB = "api.delijn.be";
const VILLO = "api.cyclocity.fr";
const DOTT = "gbfs.api.ridedott.com";
const BOLT = "mds.bolt.eu";

const gbfsRoutes: Route[] = [
  { match: path(BB, "/gbfs/gbfs.json"), file: "v2-gbfs.json" },
  { match: path(BB, "/gbfs/station_information.json"), file: "v2-station_information.json" },
  { match: path(BB, "/gbfs/station_status.json"), file: "v2-station_status.json" },
  { match: path(BB, "/gbfs/vehicle_types.json"), file: "v2-vehicle_types.json" },
  { match: path(VILLO, "/contracts/bruxelles/gbfs/v3/gbfs.json"), file: "v3-gbfs.json" },
  { match: path(VILLO, "/contracts/bruxelles/gbfs/v3/station_information.json"), file: "v3-station_information.json" },
  { match: path(VILLO, "/contracts/bruxelles/gbfs/v3/station_status.json"), file: "v3-station_status.json" },
  { match: path(VILLO, "/contracts/bruxelles/gbfs/v3/vehicle_types.json"), file: "v3-vehicle_types.json" },
  { match: path(DOTT, "/public/v2/ghent/gbfs.json"), file: "ff-v2-gbfs.json" },
  { match: path(DOTT, "/public/v2/ghent/vehicle_types.json"), file: "ff-v2-vehicle_types.json" },
  { match: path(DOTT, "/public/v2/ghent/free_bike_status.json"), file: "ff-v2-free_bike_status.json" },
  { match: path(BOLT, "/gbfs/3/336/gbfs"), file: "ff-v3-gbfs.json" },
  { match: path(BOLT, "/gbfs/3/336/vehicle_types"), file: "ff-v3-vehicle_types.json" },
  { match: path(BOLT, "/gbfs/3/336/vehicle_status"), file: "ff-v3-vehicle_status.json" },
];

async function setup(routes: Route[]) {
  const fx = mockFetch(routes);
  const client = await connect(makeClient(fx.impl));
  return { fx, client };
}

describe("tool registry", () => {
  it("exposes exactly the read-only tools, all annotated readOnly", async () => {
    const { client } = await setup([]);
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual([...TOOL_NAMES].sort());
    for (const t of tools) {
      expect(t.annotations?.readOnlyHint, t.name).toBe(true);
      expect(t.annotations?.destructiveHint, t.name).toBe(false);
      expect(t.description?.startsWith("Writes:"), t.name).toBe(false);
    }
  });

  it("every registered system uses https and a unique id", () => {
    const ids = new Set<string>();
    for (const s of SYSTEMS) {
      expect(s.autoDiscoveryUrl.startsWith("https://"), s.id).toBe(true);
      expect(ids.has(s.id), s.id).toBe(false);
      ids.add(s.id);
      expect(ALLOWED_HOSTS.has(new URL(s.autoDiscoveryUrl).host)).toBe(true);
    }
  });
});

describe("upstream errors", () => {
  it("reads ProblemDetails and Opendatasoft errors", () => {
    expect(upstreamMessage('{"title":"Bad Request","status":400,"detail":"The maximum date range is 1095 days."}')).toBe(
      "Bad Request: The maximum date range is 1095 days.",
    );
    expect(upstreamMessage('{"error_code":"NotFoundResource","message":"The requested dataset x does not exist."}')).toBe(
      "NotFoundResource: The requested dataset x does not exist.",
    );
  });

  it("surfaces the HTTP status and the provider message as a tool error", async () => {
    const { client } = await setup([{ match: path(OH, "/PublicHolidays"), status: 400, file: "openholidays-problem-400.json" }]);
    const { isError, data } = await callJson(client, "mobility_be_list_public_holidays", { from: "2027-01-01", to: "2027-12-31" });
    expect(isError).toBe(true);
    expect(data.error).toMatch(/HTTP 400/);
    expect(data.error).toMatch(/maximum date range is 1095 days/);
  });

  it("refuses hosts that are not on the allowlist", async () => {
    const fx = mockFetch([]);
    const mc = makeClient(fx.impl);
    await expect(mc.getJson("https://evil.example.com/x", "test")).rejects.toThrow(/Refused/);
    expect(fx.requests).toHaveLength(0);
  });
});

describe("mobility_be_list_public_holidays", () => {
  it("flags the ten legal holidays and sends the documented query parameters", async () => {
    const { client, fx } = await setup([{ match: path(OH, "/PublicHolidays"), file: "openholidays-public-2027.json" }]);
    const { isError, data } = await callJson(client, "mobility_be_list_public_holidays", { year: 2027, language: "NL" });
    expect(isError).toBe(false);
    expect(data.count).toBe(12);
    expect(data.legalPaidHolidays).toBe(10);
    const easter = data.holidays.find((h: any) => h.startDate === "2027-03-28");
    expect(easter.legalPaidHoliday).toBe(false);
    expect(easter.weekday).toBe("Sunday");
    expect(data.legalHolidaysMissingUpstream).toEqual([]);
    const q = fx.requests[0].searchParams;
    expect(Object.fromEntries(q)).toEqual({ countryIsoCode: "BE", validFrom: "2027-01-01", validTo: "2027-12-31", languageIsoCode: "NL" });
  });

  it("reports a legal holiday the upstream list lacks", async () => {
    const { client } = await setup([{ match: path(OH, "/PublicHolidays"), file: "openholidays-public-2027-gap.json" }]);
    const { data } = await callJson(client, "mobility_be_list_public_holidays", { year: 2027 });
    expect(data.legalHolidaysMissingUpstream).toEqual([{ date: "2027-05-17", name: "Whit Monday" }]);
  });

  it("rejects a range longer than OpenHolidays allows without calling it", async () => {
    const { client, fx } = await setup([]);
    const { isError, data } = await callJson(client, "mobility_be_list_public_holidays", { from: "2026-01-01", to: "2029-12-31" });
    expect(isError).toBe(true);
    expect(data.error).toMatch(/1095/);
    expect(fx.requests).toHaveLength(0);
  });
});

describe("mobility_be_list_school_holidays", () => {
  it("filters by community group code", async () => {
    const { client, fx } = await setup([{ match: path(OH, "/SchoolHolidays"), file: "openholidays-school-nl.json" }]);
    const { isError, data } = await callJson(client, "mobility_be_list_school_holidays", { community: "nl", from: "2027-01-01", to: "2027-06-30" });
    expect(isError).toBe(false);
    expect(fx.requests[0].searchParams.get("groupCode")).toBe("BE-NL");
    expect(data.count).toBe(3);
    expect(data.holidays[1]).toMatchObject({ name: "Carnival Holidays", startDate: "2027-02-08", endDate: "2027-02-14", days: 7, communities: ["BE-NL"] });
  });

  it("sends no group code for all communities", async () => {
    const { client, fx } = await setup([{ match: path(OH, "/SchoolHolidays"), file: "openholidays-school-nl.json" }]);
    await callJson(client, "mobility_be_list_school_holidays", { from: "2027-01-01", to: "2027-06-30" });
    expect(fx.requests[0].searchParams.has("groupCode")).toBe(false);
  });
});

describe("mobility_be_check_date", () => {
  it("combines weekday, legal status and school holidays", async () => {
    const { client } = await setup([
      { match: path(OH, "/PublicHolidays"), file: "openholidays-empty.json" },
      { match: path(OH, "/SchoolHolidays"), file: "openholidays-school-on-date.json" },
    ]);
    const { data } = await callJson(client, "mobility_be_check_date", { date: "2027-02-10" });
    expect(data.weekday).toBe("Wednesday");
    expect(data.legalPublicHoliday).toBeNull();
    expect(data.isOrdinaryWorkingDay).toBe(true);
    expect(data.communitiesWithSchoolHoliday).toEqual(["BE-NL"]);
  });

  it("notes a legal holiday on a weekend", async () => {
    const { client } = await setup([
      { match: path(OH, "/PublicHolidays"), file: "openholidays-empty.json" },
      { match: path(OH, "/SchoolHolidays"), file: "openholidays-empty.json" },
    ]);
    const { data } = await callJson(client, "mobility_be_check_date", { date: "2027-05-01" });
    expect(data.legalPublicHoliday.name).toBe("Labour Day");
    expect(data.isWeekend).toBe(true);
    expect(data.note).toMatch(/replacement day/);
  });
});

describe("mobility_be_count_working_days", () => {
  it("makes no network call", async () => {
    const { client, fx } = await setup([]);
    const { data } = await callJson(client, "mobility_be_count_working_days", { from: "2027-01-01", to: "2027-01-31" });
    expect(data.workingDays).toBe(20); // 21 weekdays minus 1 January
    expect(fx.requests).toHaveLength(0);
  });
});

describe("mobility_be_list_shared_mobility_systems", () => {
  it("filters by city with Dutch and French aliases", async () => {
    const { client } = await setup([]);
    const { data } = await callJson(client, "mobility_be_list_shared_mobility_systems", { city: "Gent" });
    const ids = data.systems.map((s: any) => s.systemId);
    expect(ids).toContain("donkey_gh");
    expect(ids).toContain("dott-ghent");
    const docked = await callJson(client, "mobility_be_list_shared_mobility_systems", { city: "Bruxelles", kind: "docked_bikes" });
    const dockedIds = docked.data.systems.map((s: any) => s.systemId);
    expect(dockedIds).toContain("bruxelles");
    expect(dockedIds).not.toContain("lime_brussels");
  });
});

describe("mobility_be_find_stations", () => {
  it("merges GBFS 2.3 information and status, sorted by distance, out-of-service hidden", async () => {
    const { client } = await setup(gbfsRoutes);
    const { isError, data } = await callJson(client, "mobility_be_find_stations", {
      system_id: "bluebike", latitude: 51.0356, longitude: 3.7108, radius_m: 2000,
    });
    expect(isError).toBe(false);
    expect(data.system.gbfsVersion).toBe("2.3");
    expect(data.stations.map((s: any) => s.stationId)).toEqual(["9001", "9002"]);
    const s = data.stations[0];
    expect(s).toMatchObject({ name: "Teststad Station Noord", capacity: 40, vehiclesAvailable: 12, docksAvailable: 28, isRenting: true, stale: true });
    expect(s.vehiclesByType[0]).toEqual({ vehicleTypeId: "1", type: "Testfiets (bicycle, human)", count: 12 });
    expect(s.lastReported).toBe("2020-09-13T12:26:40.000Z");
  });

  it("can include out-of-service stations and filter by name and minimum vehicles", async () => {
    const { client } = await setup(gbfsRoutes);
    const all = await callJson(client, "mobility_be_find_stations", { system_id: "bluebike", include_out_of_service: true });
    expect(all.data.matched).toBe(3);
    const named = await callJson(client, "mobility_be_find_stations", { system_id: "bluebike", query: "zuid" });
    expect(named.data.stations.map((s: any) => s.stationId)).toEqual(["9002"]);
    const withBikes = await callJson(client, "mobility_be_find_stations", { system_id: "bluebike", min_vehicles: 1 });
    expect(withBikes.data.stations.map((s: any) => s.stationId)).toEqual(["9001"]);
  });

  it("reads GBFS 3.0 localized names, vehicle counts and RFC 3339 times", async () => {
    const { client } = await setup(gbfsRoutes);
    const { data } = await callJson(client, "mobility_be_find_stations", { system_id: "bruxelles" });
    const s = data.stations[0];
    expect(s.name).toBe("TESTPLEIN");
    expect(s.vehiclesAvailable).toBe(13);
    expect(s.vehiclesDisabled).toBe(1);
    expect(s.vehiclesByType.map((v: any) => [v.type, v.count])).toEqual([
      ["Testbike (bicycle, human)", 4],
      ["Testbike (bicycle, electric_assist)", 9],
    ]);
    expect(s.stale).toBe(false);
  });

  it("explains an unknown system id without calling anything", async () => {
    const { client, fx } = await setup(gbfsRoutes);
    const { isError, data } = await callJson(client, "mobility_be_find_stations", { system_id: "nope" });
    expect(isError).toBe(true);
    expect(data.error).toMatch(/mobility_be_list_shared_mobility_systems/);
    expect(fx.requests).toHaveLength(0);
  });

  it("surfaces a feed that answers with an HTTP error", async () => {
    const routes = gbfsRoutes.filter((r) => !r.match(new URL("https://api.delijn.be/gbfs/station_status.json")));
    routes.unshift({ match: path(BB, "/gbfs/station_status.json"), status: 503, body: "Service Unavailable" });
    const { client } = await setup(routes);
    const { isError, data } = await callJson(client, "mobility_be_find_stations", { system_id: "bluebike" });
    expect(isError).toBe(true);
    expect(data.error).toMatch(/Blue-bike station_status returned HTTP 503: Service Unavailable/);
  });
});

describe("mobility_be_get_station", () => {
  it("returns one station or a clear not-found error", async () => {
    const { client } = await setup(gbfsRoutes);
    const ok = await callJson(client, "mobility_be_get_station", { system_id: "bluebike", station_id: "9002" });
    expect(ok.data.station.vehiclesAvailable).toBe(0);
    const missing = await callJson(client, "mobility_be_get_station", { system_id: "bluebike", station_id: "x" });
    expect(missing.isError).toBe(true);
    expect(missing.data.error).toMatch(/Station x not found/);
  });

  it("says which feeds exist when a system has no stations", async () => {
    const { client } = await setup(gbfsRoutes);
    const { isError, data } = await callJson(client, "mobility_be_get_station", { system_id: "dott-ghent", station_id: "1" });
    expect(isError).toBe(true);
    expect(data.error).toMatch(/does not publish station_information/);
  });
});

describe("mobility_be_find_vehicles", () => {
  it("counts available GBFS 2.3 vehicles within the radius, nearest first", async () => {
    const { client } = await setup(gbfsRoutes);
    const { isError, data } = await callJson(client, "mobility_be_find_vehicles", { system_id: "dott-ghent", latitude: 51.0543, longitude: 3.7174 });
    expect(isError).toBe(false);
    expect(data.system.feed).toBe("free_bike_status");
    expect(data.count).toBe(2); // reserved and far-away vehicles left out
    expect(data.byType).toEqual({ "scooter_standing, electric": 1, "bicycle, electric_assist": 1 });
    expect(data.nearest[0]).toMatchObject({ batteryPercent: 56, currentRangeKm: 20.3, isReserved: false });
    expect(JSON.stringify(data)).not.toContain("rotated-");
  });

  it("reads GBFS 3.0 vehicle_status and can include unavailable vehicles", async () => {
    const { client } = await setup(gbfsRoutes);
    const a = await callJson(client, "mobility_be_find_vehicles", { system_id: "BoltEU_Brussels", latitude: 50.8467, longitude: 4.3525 });
    expect(a.data.system.feed).toBe("vehicle_status");
    expect(a.data.count).toBe(1);
    expect(a.data.byType).toEqual({ "BICYCLE (bicycle, electric_assist)": 1 });
    const b = await callJson(client, "mobility_be_find_vehicles", { system_id: "BoltEU_Brussels", latitude: 50.8467, longitude: 4.3525, include_unavailable: true });
    expect(b.data.count).toBe(2);
  });
});

describe("Ghent parking", () => {
  it("lists car parks with parsed address, open filter and distance", async () => {
    const { client, fx } = await setup([
      { match: path(GENT, "/api/explore/v2.1/catalog/datasets/bezetting-parkeergarages-real-time/records"), file: "gent-carparks.json" },
    ]);
    const all = await callJson(client, "mobility_be_list_ghent_car_parks", {});
    expect(all.data.total).toBe(2);
    expect(all.data.carParks[0]).toMatchObject({
      name: "Testgarage Centrum", availableSpaces: 423, totalCapacity: 600, occupationPercent: 29, isOpenNow: true,
      temporarilyClosed: false, address: "Teststraat 1, 9000 Gent", phone: "Tel.: 09 000 00 00",
    });
    expect(all.data.carParks[1].address).toBeNull();
    expect(fx.requests[0].searchParams.get("limit")).toBe("100");
    const open = await callJson(client, "mobility_be_list_ghent_car_parks", { only_open: true, latitude: 51.05, longitude: 3.72 });
    expect(open.data.carParks.map((c: any) => c.name)).toEqual(["Testgarage Centrum"]);
    expect(open.data.carParks[0].distanceM).toBeGreaterThan(0);
    expect(open.data.freeSpacesTotal).toBe(423);
  });

  it("surfaces Opendatasoft errors", async () => {
    const { client } = await setup([
      { match: path(GENT, "/api/explore/v2.1/catalog/datasets/bezetting-parkeergarages-real-time/records"), status: 400, file: "ods-error-400.json" },
    ]);
    const { isError, data } = await callJson(client, "mobility_be_list_ghent_car_parks", {});
    expect(isError).toBe(true);
    expect(data.error).toMatch(/HTTP 400: InvalidRESTParameterError/);
  });

  it("lists bike parkings", async () => {
    const { client } = await setup([
      { match: path(GENT, "/api/explore/v2.1/catalog/datasets/real-time-bezettingen-fietsenstallingen-gent/records"), file: "gent-bikeparkings.json" },
    ]);
    const { data } = await callJson(client, "mobility_be_list_ghent_bike_parkings", {});
    expect(data.bikeParkings[0]).toMatchObject({ name: "Test Fietsenstalling", freePlaces: 178, totalPlaces: 220, occupationPercent: 19 });
  });
});
