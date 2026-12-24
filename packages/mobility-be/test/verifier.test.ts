import { describe, expect, it } from "vitest";
import { Route, callJson, connect, makeClient, mockFetch, path } from "./helpers.js";

const OH = "openholidaysapi.org";
const GENT = "data.stad.gent";

async function setup(routes: Route[]) {
  const fx = mockFetch(routes);
  const client = await connect(makeClient(fx.impl));
  return { fx, client };
}

const school = (start: string, end: string, code: string) => ({
  id: `00000000-0000-4000-8000-${start.replace(/-/g, "")}${code.slice(3)}`.slice(0, 36),
  startDate: start, endDate: end, type: "School",
  name: [{ language: "EN", text: "Synthetic Holidays" }],
  regionalScope: "Regional", temporalScope: "FullDay", nationwide: false,
  groups: [{ code, shortName: code.slice(3) }],
});

describe("school holiday coverage", () => {
  it("check_date keeps only periods covering the date and names communities without data", async () => {
    const body = JSON.stringify([school("2027-02-08", "2027-02-14", "BE-NL"), school("2027-02-22", "2027-03-07", "BE-FR")]);
    const { client, fx } = await setup([
      { match: path(OH, "/PublicHolidays"), body: "[]" },
      { match: path(OH, "/SchoolHolidays"), body },
    ]);
    const { data } = await callJson(client, "mobility_be_check_date", { date: "2027-02-10" });
    expect(data.communitiesWithSchoolHoliday).toEqual(["BE-NL"]);
    expect(data.schoolHolidays).toHaveLength(1);
    expect(data.communitiesWithoutSchoolData).toEqual(["BE-DE"]);
    const q = fx.requests.find((u) => u.pathname === "/SchoolHolidays")!.searchParams;
    expect(q.get("validFrom")).toBe("2026-08-11");
    expect(q.get("validTo")).toBe("2027-08-12");
  });

  it("list_school_holidays reports requested communities that have no rows", async () => {
    const { client } = await setup([{ match: path(OH, "/SchoolHolidays"), body: JSON.stringify([school("2027-02-08", "2027-02-14", "BE-NL")]) }]);
    const { data } = await callJson(client, "mobility_be_list_school_holidays", { from: "2027-01-01", to: "2027-06-30" });
    expect(data.communitiesWithoutData).toEqual(["BE-FR", "BE-DE"]);
    expect(data.note).toMatch(/not entered yet/);
  });
});

describe("public holidays input", () => {
  it("refuses only one of from/to instead of silently using the year", async () => {
    const { client, fx } = await setup([]);
    const { isError, data } = await callJson(client, "mobility_be_list_public_holidays", { from: "2027-01-01" });
    expect(isError).toBe(true);
    expect(data.error).toMatch(/both from and to/);
    expect(fx.requests).toHaveLength(0);
  });
});

describe("Ghent paging", () => {
  it("pages with offset until total_count is reached", async () => {
    const rec = (i: number) => ({ name: `Test ${i}`, availablecapacity: 1, totalcapacity: 2, isopennow: 1, temporaryclosed: 0 });
    const p1 = JSON.stringify({ total_count: 130, results: Array.from({ length: 100 }, (_, i) => rec(i)) });
    const p2 = JSON.stringify({ total_count: 130, results: Array.from({ length: 30 }, (_, i) => rec(100 + i)) });
    const ds = "/api/explore/v2.1/catalog/datasets/bezetting-parkeergarages-real-time/records";
    const { client, fx } = await setup([
      { match: (u) => u.host === GENT && u.pathname === ds && u.searchParams.get("offset") === "100", body: p2 },
      { match: (u) => u.host === GENT && u.pathname === ds && !u.searchParams.has("offset"), body: p1 },
    ]);
    const { data } = await callJson(client, "mobility_be_list_ghent_car_parks", {});
    expect(data.returned).toBe(130);
    expect(fx.requests).toHaveLength(2);
    expect(fx.requests.every((u) => u.searchParams.get("limit") === "100")).toBe(true);
  });
});

