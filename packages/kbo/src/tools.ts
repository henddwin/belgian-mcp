import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import {
  KboData,
  Language,
  Row,
  configFromEnv,
  formatEnterpriseNumber,
  formatEstablishmentNumber,
  isoDate,
  parseNumber,
} from "./client.js";

export const SERVER_INFO = { name: "belgian-mcp-kbo", version: "0.1.0" };

export const SOURCE_NAME = "KBO/BCE Open Data, FPS Economy (Crossroads Bank for Enterprises)";
export const PERSONAL_DATA_NOTE =
  "This entity is a natural person (sole trader). Its data is personal data: the Open Data licence forbids using it for direct marketing, and GDPR applies.";

export const INSTRUCTIONS =
  "Read-only lookups in a local copy of the official Belgian company register file (KBO/BCE Open Data). " +
  "The file holds ACTIVE enterprises and establishment units only, with no history: a number that is not found may be stopped, wrong, or newer than the snapshot. " +
  "It has no directors, no annual accounts and no VAT status. Every answer carries the source and the snapshot date; repeat both when you report facts to the user. " +
  "Data about natural persons (sole traders) may not be used for direct marketing. " +
  "Start with kbo_get_dataset_info to see how old the snapshot is. The first call that touches a file builds its index and can take a while.";

let shared: KboData | null = null;
export function sharedKboData(): KboData {
  if (!shared) shared = new KboData(configFromEnv());
  return shared;
}

export function createServer(kbo: KboData = sharedKboData()): McpServer {
  const server = new McpServer(SERVER_INFO, { instructions: INSTRUCTIONS });
  registerTools(server, kbo);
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
// Local files only: nothing leaves the machine, so openWorldHint is false.
const READ_ONLY = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false } as const;

const orNull = (s: string | undefined) => (s === undefined || s === "" ? null : s);

const numberArg = z
  .string()
  .min(9)
  .max(20)
  .describe("Enterprise number or VAT number in any usual notation: 0123.456.749, BE0123456749, 123456749.");
const languageArg = z
  .enum(["nl", "fr", "de", "en"])
  .optional()
  .describe("Language for code descriptions and addresses. Default: KBO_LANGUAGE (nl). The cookbook (2.2) says every code has Dutch and French, some have German, and none have English yet; a missing language falls back to Dutch.");

/** Source and snapshot date, required on every reuse by article 2.8 of the Open Data licence. */
function source(kbo: KboData) {
  const m = kbo.meta();
  return {
    name: SOURCE_NAME,
    snapshotDate: isoDate(m.SnapshotDate),
    extractNumber: orNull(m.ExtractNumber),
  };
}

function coded(kbo: KboData, category: string, code: string | undefined, lang: Language) {
  if (!code) return null;
  return { code, description: kbo.label(category, code, lang) };
}

function mapAddress(kbo: KboData, a: Row, lang: Language) {
  const fr = lang === "fr";
  const pick = (nl: string, f: string) => orNull(fr ? f || nl : nl || f);
  const street = pick(a.StreetNL, a.StreetFR);
  const municipality = pick(a.MunicipalityNL, a.MunicipalityFR);
  const country = pick(a.CountryNL, a.CountryFR);
  const line1 = [street, a.HouseNumber, a.Box ? `box ${a.Box}` : ""].filter(Boolean).join(" ");
  const line2 = [a.Zipcode, municipality].filter(Boolean).join(" ");
  return {
    type: coded(kbo, "TypeOfAddress", a.TypeOfAddress, lang),
    street,
    houseNumber: orNull(a.HouseNumber),
    box: orNull(a.Box),
    zipcode: orNull(a.Zipcode),
    municipality,
    // The country columns are empty for an address in Belgium (cookbook 2.6).
    country,
    inBelgium: country === null,
    extraAddressInfo: orNull(a.ExtraAddressInfo),
    dateStrikingOff: isoDate(a.DateStrikingOff),
    formatted: [line1, line2, country].filter(Boolean).join(", "),
  };
}

