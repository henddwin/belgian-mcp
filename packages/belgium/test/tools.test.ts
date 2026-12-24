import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { callJson, connect, fixture, FIXTURES } from "./helpers.js";
import { TOOL_NAMES } from "../src/tools.js";
import { loadCatalogue } from "../src/catalogue.js";

const sample = loadCatalogue(join(FIXTURES, "catalogue.sample.json"));

describe("MCP tools", () => {
  it("registers every tool with read-only, closed-world annotations", async () => {
    const client = await connect(sample);
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual([...TOOL_NAMES].sort());
    for (const t of tools) {
      expect(t.annotations).toMatchObject({ readOnlyHint: true, destructiveHint: false, openWorldHint: false });
      expect(t.description!.startsWith("Writes:")).toBe(false);
    }
  });

  it("validates numbers through the tools", async () => {
    const client = await connect(sample);
    expect((await callJson(client, "belgium_validate_kbo_number", { number: "0123.456.749" })).data.valid).toBe(true);
    expect((await callJson(client, "belgium_validate_vat_number", { vat_number: "BE0123456749" })).data.vatNumber).toBe("BE0123456749");
    expect((await callJson(client, "belgium_generate_ogm", { base: "0108068171" })).data.formatted).toBe("+++010/8068/17183+++");
    expect((await callJson(client, "belgium_validate_ogm", { communication: "+++010/8068/17184+++" })).data.valid).toBe(false);
    const iban = await callJson(client, "belgium_validate_iban", { iban: "BE71096123456769" });
    expect(iban.data.bank.bic).toBe("GKCCBEBB");
    expect(iban.data.bankListVersion).toBe("11/12/2026");
  });

  it("looks banks up by code, BIC or name and insists on one", async () => {
    const client = await connect(sample);
    expect((await callJson(client, "belgium_get_bank", { code: "096" })).data.banks[0].nameNl).toBe("BELFIUS BANK");
    expect((await callJson(client, "belgium_get_bank", { bic: "GKCCBEBB" })).data.total).toBeGreaterThan(10);
    expect((await callJson(client, "belgium_get_bank", { name: "belfius" })).data.total).toBeGreaterThan(10);
    const both = await callJson(client, "belgium_get_bank", { code: "096", name: "x" });
    expect(both.isError).toBe(true);
  });

  it("never echoes a national register number", async () => {
    const client = await connect(sample);
    const r = await callJson(client, "belgium_validate_national_number", { number: "42012205181" });
    expect(r.data).toMatchObject({ valid: true, birthDate: "1942-01-22" });
    expect(r.text).not.toContain("42012205181");
    expect(r.text).not.toContain("051");
  });

  it("parses CODA and reports a non-CODA input as an error", async () => {
    const client = await connect(sample);
    const r = await callJson(client, "belgium_parse_coda", { coda: fixture("synthetic-statement.cod"), include_information: false });
    expect(r.isError).toBe(false);
    expect(r.data.statements[0].movements).toHaveLength(2);
    expect(r.data.statements[0].movements[0].information).toEqual([]);
    const bad = await callJson(client, "belgium_parse_coda", { coda: "not a coda file" });
    expect(bad.isError).toBe(true);
    expect(bad.data.error).toMatch(/Not a valid CODA file/);
  });

  it("lists holidays and postcodes", async () => {
    const client = await connect(sample);
    expect((await callJson(client, "belgium_list_public_holidays", { year: 2026 })).data.holidays[1].date).toBe("2026-04-06");
    expect((await callJson(client, "belgium_get_postcode", { postcode: "9000" })).data.places[0].region).toBe("Flemish Region");
    expect((await callJson(client, "belgium_search_postcodes", { name: "Zwijndrecht" })).data.places[0].postcode).toBe("2070");
  });

  it("searches and reads the catalogue", async () => {
    const client = await connect(sample);
    const s = await callJson(client, "belgium_search_software", { query: "accounting" });
    expect(s.data.results.map((e: any) => e.slug)).toEqual(["yuki"]);
    expect(s.data.results[0].install).toMatch(/npm run build/);
    const g = await callJson(client, "belgium_search_software", { query: "invoic", status: "guide" });
    expect(g.data.results.map((e: any) => e.slug)).toEqual(["peppol"]);
    const t = await callJson(client, "belgium_get_software", { slug: "teamleader" });
    expect(t.data).toMatchObject({ status: "server", npmPackage: "@belgian-mcp/teamleader", readOnlyTools: 1, writeTools: 1 });
    expect(t.data.tools).toHaveLength(2);
    const missing = await callJson(client, "belgium_get_software", { slug: "nope" });
    expect(missing.isError).toBe(true);
  });

  it("ships a catalogue snapshot that loads", () => {
    const cat = loadCatalogue();
    expect(cat.entries.length).toBeGreaterThan(0);
    expect(() => loadCatalogue(join(FIXTURES, "missing.json"))).toThrow(/not found/);
    expect(JSON.parse(readFileSync(join(FIXTURES, "catalogue.sample.json"), "utf8")).entries).toHaveLength(3);
  });
});
