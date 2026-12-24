import { beforeAll, describe, expect, it } from "vitest";
import type { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { KboData } from "../src/client.js";
import { callJson, connect, makeKbo } from "./helpers.js";

let client: Client;
beforeAll(async () => {
  client = await connect(makeKbo());
});

describe("kbo_get_dataset_info", () => {
  it("returns the snapshot, files and licence", async () => {
    const { isError, data } = await callJson(client, "kbo_get_dataset_info");
    expect(isError).toBe(false);
    expect(data.source.snapshotDate).toBe("2026-12-01");
    expect(data.files.find((f: any) => f.file === "enterprise.csv").present).toBe(true);
    expect(data.licence.document).toMatch(/Licence-BCE-Open-Data/);
  });

  it("fails with the setup message when KBO_DATA_DIR is empty", async () => {
    const c = await connect(new KboData({ dataDir: "", language: "nl" }));
    const { isError, data } = await callJson(c, "kbo_get_dataset_info");
    expect(isError).toBe(true);
    expect(data.error).toMatch(/kbopub.economie.fgov.be\/kbo-open-data/);
  });
});

describe("kbo_get_enterprise", () => {
  it("returns names, codes with labels, address and requested parts", async () => {
    const { data } = await callJson(client, "kbo_get_enterprise", {
      number: "BE 0123.456.749",
      include: ["activities", "contacts", "establishments"],
    });
    expect(data.found).toBe(true);
    const e = data.enterprise;
    expect(e.enterpriseNumber).toBe("0123.456.749");
    expect(e.vatNotation).toBe("BE0123456749");
    expect(e.name).toBe("Voorbeeld Software");
    expect(e.juridicalForm).toEqual({ code: "610", description: "Besloten vennootschap" });
    expect(e.startDate).toBe("2011-03-15");
    expect(e.addresses[0].formatted).toBe("Voorbeeldstraat 12 box A, 9000 Gent");
    expect(e.addresses[0].inBelgium).toBe(true);
    expect(e.naturalPerson).toBe(false);
    expect(data.activities.shownVersion).toBe("2025");
    expect(data.activities.items.map((a: any) => a.naceCode)).toEqual(["62100", "62100"]);
    expect(data.contacts).toHaveLength(2);
    expect(data.establishments.total).toBe(2);
    expect(data.source.snapshotDate).toBe("2026-12-01");
  });

  it("uses French street and municipality names when asked", async () => {
    const { data } = await callJson(client, "kbo_get_enterprise", { number: "0123456749", language: "fr" });
    expect(data.enterprise.addresses[0].formatted).toBe("Rue de l'Exemple 12 box A, 9000 Gand");
    expect(data.enterprise.juridicalForm.description).toBe("Société à responsabilité limitée");
  });

  it("puts the legal name in the requested language first when there are several", async () => {
    const nl = await callJson(client, "kbo_get_enterprise", { number: "0100.000.169", language: "nl" });
    expect(nl.data.enterprise.name).toBe("Voorbeeldvennootschap Ster Gebroeders");
    const fr = await callJson(client, "kbo_get_enterprise", { number: "0100.000.169", language: "fr" });
    expect(fr.data.enterprise.name).toBe('Société Exemple "Étoile", Frères');
  });

  it("flags a natural person and its personal data", async () => {
    const { data } = await callJson(client, "kbo_get_enterprise", { number: "0100.000.268" });
    expect(data.enterprise.naturalPerson).toBe(true);
    expect(data.enterprise.personalDataNote).toMatch(/direct marketing/);
    expect(data.enterprise.addresses).toEqual([]);
    // Wording of the FPS Economy code table TypeOfEntities, code 1.
    expect(data.enterprise.typeOfEnterprise).toEqual({ code: "1", description: "Geregistreerde entiteit-natuurlijke persoon" });
  });

  it("does not flag a legal person, whose description also says 'entiteit'", async () => {
    const { data } = await callJson(client, "kbo_get_enterprise", { number: "0123.456.749", language: "fr" });
    expect(data.enterprise.typeOfEnterprise.description).toBe("Entité enregistrée personne morale");
    expect(data.enterprise.naturalPerson).toBe(false);
    expect(data.enterprise.personalDataNote).toBeUndefined();
  });

  it("says found=false for a number not in the file, and points to the establishment tool", async () => {
    let r = await callJson(client, "kbo_get_enterprise", { number: "0100.000.565" });
    expect(r.data.found).toBe(false);
    expect(r.data.note).toMatch(/active entities only/);
    r = await callJson(client, "kbo_get_enterprise", { number: "9.100.000.164" });
    expect(r.data.note).toMatch(/kbo_get_establishment/);
  });

  it("returns a tool error for something that is not a number", async () => {
    const r = await callJson(client, "kbo_get_enterprise", { number: "abcdefghijk" });
    expect(r.isError).toBe(true);
  });

  it("lists branches of a foreign entity", async () => {
    const { data } = await callJson(client, "kbo_get_enterprise", { number: "0100.000.466", include: ["branches"] });
    expect(data.enterprise.addresses[0].inBelgium).toBe(false);
    expect(data.branches[0].branchId).toBe("9.999.000.421");
  });
});

describe("kbo_validate_number", () => {
  it("separates typing errors from numbers that are not in the file", async () => {
    let { data } = await callJson(client, "kbo_validate_number", { number: "0123.456.748" });
    expect(data).toMatchObject({ wellFormed: true, checksumValid: false, found: false });
    ({ data } = await callJson(client, "kbo_validate_number", { number: "BE0123456749" }));
    expect(data).toMatchObject({ checksumValid: true, found: true, kind: "enterprise", vatNotation: "BE0123456749" });
    ({ data } = await callJson(client, "kbo_validate_number", { number: "9100000263" }));
    expect(data.kind).toBe("establishment");
    ({ data } = await callJson(client, "kbo_validate_number", { number: "12" }));
    expect(data.wellFormed).toBe(false);
  });
});

describe("kbo_check_enterprises", () => {
  it("checks a list and counts the outcomes", async () => {
    const { data } = await callJson(client, "kbo_check_enterprises", {
      numbers: ["0123.456.749", "BE0100000367", "0100.000.565", "0123.456.748", "x"],
    });
    expect(data.counts).toEqual({ total: 5, found: 2, notFound: 1, invalid: 2 });
    const bakery = data.results[1];
    expect(bakery.name).toBe("Bakkerij Voorbeeld");
    expect(bakery.juridicalSituation.description).toBe("Opening faillissement");
  });
});

describe("kbo_search_enterprises", () => {
  it("finds by legal name, commercial name of an establishment, and abbreviation", async () => {
    let { data } = await callJson(client, "kbo_search_enterprises", { name: "Societe Etoile" });
    expect(data.results[0].enterpriseNumber).toBe("0100.000.169");
    ({ data } = await callJson(client, "kbo_search_enterprises", { name: "fictieve korst" }));
    expect(data.results[0]).toMatchObject({ enterpriseNumber: "0100.000.268", matchedOn: "establishment", establishmentNumber: "9.100.000.362", naturalPerson: true });
    expect(data.personalDataNote).toBeDefined();
    ({ data } = await callJson(client, "kbo_search_enterprises", { name: "seef" }));
    expect(data.results[0].enterpriseNumber).toBe("0100.000.169");
  });

  it("returns one result per enterprise and filters on zip code", async () => {
    let { data } = await callJson(client, "kbo_search_enterprises", { name: "pixel" });
    expect(data.results.map((r: any) => r.enterpriseNumber)).toEqual(["0123.456.749"]);
    ({ data } = await callJson(client, "kbo_search_enterprises", { name: "bakkerij", zipcode: "2000" }));
    expect(data.results.map((r: any) => r.enterpriseNumber)).toEqual(["0100.000.367"]);
  });
});

describe("establishments", () => {
  it("lists the units of an enterprise with paging", async () => {
    const { data } = await callJson(client, "kbo_list_establishments", { number: "0123456749", limit: 1, offset: 1 });
    expect(data.total).toBe(2);
    expect(data.establishments[0]).toMatchObject({ establishmentNumber: "9.100.000.263", name: "Pixel Shop Gent", startDate: "2019-06-01" });
    expect(data.establishments[0].address.zipcode).toBe("9050");
  });

  it("returns one unit with its contacts, activities and parent", async () => {
    const { data } = await callJson(client, "kbo_get_establishment", { number: "9.100.000.362" });
    expect(data.found).toBe(true);
    expect(data.enterprise.enterpriseNumber).toBe("0100.000.268");
    expect(data.activities.items[0].description).toBe("Ambachtelijke vervaardiging van brood en van vers banketbakkerswerk");
    expect(data.personalDataNote).toBeDefined();
  });
});

describe("kbo_list_activities", () => {
  it("shows the latest NACE version by default, all on request, filtered by classification", async () => {
    let { data } = await callJson(client, "kbo_list_activities", { number: "0123.456.749" });
    expect(data.versionsPresent).toEqual(["2008", "2025"]);
    expect(data.activities.every((a: any) => a.naceVersion === "2025")).toBe(true);
    ({ data } = await callJson(client, "kbo_list_activities", { number: "0123.456.749", naceVersion: "all" }));
    expect(data.count).toBe(3);
    ({ data } = await callJson(client, "kbo_list_activities", { number: "0100.000.367", classification: "SECO" }));
    expect(data.activities).toHaveLength(1);
    expect(data.activities[0]).toMatchObject({ naceCode: "47240", classification: { code: "SECO", description: "Nevenactiviteit" } });
  });
});

describe("kbo_list_contacts", () => {
  it("lists contact data with type labels", async () => {
    const { data } = await callJson(client, "kbo_list_contacts", { number: "0123.456.749" });
    expect(data.count).toBe(2);
    expect(data.contacts.map((c: any) => c.contactType.description).sort()).toEqual(["E-mail", "Webadres"]);
    const sole = await callJson(client, "kbo_list_contacts", { number: "0100.000.268" });
    expect(sole.data.personalDataNote).toBeDefined();
  });
});

describe("kbo_list_branches", () => {
  it("lists Belgian branches of a foreign entity", async () => {
    const { data } = await callJson(client, "kbo_list_branches", { number: "0100.000.466" });
    expect(data.count).toBe(1);
    expect(data.branches[0].denominations[0].name).toBe("Sample Trading Belgian Branch");
    expect(data.branches[0].addresses[0].municipality).toBe("Elsene");
  });
});

describe("kbo_search_codes", () => {
  it("lists categories and searches inside one", async () => {
    let { data } = await callJson(client, "kbo_search_codes", {});
    expect(data.categories.map((c: any) => c.category)).toContain("Nace2025");
    ({ data } = await callJson(client, "kbo_search_codes", { category: "nace2025", query: "brood" }));
    expect(data.codes.map((c: any) => c.code)).toEqual(["10712", "47240"]);
    ({ data } = await callJson(client, "kbo_search_codes", { category: "Nace2025", codePrefix: "62" }));
    expect(data.codes).toEqual([{ code: "62100", description: "Computerprogrammering" }]);
    const bad = await callJson(client, "kbo_search_codes", { category: "Nope" });
    expect(bad.isError).toBe(true);
  });
});