function mapDenominations(kbo: KboData, rows: Row[], lang: Language) {
  // Sorted by type code, so "name" (first entry) is type 001 = Naam/Dénomination in the FPS code tables,
  // ahead of 002 abbreviation, 003 commercial name and 004 branch name.
  // Within one type, the name in the requested language comes first. Language codes from the FPS code table
  // "Language": 1 French, 2 Dutch, 3 German, 4 English, 0 other.
  const wanted = { fr: "1", nl: "2", de: "3", en: "4" }[lang];
  const rank = (d: Row) => (d.Language === wanted ? 0 : 1);
  return [...rows]
    .sort(
      (a, b) =>
        a.TypeOfDenomination.localeCompare(b.TypeOfDenomination) || rank(a) - rank(b) || a.Language.localeCompare(b.Language),
    )
    .map((d) => ({
      name: d.Denomination,
      type: coded(kbo, "TypeOfDenomination", d.TypeOfDenomination, lang),
      language: coded(kbo, "Language", d.Language, lang),
    }));
}

function isNaturalPerson(kbo: KboData, typeCode: string): boolean {
  // Decided from the descriptions in code.csv, not from a hard-coded code value. The FPS Economy code table
  // "TypeOfEntities" describes code 1 as "Geregistreerde entiteit-natuurlijke persoon" / "Entité enregistrée
  // personne physique"; the wording in a real code.csv is unverified.
  const nl = kbo.label("TypeOfEnterprise", typeCode, "nl") ?? "";
  const fr = kbo.label("TypeOfEnterprise", typeCode, "fr") ?? "";
  return /natuurlijk/i.test(nl) || /physique/i.test(fr);
}

async function enterpriseSummary(kbo: KboData, key: number, lang: Language) {
  const row = (await kbo.rows("enterprise", key))[0];
  if (!row) return null;
  const denominations = mapDenominations(kbo, await kbo.rows("denomination", key), lang);
  const addresses = (await kbo.rows("address", key)).map((a) => mapAddress(kbo, a, lang));
  const natural = isNaturalPerson(kbo, row.TypeOfEnterprise);
  const digits = String(key).padStart(10, "0");
  return {
    enterpriseNumber: formatEnterpriseNumber(key),
    vatNotation: `BE${digits}`,
    name: denominations[0]?.name ?? null,
    status: coded(kbo, "Status", row.Status, lang),
    juridicalSituation: coded(kbo, "JuridicalSituation", row.JuridicalSituation, lang),
    typeOfEnterprise: coded(kbo, "TypeOfEnterprise", row.TypeOfEnterprise, lang),
    juridicalForm: coded(kbo, "JuridicalForm", row.JuridicalForm, lang),
    juridicalFormCAC: coded(kbo, "JuridicalForm", row.JuridicalFormCAC, lang),
    startDate: isoDate(row.StartDate),
    denominations,
    addresses,
    naturalPerson: natural,
    ...(natural ? { personalDataNote: PERSONAL_DATA_NOTE } : {}),
  };
}

async function establishmentSummary(kbo: KboData, key: number, lang: Language) {
  const row = (await kbo.rows("establishment", key))[0];
  if (!row) return null;
  const denominations = mapDenominations(kbo, await kbo.rows("denomination", key), lang);
  const addresses = (await kbo.rows("address", key)).map((a) => mapAddress(kbo, a, lang));
  return {
    establishmentNumber: formatEstablishmentNumber(key),
    enterpriseNumber: formatEnterpriseNumber(parseNumber(row.EnterpriseNumber).key),
    startDate: isoDate(row.StartDate),
    name: denominations[0]?.name ?? null,
    denominations,
    address: addresses[0] ?? null,
  };
}

async function activitiesOf(kbo: KboData, key: number, lang: Language, version: string, classification?: string) {
  const rows = await kbo.rows("activity", key);
  const versionsPresent = [...new Set(rows.map((r) => r.NaceVersion))].sort();
  const wanted = version === "latest" ? versionsPresent[versionsPresent.length - 1] : version;
  const items = rows
    .filter((r) => version === "all" || r.NaceVersion === wanted)
    .filter((r) => !classification || r.Classification.toLowerCase() === classification.toLowerCase())
    .map((r) => ({
      naceVersion: r.NaceVersion,
      naceCode: r.NaceCode,
      // Code table per version: Nace2003, Nace2008 or Nace2025 (cookbook 2.8).
      description: kbo.label(`Nace${r.NaceVersion}`, r.NaceCode, lang),
      classification: coded(kbo, "Classification", r.Classification, lang),
      activityGroup: coded(kbo, "ActivityGroup", r.ActivityGroup, lang),
    }))
    .sort(
      (a, b) =>
        b.naceVersion.localeCompare(a.naceVersion) ||
        (a.classification?.code ?? "").localeCompare(b.classification?.code ?? "") ||
        a.naceCode.localeCompare(b.naceCode),
    );
  return { versionsPresent, shownVersion: version === "all" ? "all" : wanted ?? null, items };
}