describe("vehicles without coordinates", () => {
  it("counts station-bound vehicles that GBFS lets omit lat/lon", async () => {
    const BOLT = "mds.bolt.eu";
    const gbfs = { last_updated: "2026-12-24T09:00:00Z", ttl: 60, version: "3.0", data: { feeds: [
      { name: "vehicle_status", url: "https://mds.bolt.eu/gbfs/3/336/vehicle_status" },
    ] } };
    const status = { last_updated: "2026-12-24T09:00:00Z", ttl: 60, version: "3.0", data: { vehicles: [
      { vehicle_id: "a", lat: 50.8467, lon: 4.3525, is_reserved: false, is_disabled: false },
      { vehicle_id: "b", station_id: "s1", is_reserved: false, is_disabled: false },
    ] } };
    const { client } = await setup([
      { match: path(BOLT, "/gbfs/3/336/gbfs"), body: JSON.stringify(gbfs) },
      { match: path(BOLT, "/gbfs/3/336/vehicle_status"), body: JSON.stringify(status) },
    ]);
    const { data } = await callJson(client, "mobility_be_find_vehicles", { system_id: "BoltEU_Brussels", latitude: 50.8467, longitude: 4.3525 });
    expect(data.count).toBe(1);
    expect(data.vehiclesWithoutCoordinates).toBe(1);
  });
});

describe("second verifier pass", () => {
  it("accepts to 1095 days after from and refuses 1096 without calling OpenHolidays", async () => {
    const { client, fx } = await setup([{ match: path(OH, "/PublicHolidays"), body: "[]" }]);
    const okRange = await callJson(client, "mobility_be_list_public_holidays", { from: "2027-01-01", to: "2029-12-31" });
    expect(okRange.isError).toBe(false);
    expect(fx.requests).toHaveLength(1);
    const tooLong = await callJson(client, "mobility_be_list_public_holidays", { from: "2027-01-01", to: "2030-01-01" });
    expect(tooLong.isError).toBe(true);
    expect(tooLong.data.error).toMatch(/1095 days/);
    expect(fx.requests).toHaveLength(1);
  });

  it("says so when a vehicle feed answers with an empty list", async () => {
    const LIME = "data.lime.bike";
    const gbfs = { last_updated: 1798105142, ttl: 0, version: "2.2", data: { en: { feeds: [
      { name: "free_bike_status", url: "https://data.lime.bike/api/partners/v2/gbfs/brussels/free_bike_status" },
    ] } } };
    const status = { last_updated: 1798105142, ttl: 0, version: "2.2", data: { bikes: [] } };
    const { client } = await setup([
      { match: path(LIME, "/api/partners/v2/gbfs/brussels/gbfs.json"), body: JSON.stringify(gbfs) },
      { match: path(LIME, "/api/partners/v2/gbfs/brussels/free_bike_status"), body: JSON.stringify(status) },
    ]);
    const { data } = await callJson(client, "mobility_be_find_vehicles", { system_id: "lime_brussels", latitude: 50.8467, longitude: 4.3525 });
    expect(data.vehiclesInFeed).toBe(0);
    expect(data.count).toBe(0);
    expect(data.note).toMatch(/empty vehicle list/);
  });

  it("treats a '?' road name in the Ghent car park feed as unknown", async () => {
    const rec = { name: "Test B-Park", availablecapacity: 5, totalcapacity: 10, isopennow: 1, temporaryclosed: 0,
      locationanddimension: JSON.stringify({ roadNumber: "?", roadName: "?" }) };
    const { client } = await setup([
      { match: (u) => u.host === GENT, body: JSON.stringify({ total_count: 1, results: [rec] }) },
    ]);
    const { data } = await callJson(client, "mobility_be_list_ghent_car_parks", {});
    expect(data.carParks[0].address).toBeNull();
  });
});
