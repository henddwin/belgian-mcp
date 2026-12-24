import { describe, expect, it } from "vitest";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { KboData, KboError, configFromEnv, formatEnterpriseNumber, formatEstablishmentNumber, isoDate, normalizeName, parseCsv, parseNumber } from "../src/client.js";
import { makeKbo } from "./helpers.js";

describe("numbers", () => {
  it("parses the usual notations and checks mod 97", () => {
    for (const s of ["0123.456.749", "BE0123456749", "be 0123 456 749", "123456749"]) {
      const n = parseNumber(s);
      expect(n.digits).toBe("0123456749");
      expect(n.checksumValid).toBe(true);
    }
    expect(parseNumber("0123.456.748").checksumValid).toBe(false);
    expect(parseNumber("12345").digits).toBeNull();
    expect(parseNumber("BE01234567AB").digits).toBeNull();
  });

  it("formats both notations of the files", () => {
    expect(formatEnterpriseNumber(123456749)).toBe("0123.456.749");
    expect(formatEstablishmentNumber(9100000164)).toBe("9.100.000.164");
  });

  it("converts dd-mm-yyyy to ISO", () => {
    expect(isoDate("15-03-2011")).toBe("2011-03-15");
    expect(isoDate("")).toBeNull();
  });
});

describe("CSV", () => {
  it("handles quotes, doubled quotes, commas in text and empty values", () => {
    expect(parseCsv('"a","b ""c"", d",,"e"\r\n"f"\n')).toEqual([["a", 'b "c", d', "", "e"], ["f"]]);
  });

  it("normalises names without accents or punctuation", () => {
    expect(normalizeName('Société Exemple "Étoile", Frères')).toBe("societe exemple etoile freres");
  });
});

describe("KboData on the synthetic extract", () => {
  it("reads meta.csv", () => {
    expect(makeKbo().meta()).toMatchObject({ SnapshotDate: "01-12-2026", ExtractType: "full", Version: "R018.00" });
  });

  it("finds all rows of an entity, also when its rows are not next to each other", async () => {
    const kbo = makeKbo();
    const rows = await kbo.rows("contact", 123456749);
    expect(rows.map((r) => r.ContactType).sort()).toEqual(["EMAIL", "WEB"]);
    expect(await kbo.rows("contact", 999)).toEqual([]);
  });

  it("links establishment units and branches to their enterprise", async () => {
    const kbo = makeKbo();
    expect((await kbo.childrenOf("establishment", 123456749)).sort()).toEqual([9100000164, 9100000263]);
    expect(await kbo.childrenOf("branch", 100000466)).toEqual([9999000421]);
  });

  it("labels codes in the requested language and falls back to Dutch", () => {
    const kbo = makeKbo();
    expect(kbo.label("JuridicalForm", "610", "fr")).toBe("Société à responsabilité limitée");
    expect(kbo.label("JuridicalForm", "014", "de")).toBe("Naamloze vennootschap");
    expect(kbo.label("nace2025", "62100", "nl")).toBe("Computerprogrammering");
  });

  it("searches names with all words, ignoring accents", async () => {
    const kbo = makeKbo();
    const { hits } = await kbo.searchNames("etoile societe");
    expect(hits.map((h) => h.key)).toEqual([100000169]);
    const pixel = await kbo.searchNames("pixel");
    expect(pixel.hits.map((h) => h.key).sort()).toEqual([123456749, 9100000263]);
  });

  it("explains a missing data folder and a missing file", () => {
    expect(() => new KboData({ dataDir: "", language: "nl" }).meta()).toThrow(/KBO_DATA_DIR is not set/);
    const empty = mkdtempSync(join(tmpdir(), "kbo-"));
    expect(() => new KboData({ dataDir: empty, language: "nl" }).meta()).toThrow(/meta.csv was not found/);
  });

  it("refuses a file whose columns do not match the cookbook", async () => {
    const dir = mkdtempSync(join(tmpdir(), "kbo-"));
    writeFileSync(join(dir, "enterprise.csv"), '"EnterpriseNumber","Status"\n"0123.456.749","AC"\n');
    await expect(new KboData({ dataDir: dir, language: "nl" }).rows("enterprise", 123456749)).rejects.toThrow(KboError);
  });

  it("validates KBO_LANGUAGE", () => {
    expect(configFromEnv({ KBO_DATA_DIR: " /x ", KBO_LANGUAGE: "FR" })).toEqual({ dataDir: "/x", language: "fr" });
    expect(() => configFromEnv({ KBO_LANGUAGE: "es" })).toThrow(/KBO_LANGUAGE/);
  });
});

describe("records with a line break inside a quoted field", () => {
  it("keeps the record whole and indexes the rows after it", async () => {
    const dir = mkdtempSync(join(tmpdir(), "kbo-nl-"));
    writeFileSync(
      join(dir, "denomination.csv"),
      '"EntityNumber","Language","TypeOfDenomination","Denomination"\n' +
        '"0100.000.169","2","001","Eerste\nregel"\n' +
        '"0100.000.268","2","001","Tweede"\n',
    );
    const kbo = new KboData({ dataDir: dir, language: "nl" });
    const first = await kbo.rows("denomination", 100000169);
    expect(first.map((r) => r.Denomination)).toEqual(["Eerste\nregel"]);
    const second = await kbo.rows("denomination", 100000268);
    expect(second.map((r) => r.Denomination)).toEqual(["Tweede"]);
    kbo.close();
  });
});