function contactsOf(kbo: KboData, rows: Row[], lang: Language) {
  return rows.map((c) => ({
    contactType: coded(kbo, "ContactType", c.ContactType, lang),
    entityContact: coded(kbo, "EntityContact", c.EntityContact, lang),
    value: c.Value,
  }));
}

const NOT_FOUND_NOTE =
  "Not in the Open Data file. The file holds active entities only and no history, so this number is stopped, never existed, or was registered after the snapshot date. Check the public search at https://kbopub.economie.fgov.be/kbopub/ to see which.";

type Kind = "enterprise" | "establishment" | "branch";
async function kindOf(kbo: KboData, key: number): Promise<Kind | null> {
  if (await kbo.has("enterprise", key)) return "enterprise";
  if (await kbo.has("establishment", key)) return "establishment";
  return null;
}

function requireNumber(input: string) {
  const n = parseNumber(input);
  if (!n.digits) throw new Error(`"${input}" is not a Belgian enterprise or establishment number: expected 10 digits (or 9 in the old notation), optionally with BE, dots or spaces.`);
  return n;
}

// ---------- tools ----------

export function registerTools(server: McpServer, kbo: KboData) {
  const lang = (l?: Language) => l ?? kbo.config.language;

  // 1. Dataset
  server.registerTool(
    "kbo_get_dataset_info",
    {
      title: "KBO Open Data snapshot in use",
      description:
        "Returns which KBO Open Data extract this server reads: snapshot date, age in days, extract number and type, the CSV files present with their size, and the licence conditions in short. Use first, to test the setup and to know how old the data is.",
      inputSchema: {},
      annotations: READ_ONLY,
    },
    async () => {
      try {
        if (!kbo.configured) kbo.path("meta"); // throws the setup message
        const meta = kbo.meta();
        const snapshot = isoDate(meta.SnapshotDate);
        const age = snapshot && /^\d{4}-\d{2}-\d{2}$/.test(snapshot) ? Math.floor((Date.now() - Date.parse(snapshot)) / 86_400_000) : null;
        const warnings: string[] = [];
        if (meta.ExtractType && !/full/i.test(meta.ExtractType)) {
          warnings.push(`meta.csv says ExtractType "${meta.ExtractType}". This server reads a full extract; update extracts (_insert/_delete files) are not applied.`);
        }
        if (age !== null && age > 35) warnings.push(`The snapshot is ${age} days old. FPS Economy publishes a new full file every day; download a recent one.`);
        return ok({
          source: source(kbo),
          snapshotAgeDays: age,
          meta,
          files: kbo.fileStatus(),
          defaultLanguage: kbo.config.language,
          scope: "Active enterprises, their active establishment units and branches of foreign entities. No stopped entities, no history, no directors, no annual accounts.",
          licence: {
            document: "https://economie.fgov.be/sites/default/files/Files/Entreprises/BCE/Licence-BCE-Open-Data-Conditions-d-utilisation.pdf",
            conditions: [
              "Free of charge; the licence lets the licensee share, modify and use the data (art. 1.2, 7).",
              "Mention the source and the update date of the data whenever it is reused (art. 2.8).",
              "Do not alter the data or distort its meaning (art. 2.7).",
              "Personal data, which includes all data about natural-person entities, may not be used for direct marketing (art. 2.2).",
              "Reuse only for the purpose mentioned at registration (art. 2.3); the current sign-up form has no purpose field, so keep a note of the purpose yourself.",
              "The operator is the GDPR controller for personal data in the file and must honour objection, access and rectification requests (art. 2.1).",
            ],
          },
          warnings,
        });
      } catch (e) {
        return fail(e);
      }
    },
  );

  // 2. One enterprise
  server.registerTool(
    "kbo_get_enterprise",
    {
      title: "Enterprise by number",
      description:
        "Returns one active enterprise by enterprise or VAT number: names, status, juridical situation, legal form, start date and registered address. `include` adds activities (NACE), contact data, establishment units and branches. Returns found=false when the number is not in the file (stopped, wrong or too new). Use for 'who is this company' and to check a customer or supplier.",
      inputSchema: {
        number: numberArg,
        include: z
          .array(z.enum(["activities", "contacts", "establishments", "branches"]))
          .optional()
          .describe("Extra parts to add. Activities are the latest NACE version only; establishments are capped at 50."),
        language: languageArg,
      },
      annotations: READ_ONLY,
    },
    async ({ number, include, language }) => {
      try {
        const n = requireNumber(number);
        const l = lang(language);
        const enterprise = await enterpriseSummary(kbo, n.key, l);
        if (!enterprise) {
          const kind = await kindOf(kbo, n.key);
          return ok({
            found: false,
            enterpriseNumber: formatEnterpriseNumber(n.key),
            checksumValid: n.checksumValid,
            note: kind === "establishment" ? "This is an establishment unit number. Use kbo_get_establishment." : NOT_FOUND_NOTE,
            source: source(kbo),
          });
        }
        const extra: Record<string, unknown> = {};
        const inc = new Set(include ?? []);
        if (inc.has("activities")) extra.activities = await activitiesOf(kbo, n.key, l, "latest");
        if (inc.has("contacts")) extra.contacts = contactsOf(kbo, await kbo.rows("contact", n.key), l);
        if (inc.has("establishments")) {
          const keys = await kbo.childrenOf("establishment", n.key);
          const items = [];
          for (const k of keys.slice(0, 50)) items.push(await establishmentSummary(kbo, k, l));
          extra.establishments = { total: keys.length, returned: items.length, items };
        }
        if (inc.has("branches")) extra.branches = await branchesOf(n.key, l);
        return ok({ found: true, checksumValid: n.checksumValid, enterprise, ...extra, source: source(kbo) });
      } catch (e) {
        return fail(e);
      }
    },
  );

  async function branchesOf(key: number, l: Language) {
    const ids = await kbo.childrenOf("branch", key);
    const items = [];
    for (const id of ids) {
      const row = (await kbo.rows("branch", id))[0];
      items.push({
        // The branch id is not an official number and cannot be used in other KBO products (cookbook 1.5.1).
        branchId: row?.Id ?? String(id),
        startDate: isoDate(row?.StartDate),
        denominations: mapDenominations(kbo, await kbo.rows("denomination", id), l),
        addresses: (await kbo.rows("address", id)).map((a) => mapAddress(kbo, a, l)),
      });
    }
    return items;
  }

  // 3. Validate a number
  server.registerTool(
    "kbo_validate_number",
    {
      title: "Validate an enterprise number",
      description:
        "Checks one number: is it 10 digits, is the mod-97 check digit right, and is it in the file as an active enterprise or establishment unit. Returns the normalised notations. Use before storing a number a user typed, or when a VAT number looks wrong.",
      inputSchema: { number: z.string().min(1).max(30).describe("The number as typed, any notation.") },
      annotations: READ_ONLY,
    },
    async ({ number }) => {
      try {
        const n = parseNumber(number);
        if (!n.digits) return ok({ input: number, wellFormed: false, checksumValid: false, found: false, note: "Expected 10 digits (or 9 in the old notation), optionally with BE, dots or spaces." });
        const kind = await kindOf(kbo, n.key);
        return ok({
          input: number,
          wellFormed: true,
          checksumValid: n.checksumValid,
          found: kind !== null,
          kind,
          digits: n.digits,
          enterpriseNotation: formatEnterpriseNumber(n.key),
          establishmentNotation: formatEstablishmentNumber(n.key),
          vatNotation: `BE${n.digits}`,
          note: kind
            ? "Being in the register does not prove that the enterprise is registered for VAT; the file has no VAT status."
            : n.checksumValid
              ? NOT_FOUND_NOTE
              : "The check digits are wrong. For an enterprise number this means it cannot exist and is probably a typing error. (That establishment unit numbers use the same check is not confirmed on an official source.)",
          source: source(kbo),
        });
      } catch (e) {
        return fail(e);
      }
    },
  );

  // 4. Batch check
  server.registerTool(
    "kbo_check_enterprises",
    {
      title: "Check a list of enterprise numbers",
      description:
        "Checks up to 500 enterprise or VAT numbers in one call and returns, per number: found or not, name, juridical situation, legal form, zip code and municipality, plus counts. Use to clean a customer or supplier list, for example 'which of these are no longer active'. Not found means stopped, wrong or too new; the file cannot tell which.",
      inputSchema: {
        numbers: z.array(z.string().min(1).max(30)).min(1).max(500).describe("Enterprise or VAT numbers, any notation."),
        language: languageArg,
      },
      annotations: READ_ONLY,
    },
    async ({ numbers, language }) => {
      try {
        const l = lang(language);
        const results = [];
        const counts = { total: numbers.length, found: 0, notFound: 0, invalid: 0 };
        for (const input of numbers) {
          const n = parseNumber(input);
          if (!n.digits) {
            counts.invalid++;
            results.push({ input, wellFormed: false, checksumValid: false, found: false });
            continue;
          }
          const row = (await kbo.rows("enterprise", n.key))[0];
          if (!row) {
            if (n.checksumValid) counts.notFound++;
            else counts.invalid++;
            results.push({ input, wellFormed: true, checksumValid: n.checksumValid, found: false, enterpriseNumber: formatEnterpriseNumber(n.key) });
            continue;
          }
          counts.found++;
          const names = mapDenominations(kbo, await kbo.rows("denomination", n.key), l);
          const addr = (await kbo.rows("address", n.key))[0];
          const a = addr ? mapAddress(kbo, addr, l) : null;
          results.push({
            input,
            wellFormed: true,
            checksumValid: n.checksumValid,
            found: true,
            enterpriseNumber: formatEnterpriseNumber(n.key),
            name: names[0]?.name ?? null,
            juridicalSituation: coded(kbo, "JuridicalSituation", row.JuridicalSituation, l),
            juridicalForm: coded(kbo, "JuridicalForm", row.JuridicalForm, l),
            zipcode: a?.zipcode ?? null,
            municipality: a?.municipality ?? null,
            naturalPerson: isNaturalPerson(kbo, row.TypeOfEnterprise),
          });
        }
        return ok({ counts, results, notFoundNote: NOT_FOUND_NOTE, source: source(kbo) });
      } catch (e) {
        return fail(e);
      }
    },
  );

  // 5. Search by name
  server.registerTool(
    "kbo_search_enterprises",
    {
      title: "Search enterprises by name",
      description:
        "Finds active enterprises by name. Searches legal names, commercial names and abbreviations of enterprises, establishment units and branches; every word of the query must occur in the name, accents and case are ignored. Optional zip code filter. Returns the enterprise number, name, the name that matched, legal form and address, best match first. Use when the user gives a company name instead of a number.",
      inputSchema: {
        name: z.string().min(2).max(200).describe("Name or part of it, for example 'bakkerij janssens'."),
        zipcode: z.string().min(4).max(10).optional().describe("Only results with an address in this zip code, for example 9000."),
        limit: z.number().int().min(1).max(50).optional().describe("Maximum results, default 10."),
        language: languageArg,
      },
      annotations: READ_ONLY,
    },
    async ({ name, zipcode, limit, language }) => {
      try {
        const l = lang(language);
        const max = limit ?? 10;
        const { hits, capped } = await kbo.searchNames(name, 2000);
        const seen = new Set<number>();
        const results = [];
        let examined = 0;
        for (const hit of hits) {
          if (results.length >= max) break;
          examined++;
          // A name can belong to an enterprise, an establishment unit or a branch.
          let enterpriseKey = hit.key;
          let matchedOn: Kind = "enterprise";
          let establishmentNumber: string | undefined;
          let unitAddress: ReturnType<typeof mapAddress> | null = null;
          if (!(await kbo.has("enterprise", hit.key))) {
            const est = (await kbo.rows("establishment", hit.key))[0];
            const br = est ? undefined : (await kbo.rows("branch", hit.key))[0];
            const parent = est ?? br;
            if (!parent) continue;
            matchedOn = est ? "establishment" : "branch";
            if (est) establishmentNumber = formatEstablishmentNumber(hit.key);
            enterpriseKey = parseNumber(parent.EnterpriseNumber).key;
            const ua = (await kbo.rows("address", hit.key))[0];
            unitAddress = ua ? mapAddress(kbo, ua, l) : null;
          }
          if (seen.has(enterpriseKey)) continue;
          const row = (await kbo.rows("enterprise", enterpriseKey))[0];
          if (!row) continue;
          const seat = (await kbo.rows("address", enterpriseKey))[0];
          const seatAddress = seat ? mapAddress(kbo, seat, l) : null;
          if (zipcode && seatAddress?.zipcode !== zipcode && unitAddress?.zipcode !== zipcode) continue;
          seen.add(enterpriseKey);
          const names = mapDenominations(kbo, await kbo.rows("denomination", enterpriseKey), l);
          const natural = isNaturalPerson(kbo, row.TypeOfEnterprise);
          results.push({
            enterpriseNumber: formatEnterpriseNumber(enterpriseKey),
            name: names[0]?.name ?? null,
            matchedName: hit.matched,
            matchedOn,
            ...(establishmentNumber ? { establishmentNumber } : {}),
            juridicalForm: coded(kbo, "JuridicalForm", row.JuridicalForm, l),
            juridicalSituation: coded(kbo, "JuridicalSituation", row.JuridicalSituation, l),
            address: (matchedOn === "enterprise" ? seatAddress : unitAddress ?? seatAddress)?.formatted ?? null,
            zipcode: (matchedOn === "enterprise" ? seatAddress : unitAddress ?? seatAddress)?.zipcode ?? null,
            naturalPerson: natural,
          });
        }
        const more = examined < hits.length || capped || hits.length === 2000;
        return ok({
          query: name,
          zipcode: zipcode ?? null,
          returned: results.length,
          moreMatchesExist: more,
          results,
          ...(more ? { note: "More names match than were returned. Add words or a zip code to narrow the search." } : {}),
          ...(results.some((r) => r.naturalPerson) ? { personalDataNote: "Results marked naturalPerson are personal data: not for direct marketing." } : {}),
          source: source(kbo),
        });
      } catch (e) {
        return fail(e);
      }
    },
  );

  // 6. Establishments of an enterprise
  server.registerTool(
    "kbo_list_establishments",
    {
      title: "Establishment units of an enterprise",
      description:
        "Lists the active establishment units (shops, offices, sites) of one enterprise: establishment number, start date, names and address, with the total count. Use for 'where is this company located' and for sole traders, whose only published address is that of their establishment units.",
      inputSchema: {
        number: numberArg,
        limit: z.number().int().min(1).max(200).optional().describe("Maximum units, default 50."),
        offset: z.number().int().min(0).optional().describe("Skip this many units, for paging."),
        language: languageArg,
      },
      annotations: READ_ONLY,
    },
    async ({ number, limit, offset, language }) => {
      try {
        const n = requireNumber(number);
        const l = lang(language);
        if (!(await kbo.has("enterprise", n.key))) {
          return ok({ found: false, enterpriseNumber: formatEnterpriseNumber(n.key), checksumValid: n.checksumValid, note: NOT_FOUND_NOTE, source: source(kbo) });
        }
        const keys = (await kbo.childrenOf("establishment", n.key)).sort((a, b) => a - b);
        const from = offset ?? 0;
        const page = keys.slice(from, from + (limit ?? 50));
        const items = [];
        for (const k of page) items.push(await establishmentSummary(kbo, k, l));
        return ok({
          found: true,
          enterpriseNumber: formatEnterpriseNumber(n.key),
          total: keys.length,
          offset: from,
          returned: items.length,
          establishments: items,
          source: source(kbo),
        });
      } catch (e) {
        return fail(e);
      }
    },
  );

  // 7. One establishment
  server.registerTool(
    "kbo_get_establishment",
    {
      title: "Establishment unit by number",
      description:
        "Returns one active establishment unit by its establishment number (10 digits, written like 9.999.999.999 in the file): names, address, start date, contact data, activities and the enterprise it belongs to. Use when a document shows an establishment number instead of an enterprise number.",
      inputSchema: {
        number: z.string().min(9).max(20).describe("Establishment unit number, in any notation (the file writes 9.999.999.999)."),
        language: languageArg,
      },
      annotations: READ_ONLY,
    },
    async ({ number, language }) => {
      try {
        const n = requireNumber(number);
        const l = lang(language);
        const establishment = await establishmentSummary(kbo, n.key, l);
        if (!establishment) {
          const isEnterprise = await kbo.has("enterprise", n.key);
          return ok({
            found: false,
            establishmentNumber: formatEstablishmentNumber(n.key),
            note: isEnterprise ? "This is an enterprise number. Use kbo_get_enterprise." : NOT_FOUND_NOTE,
            source: source(kbo),
          });
        }
        const parentKey = parseNumber(establishment.enterpriseNumber).key;
        const parent = await enterpriseSummary(kbo, parentKey, l);
        return ok({
          found: true,
          establishment,
          contacts: contactsOf(kbo, await kbo.rows("contact", n.key), l),
          activities: await activitiesOf(kbo, n.key, l, "latest"),
          enterprise: parent
            ? { enterpriseNumber: parent.enterpriseNumber, name: parent.name, juridicalForm: parent.juridicalForm, naturalPerson: parent.naturalPerson }
            : null,
          ...(parent?.naturalPerson ? { personalDataNote: PERSONAL_DATA_NOTE } : {}),
          source: source(kbo),
        });
      } catch (e) {
        return fail(e);
      }
    },
  );

  // 8. Activities
  server.registerTool(
    "kbo_list_activities",
    {
      title: "Activities (NACE codes) of an enterprise or establishment",
      description:
        "Lists the NACE-BEL activity codes registered for an enterprise or an establishment unit, each with its description, whether it is a main, secondary or auxiliary activity, and the activity group code with its description from code.csv. By default only the newest NACE version present is shown. Use for 'what does this company do' and for sector checks.",
      inputSchema: {
        number: z.string().min(9).max(20).describe("Enterprise number or establishment unit number."),
        naceVersion: z
          .enum(["latest", "2025", "2008", "2003", "all"])
          .optional()
          .describe("NACE-BEL version. Default 'latest' = the newest version this entity has codes in."),
        classification: z.string().max(10).optional().describe("Only this classification code, as listed by kbo_search_codes with category Classification."),
        language: languageArg,
      },
      annotations: READ_ONLY,
    },
    async ({ number, naceVersion, classification, language }) => {
      try {
        const n = requireNumber(number);
        const kind = await kindOf(kbo, n.key);
        if (!kind) return ok({ found: false, number: n.digits, checksumValid: n.checksumValid, note: NOT_FOUND_NOTE, source: source(kbo) });
        const result = await activitiesOf(kbo, n.key, lang(language), naceVersion ?? "latest", classification);
        return ok({
          found: true,
          kind,
          number: kind === "enterprise" ? formatEnterpriseNumber(n.key) : formatEstablishmentNumber(n.key),
          count: result.items.length,
          versionsPresent: result.versionsPresent,
          shownVersion: result.shownVersion,
          activities: result.items,
          ...(result.items.length === 0 && kind === "enterprise"
            ? { note: "No activities at enterprise level for this filter. Activities can also be registered per establishment unit: see kbo_list_establishments." }
            : {}),
          source: source(kbo),
        });
      } catch (e) {
        return fail(e);
      }
    },
  );

  // 9. Contact data
  server.registerTool(
    "kbo_list_contacts",
    {
      title: "Contact data of an enterprise or establishment",
      description:
        "Lists the contact data in the file for an enterprise or establishment unit: phone numbers, e-mail addresses and web addresses, each with its type. Returns an empty list when the file has none. Use to find a general contact point; never use it to build direct-marketing lists, which the licence forbids for personal data.",
      inputSchema: {
        number: z.string().min(9).max(20).describe("Enterprise number or establishment unit number."),
        language: languageArg,
      },
      annotations: READ_ONLY,
    },
    async ({ number, language }) => {
      try {
        const n = requireNumber(number);
        const kind = await kindOf(kbo, n.key);
        if (!kind) return ok({ found: false, number: n.digits, checksumValid: n.checksumValid, note: NOT_FOUND_NOTE, source: source(kbo) });
        const contacts = contactsOf(kbo, await kbo.rows("contact", n.key), lang(language));
        let natural = false;
        if (kind === "enterprise") {
          const row = (await kbo.rows("enterprise", n.key))[0];
          natural = isNaturalPerson(kbo, row.TypeOfEnterprise);
        } else {
          const est = (await kbo.rows("establishment", n.key))[0];
          const parent = (await kbo.rows("enterprise", parseNumber(est.EnterpriseNumber).key))[0];
          natural = parent ? isNaturalPerson(kbo, parent.TypeOfEnterprise) : false;
        }
        return ok({
          found: true,
          kind,
          number: kind === "enterprise" ? formatEnterpriseNumber(n.key) : formatEstablishmentNumber(n.key),
          count: contacts.length,
          contacts,
          ...(natural ? { personalDataNote: PERSONAL_DATA_NOTE } : {}),
          source: source(kbo),
        });
      } catch (e) {
        return fail(e);
      }
    },
  );

  // 10. Branches of a foreign entity
  server.registerTool(
    "kbo_list_branches",
    {
      title: "Belgian branches of a foreign entity",
      description:
        "Lists the Belgian branches of a foreign entity registered in KBO: branch id, start date, branch names and address. The branch id is internal to the Open Data file and is not an official number. Use when an enterprise turns out to be a foreign company and you need its Belgian address.",
      inputSchema: { number: numberArg, language: languageArg },
      annotations: READ_ONLY,
    },
    async ({ number, language }) => {
      try {
        const n = requireNumber(number);
        if (!(await kbo.has("enterprise", n.key))) {
          return ok({ found: false, enterpriseNumber: formatEnterpriseNumber(n.key), checksumValid: n.checksumValid, note: NOT_FOUND_NOTE, source: source(kbo) });
        }
        const branches = await branchesOf(n.key, lang(language));
        return ok({ found: true, enterpriseNumber: formatEnterpriseNumber(n.key), count: branches.length, branches, source: source(kbo) });
      } catch (e) {
        return fail(e);
      }
    },
  );

  // 11. Code tables
  server.registerTool(
    "kbo_search_codes",
    {
      title: "Look up KBO code tables",
      description:
        "Looks in the code tables shipped with the file (code.csv). Without a category it lists the categories with their size (legal forms, juridical situations, NACE versions, address types and so on). With a category it returns codes and descriptions, filtered by a code prefix or by words in the description. Use to explain a code, or to find the NACE code or legal form code for a word.",
      inputSchema: {
        category: z.string().max(40).optional().describe("Category name, for example JuridicalForm, JuridicalSituation, Nace2025, Nace2008, TypeOfAddress. Case does not matter."),
        codePrefix: z.string().max(10).optional().describe("Only codes that start with this, for example 56 for NACE division 56."),
        query: z.string().max(100).optional().describe("Words that must occur in the description (in the chosen language)."),
        limit: z.number().int().min(1).max(200).optional().describe("Maximum codes, default 50."),
        language: languageArg,
      },
      annotations: READ_ONLY,
    },
    async ({ category, codePrefix, query, limit, language }) => {
      try {
        const l = lang(language);
        const all = kbo.codes();
        if (!category) {
          return ok({
            categories: [...all.values()].map((c) => ({ category: c.category, codes: c.codes.size })),
            source: source(kbo),
          });
        }
        const cat = all.get(category.toLowerCase());
        if (!cat) {
          throw new Error(`Unknown category "${category}". Categories in this file: ${[...all.values()].map((c) => c.category).join(", ")}.`);
        }
        const words = (query ?? "").toLowerCase().split(/\s+/).filter(Boolean);
        const matches = [];
        for (const entry of cat.codes.values()) {
          if (codePrefix && !entry.code.startsWith(codePrefix)) continue;
          const description = kbo.label(cat.category, entry.code, l) ?? "";
          if (words.length && !words.every((w) => description.toLowerCase().includes(w))) continue;
          matches.push({ code: entry.code, description });
        }
        matches.sort((a, b) => a.code.localeCompare(b.code));
        const max = limit ?? 50;
        return ok({
          category: cat.category,
          total: matches.length,
          returned: Math.min(matches.length, max),
          truncated: matches.length > max,
          codes: matches.slice(0, max),
          source: source(kbo),
        });
      } catch (e) {
        return fail(e);
      }
    },
  );
}

export const TOOL_NAMES = [
  "kbo_get_dataset_info",
  "kbo_get_enterprise",
  "kbo_validate_number",
  "kbo_check_enterprises",
  "kbo_search_enterprises",
  "kbo_list_establishments",
  "kbo_get_establishment",
  "kbo_list_activities",
  "kbo_list_contacts",
  "kbo_list_branches",
  "kbo_search_codes",
];
