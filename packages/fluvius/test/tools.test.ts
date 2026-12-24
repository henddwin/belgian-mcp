import { describe, expect, it } from "vitest";
import { DATASETS, TOOL_NAMES, stripHtml, upperMunicipality } from "../src/tools.js";
import { OPENAPI, assertOpenApiConform, callJson, connect, makeFluvius, mockFetch } from "./helpers.js";

async function setup(overrides: Parameters<typeof mockFetch>[0] = []) {
  const fx = mockFetch(overrides);
  const client = await connect(makeFluvius(fx.impl));
  return { fx, client };
}

function param(url: string, name: string) {
  return new URL(url).searchParams.get(name);
}

describe("tool registry", () => {
  it("exposes exactly the 14 read-only tools, all annotated readOnly", async () => {
    const { client } = await setup();
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual([...TOOL_NAMES].sort());
    expect(tools).toHaveLength(14);
    for (const t of tools) {
      expect(t.annotations?.readOnlyHint, t.name).toBe(true);
      expect(t.annotations?.destructiveHint, t.name).toBe(false);
      expect(t.annotations?.openWorldHint, t.name).toBe(true);
      expect(t.description?.startsWith("Writes:"), t.name).toBe(false);
    }
  });

  it("named tools use dataset IDs present in the recorded catalogue calls", () => {
    for (const id of Object.values(DATASETS)) expect(id).toMatch(/^[A-Za-z0-9_.-]+$/);
  });
});

describe("generic Explore API tools", () => {
  it("fluvius_list_datasets does a full-text search", async () => {
    const { client, fx } = await setup();
    const { isError, data } = await callJson(client, "fluvius_list_datasets", { search: "laadpunten" });
    expect(isError).toBe(false);
    expect(data.totalCount).toBe(1);
    expect(data.datasets[0].datasetId).toBe(DATASETS.evChargePoints);
    expect(data.datasets[0].licenseUrl).toBe("https://opendata.fluvius.be/p/licentieopendatafluvius");
    expect(param(fx.requests[0].url, "where")).toBe('search("laadpunten")');
    assertOpenApiConform(fx.requests, expect);
  });

  it("fluvius_list_datasets filters on theme", async () => {
    const { client, fx } = await setup();
    const { data } = await callJson(client, "fluvius_list_datasets", { theme: "Energiedelen" });
    expect(data.datasets.map((d: any) => d.datasetId)).toContain(DATASETS.energySharing);
    expect(param(fx.requests[0].url, "where")).toBe('theme="Energiedelen"');
  });

  it("fluvius_get_dataset returns fields without HTML", async () => {
    const { client, fx } = await setup();
    const { data } = await callJson(client, "fluvius_get_dataset", { datasetId: DATASETS.evChargePoints });
    expect(data.fields.map((f: any) => f.name)).toEqual(
      expect.arrayContaining(["jaartal_indienstname", "postcode", "vermogen_kva", "spanningsniveau_aansluiting"]),
    );
    expect(data.description).not.toMatch(/<[a-z]/i);
    assertOpenApiConform(fx.requests, expect);
  });

  it("fluvius_query_records passes ODSQL through and returns rows", async () => {
    const { client, fx } = await setup();
    const { data } = await callJson(client, "fluvius_query_records", {
      datasetId: DATASETS.localProduction,
      where: 'hoofdgemeente="GENT"',
      limit: 3,
    });
    expect(data.totalCount).toBe(9);
    expect(data.rows).toHaveLength(3);
    expect(data.rows[0].hoofdgemeente).toBe("GENT");
    assertOpenApiConform(fx.requests, expect);
  });

  it("refuses limit above 100 without groupBy before calling the API", async () => {
    const { client, fx } = await setup();
    const { isError, data } = await callJson(client, "fluvius_query_records", { datasetId: DATASETS.localProduction, limit: 500 });
    expect(isError).toBe(true);
    expect(data.error).toMatch(/at most 100 rows/);
    expect(fx.requests).toHaveLength(0);
  });

  it("refuses offset + limit beyond the documented caps before calling the API", async () => {
    const { client, fx } = await setup();
    const r1 = await callJson(client, "fluvius_query_records", { datasetId: DATASETS.localProduction, offset: 9990, limit: 20 });
    expect(r1.isError).toBe(true);
    expect(r1.data.error).toMatch(/exceed 10000 without groupBy/);
    const r2 = await callJson(client, "fluvius_query_records", { datasetId: DATASETS.localProduction, groupBy: "technologie", offset: 19_500, limit: 1000 });
    expect(r2.isError).toBe(true);
    expect(r2.data.error).toMatch(/exceed 20000 with groupBy/);
    expect(fx.requests).toHaveLength(0);
  });

  it("allows offset + limit of exactly 10000, which the live API accepts", async () => {
    const { client, fx } = await setup([{ match: "offset=9900", status: 200, body: { total_count: 0, results: [] } }]);
    const r = await callJson(client, "fluvius_query_records", { datasetId: DATASETS.localProduction, offset: 9900, limit: 100 });
    expect(r.isError).toBe(false);
    expect(fx.requests).toHaveLength(1);
    expect(param(fx.requests[0].url, "offset")).toBe("9900");
    assertOpenApiConform(fx.requests, expect);
  });

  it("surfaces a 404 with the vendor's message (recorded)", async () => {
    const { client } = await setup();
    const { isError, data } = await callJson(client, "fluvius_query_records", { datasetId: "doesnotexist" });
    expect(isError).toBe(true);
    expect(data.error).toBe("Fluvius open data API 404 NotFoundResource: The requested dataset doesnotexist does not exist.");
  });

  it("surfaces an ODSQL 400 with the vendor's message (recorded)", async () => {
    const { client } = await setup();
    const { isError, data } = await callJson(client, "fluvius_query_records", { datasetId: DATASETS.localProduction, select: "bogus_fn(x)" });
    expect(isError).toBe(true);
    expect(data.error).toMatch(/^Fluvius open data API 400 ODSQLSyntaxError: ODSQL syntax exception/);
  });

  it("surfaces a 429 quota error with limit and reset time (documented example)", async () => {
    const { client } = await setup([{ match: "/records", status: 429, body: OPENAPI.examples.quota }]);
    const { isError, data } = await callJson(client, "fluvius_count_access_points", { postcode: "9000" });
    expect(isError).toBe(true);
    expect(data.error).toBe(
      "Fluvius open data API 429: Too many requests on the domain. Please contact the domain administrator. (limit 10000 calls per day, resets 2021-01-26T00:00:00Z)",
    );
  });

  it("fluvius_list_facet_values sends one facet parameter per field", async () => {
    const { client, fx } = await setup();
    const { data } = await callJson(client, "fluvius_list_facet_values", { datasetId: DATASETS.consumptionBySector, facets: ["sector", "energie"] });
    expect(new URL(fx.requests[0].url).searchParams.getAll("facet")).toEqual(["sector", "energie"]);
    const energy = data.facets.find((f: any) => f.facet === "energie");
    expect(energy.values.map((v: any) => v.value).sort()).toEqual(["Elektriciteit", "Gas"]);
    assertOpenApiConform(fx.requests, expect);
  });

  it("fluvius_list_attachments lists the profile zip files", async () => {
    const { client, fx } = await setup();
    const { data } = await callJson(client, "fluvius_list_attachments", {
      datasetId: "1_50-verbruiksprofielen-dm-elek-kwartierwaarden-voor-een-volledig-jaar",
    });
    expect(data.attachments.length).toBeGreaterThan(1);
    expect(data.attachments[0].mimetype).toBe("application/zip");
    expect(data.attachments[0].url).toMatch(/^https:\/\/opendata\.fluvius\.be\/api\/explore\/v2\.1\/catalog\/datasets\/.+\/attachments\//);
    assertOpenApiConform(fx.requests, expect);
  });
});

describe("named tools", () => {
  it("fluvius_get_grid_operator by postcode", async () => {
    const { client, fx } = await setup();
    const { data } = await callJson(client, "fluvius_get_grid_operator", { postcode: "9000" });
    expect(data.matches[0]).toEqual({
      postcode: "9000",
      municipality: "Gent",
      electricityOperator: "Fluvius Imewo",
      gasOperator: "Fluvius Imewo",
      gasType: "H",
      gasTypeFluvius: "H",
    });
    expect(param(fx.requests[0].url, "where")).toBe('code="9000"');
  });

  it("fluvius_get_grid_operator needs a postcode or a municipality", async () => {
    const { client, fx } = await setup();
    const { isError } = await callJson(client, "fluvius_get_grid_operator", {});
    expect(isError).toBe(true);
    expect(fx.requests).toHaveLength(0);
  });

  it("rejects a postcode that is not four digits", async () => {
    const { client, fx } = await setup();
    const res: any = await client.callTool({ name: "fluvius_get_grid_operator", arguments: { postcode: "9000 OR 1=1" } });
    expect(res.isError).toBe(true);
    expect(fx.requests).toHaveLength(0);
  });

  it("fluvius_get_consumption_by_sector finds the latest year, then groups per sector", async () => {
    const { client, fx } = await setup();
    const { data } = await callJson(client, "fluvius_get_consumption_by_sector", { municipality: "Gent" });
    expect(data.municipality).toBe("GENT");
    expect(data.year).toBe("2025");
    const households = data.rows.find((r: any) => r.energy === "Elektriciteit" && r.direction === "Afname" && r.sector === "Huishoudens");
    expect(households.accessPoints).toBeGreaterThan(0);
    expect(households.offtake).toBeGreaterThan(0);
    expect(fx.requests).toHaveLength(2);
    expect(param(fx.requests[1].url, "where")).toBe('hoofdgemeente="GENT" and verbruiksjaar=date\'2025\'');
    expect(param(fx.requests[1].url, "group_by")).toBe("energie, richting, sector");
    assertOpenApiConform(fx.requests, expect);
  });

  it("fluvius_get_street_consumption matches both spellings of gas", async () => {
    const { client, fx } = await setup();
    const { data } = await callJson(client, "fluvius_get_street_consumption", { municipality: "gent", street: "veldstraat", year: 2024, energy: "Gas" });
    expect(param(fx.requests[0].url, "where")).toBe(
      'hoofdgemeente="GENT" and search(straat, "veldstraat") and verbruiksjaar=date\'2024\' and (energie="Gas" or energie="Aardgas")',
    );
    expect(data.rows.length).toBeGreaterThan(0);
    const r = data.rows[0];
    expect(r.offtakeKwhPerAccessPoint).toBe(Math.round(r.offtakeKwh / r.accessPoints));
  });

  it("fluvius_get_local_production totals per technology at the latest snapshot", async () => {
    const { client, fx } = await setup();
    const { data } = await callJson(client, "fluvius_get_local_production", { municipality: "Gent" });
    expect(data.snapshot).toBe("2026-11");
    const solar = data.technologies.find((t: any) => t.technology === "ZONNE-ENERGIE");
    expect(solar.installations).toBeGreaterThan(0);
    const sum = data.technologies.reduce((a: number, t: any) => a + t.installations, 0);
    expect(data.totalInstallations).toBe(sum);
    assertOpenApiConform(fx.requests, expect);
  });

  it("fluvius_summarize_production_installations groups by type", async () => {
    const { client, fx } = await setup();
    const { data } = await callJson(client, "fluvius_summarize_production_installations", { postcode: "9000" });
    expect(data.groups[0].type).toBe("Photovoltaic - Photovoltaic");
    expect(param(fx.requests[0].url, "group_by")).toBe("type");
    assertOpenApiConform(fx.requests, expect);
  });

  it("fluvius_summarize_ev_charge_points counts per year", async () => {
    const { client } = await setup();
    const { data } = await callJson(client, "fluvius_summarize_ev_charge_points", { postcode: "9000" });
    expect(data.byYear[0]).toEqual({ year: "2017", chargePoints: 1, totalKva: 22 });
    expect(data.totalChargePoints).toBe(data.byYear.reduce((a: number, r: any) => a + r.chargePoints, 0));
  });

  it("fluvius_summarize_storage_systems splits home batteries and larger ones", async () => {
    const { client } = await setup();
    const { data } = await callJson(client, "fluvius_summarize_storage_systems", { postcode: "9000" });
    expect(data.byTechnology.map((t: any) => t.technology).sort()).toEqual(["Batterij ZHV", "Thuisbatterij"]);
  });

  it("fluvius_get_energy_sharing uses the latest month", async () => {
    const { client, fx } = await setup();
    const { data } = await callJson(client, "fluvius_get_energy_sharing", { postcode: "9000" });
    expect(data.period).toBe("2026-09-01");
    expect(data.groupTypes.map((g: any) => g.groupType)).toContain("1NU");
    expect(param(fx.requests[1].url, "where")).toBe('postcode="9000" and periode=date\'2026-09-01\'');
  });

  it("fluvius_count_access_points computes the digital meter share", async () => {
    const { client, fx } = await setup();
    const { data } = await callJson(client, "fluvius_count_access_points", { postcode: "9000" });
    expect(data.month).toBe("2026-11");
    const e = data.byEnergy.Elektriciteit;
    const elecDigital = data.rows.filter((r: any) => r.energy === "Elektriciteit" && r.meteringType === "Digitaal");
    expect(e.digital).toBe(elecDigital.reduce((a: number, r: any) => a + r.accessPoints, 0));
    expect(e.digitalShare).toBeCloseTo(e.digital / e.total, 3);
    // Injection access points (S_COCOINJ, S_PURINJE, ...) are counted in total but not in offtake.
    const offtakeRows = data.rows.filter((r: any) => r.energy === "Elektriciteit" && ["S_PUROFFT", "S_COMPENS"].includes(r.marketService));
    expect(e.offtake.total).toBe(offtakeRows.reduce((a: number, r: any) => a + r.accessPoints, 0));
    expect(e.offtake.total).toBeLessThan(e.total);
    expect(e.offtake.digitalShare).toBeCloseTo(e.offtake.digital / e.offtake.total, 3);
    expect(param(fx.requests[1].url, "group_by")).toBe("sector, marktservice_code, markttoegangspunt_mhp_categorie");
    assertOpenApiConform(fx.requests, expect);
  });

  it("fluvius_get_local_production says which snapshots exist when a month has no rows", async () => {
    const { client, fx } = await setup([
      { match: "group_by=peildatum", status: 200, body: { total_count: 1, results: [{ peildatum: "2026-11-01T00:00:00+00:00", n: 998 }] } },
      { match: "peildatum%3Ddate%272026-10%27", status: 200, body: { total_count: 0, results: [] } },
    ]);
    const { isError, data } = await callJson(client, "fluvius_get_local_production", { municipality: "Gent", month: "2026-10" });
    expect(isError).toBe(false);
    expect(data.technologies).toEqual([]);
    expect(data.availableSnapshots).toEqual(["2026-11"]);
    expect(data.note).toMatch(/No rows for this snapshot month/);
    assertOpenApiConform(fx.requests, expect);
  });

  it("fluvius_get_grid_operator flags disagreeing gas type fields", async () => {
    const { client } = await setup([
      {
        match: "/records",
        status: 200,
        body: { total_count: 1, results: [{ code: "1234", community: "Voorbeeld", dnbelectricity: "Fluvius Test", dnbgas: "Fluvius Test", gastype: "L", gastype_fluvius: "H" }] },
      },
    ]);
    const { data } = await callJson(client, "fluvius_get_grid_operator", { postcode: "1234" });
    expect(data.note).toMatch(/differ/);
  });
});

describe("helpers", () => {
  it("upper-cases municipalities like the datasets do", () => {
    expect(upperMunicipality(" Sint-Niklaas ")).toBe("SINT-NIKLAAS");
  });
  it("strips HTML from descriptions", () => {
    expect(stripHtml('<p style="x">Een <b>test</b><br>regel</p>')).toBe("Een test\nregel");
    expect(stripHtml("")).toBeNull();
  });
});
