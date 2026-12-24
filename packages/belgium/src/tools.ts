import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import {
  BANK_LIST_VERSION,
  POSTCODE_LIST_SOURCE,
  SOURCES,
  bankByCode,
  banksByBic,
  checkBelgianIban,
  checkKboNumber,
  checkNationalNumber,
  checkOgm,
  checkVatNumber,
  generateOgm,
  placesByPostcode,
  publicHolidays,
  searchBanks,
  searchPlaces,
} from "./client.js";
import { CODA_STANDARD, CodaError, parseCoda } from "./coda.js";
import { Catalogue, describeEntry, loadCatalogue, searchCatalogue } from "./catalogue.js";

export const SERVER_INFO = { name: "belgian-mcp-belgium", version: "0.1.0" };

export const INSTRUCTIONS =
  "Keyless Belgian reference tools. Everything runs locally: no upstream API, no account, nothing is stored. " +
  "Use them to check enterprise, VAT, IBAN and OGM numbers before you rely on them, to read CODA bank statements, " +
  "to list public holidays and to place a postcode in its province and region. A valid checksum only means a number " +
  "is well formed, not that it is assigned or active; use the KBO server or guide to look a company up. " +
  "belgium_search_software finds the right server or guide in the Belgian MCP library for a piece of software.";

let catalogue: Catalogue | null = null;
function sharedCatalogue(): Catalogue {
  if (!catalogue) catalogue = loadCatalogue();
  return catalogue;
}

export function createServer(cat?: Catalogue): McpServer {
  const server = new McpServer(SERVER_INFO, { instructions: INSTRUCTIONS });
  registerTools(server, () => cat ?? sharedCatalogue());
  return server;
}

function ok(data: unknown) {
  return { content: [{ type: "text" as const, text: JSON.stringify(data, null, 1) }] };
}
function fail(e: unknown) {
  const message = e instanceof Error ? e.message : String(e);
  return { content: [{ type: "text" as const, text: JSON.stringify({ error: message }) }], isError: true };
}
const LOCAL = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false } as const;

/** Max CODA text accepted in one call (about 23,000 records of 128 characters). */
export const MAX_CODA_CHARS = 3_000_000;

export function registerTools(server: McpServer, getCatalogue: () => Catalogue) {
  server.registerTool(
    "belgium_validate_kbo_number",
    {
      title: "Validate a KBO/BCE number",
      description:
        "Checks a Belgian enterprise number (starts with 0 or 1) or establishment unit number (starts with 2 to 8): " +
        "length, first digit and the mod-97 check digits. Returns valid, kind, the official notation " +
        "(0123.456.749 or 2.123.456.789) and, for an enterprise, the matching VAT number. Dots, spaces and a BE prefix are ignored. " +
        "It does not tell you whether the number is assigned or active.",
      inputSchema: { number: z.string().min(1).max(40).describe("Enterprise or establishment unit number, any notation") },
      annotations: LOCAL,
    },
    async ({ number }) => ok({ ...checkKboNumber(number), sources: [SOURCES.kboRanges, SOURCES.kboNotation] }),
  );

  server.registerTool(
    "belgium_validate_vat_number",
    {
      title: "Validate a Belgian VAT number",
      description:
        "Checks a Belgian VAT number (BE + the 10-digit enterprise number) and returns it normalised (BE0123456749), " +
        "with the enterprise number in KBO notation. Use before putting a VAT number on an invoice or matching customers " +
        "across systems. It checks the format and checksum only, not whether the company is VAT-registered (that is VIES).",
      inputSchema: { vat_number: z.string().min(1).max(40).describe("VAT number, e.g. BE 0123.456.749 or 0123456749") },
      annotations: LOCAL,
    },
    async ({ vat_number }) => ok(checkVatNumber(vat_number)),
  );

  server.registerTool(
    "belgium_generate_ogm",
    {
      title: "Generate an OGM/VCS structured communication",
      description:
        "Builds a Belgian structured communication (OGM/VCS, +++123/4567/89012+++) from a base of 1 to 10 digits, " +
        "usually an invoice or customer number. The base is left-padded with zeros to 10 digits and the two mod-97 " +
        "check digits are added (97 when the remainder is 0), per Febelfin. Returns the 12 digits and the +++ notation.",
      inputSchema: { base: z.string().min(1).max(10).describe("1 to 10 digits, e.g. an invoice number without letters") },
      annotations: LOCAL,
    },
    async ({ base }) => ok({ ...generateOgm(base), source: SOURCES.ogm }),
  );

  server.registerTool(
    "belgium_validate_ogm",
    {
      title: "Validate an OGM/VCS structured communication",
      description:
        "Checks a Belgian structured communication (+++123/4567/89012+++ or 12 digits): length and mod-97 check digits. " +
        "Returns valid, the 12 digits and the +++ notation. Use on a payment reference from an invoice or a bank line.",
      inputSchema: { communication: z.string().min(1).max(40).describe("Structured communication, any notation") },
      annotations: LOCAL,
    },
    async ({ communication }) => ok({ ...checkOgm(communication), source: SOURCES.ogm }),
  );

  server.registerTool(
    "belgium_validate_iban",
    {
      title: "Validate a Belgian IBAN",
      description:
        "Checks a Belgian IBAN (BE + 14 digits): the ISO 13616 check digits and the Belgian account check digits, and " +
        "reads the 3-digit bank code to give the bank's BIC and name from the National Bank of Belgium list. " +
        "Use before paying a new supplier or to fill in a missing BIC. It cannot tell whether the account exists.",
      inputSchema: { iban: z.string().min(1).max(50).describe("IBAN, with or without spaces, e.g. BE68 5390 0754 7034") },
      annotations: LOCAL,
    },
    async ({ iban }) => ok({ ...checkBelgianIban(iban), bankListVersion: BANK_LIST_VERSION, sources: [SOURCES.iban, SOURCES.bankCodes] }),
  );

  server.registerTool(
    "belgium_get_bank",
    {
      title: "Look up a Belgian bank",
      description:
        "Finds Belgian banks in the National Bank of Belgium list of bank identification codes: by 3-digit bank code " +
        "(the 5th to 7th character of a Belgian IBAN), by BIC, or by name. Returns code, BIC and the Dutch and French name. " +
        "Give exactly one of code, bic or name.",
      inputSchema: {
        code: z.string().regex(/^\d{3}$/, "Three digits").optional().describe("Bank code, e.g. 539"),
        bic: z.string().min(8).max(11).optional().describe("BIC, 8 or 11 characters"),
        name: z.string().min(2).max(80).optional().describe("Part of the bank name, e.g. Belfius"),
      },
      annotations: LOCAL,
    },
    async ({ code, bic, name }) => {
      const given = [code, bic, name].filter((v) => v !== undefined).length;
      if (given !== 1) return fail(new Error("Give exactly one of code, bic or name."));
      let banks;
      if (code) banks = bankByCode(code) ? [bankByCode(code)!] : [];
      else if (bic) banks = banksByBic(bic);
      else banks = searchBanks(name!);
      return ok({
        banks: banks.slice(0, 100),
        total: banks.length,
        truncated: banks.length > 100,
        note: banks.length === 0 ? "Not in the list: the code may be free (not allocated) or the BIC not Belgian." : null,
        bankListVersion: BANK_LIST_VERSION,
        source: SOURCES.bankCodes,
      });
    },
  );

  server.registerTool(
    "belgium_parse_coda",
    {
      title: "Parse a CODA bank statement",
      description:
        "Reads a Belgian CODA file (coded statement of account, Febelfin standard 2.6/2.7) passed as text and returns JSON " +
        "per statement: account and currency, old and new balance, every movement (amount signed, dates, transaction code " +
        "with family, counterparty name, account and BIC, communication with the OGM checked) with its information records, " +
        "free communications, and checks against the trailer (record count, debit and credit totals, balance). " +
        "Use it to reconcile bank lines with open invoices. The file is not stored.",
      inputSchema: {
        coda: z.string().min(1).max(MAX_CODA_CHARS).describe("Full text of the .cod/.coda file, one 128-character record per line"),
        include_information: z.boolean().default(true).describe("Include the type 3 information records per movement"),
      },
      annotations: LOCAL,
    },
    async ({ coda, include_information }) => {
      try {
        const res = parseCoda(coda);
        if (!include_information) for (const s of res.statements) for (const m of s.movements) m.information = [];
        return ok({ ...res, standard: CODA_STANDARD });
      } catch (e) {
        if (e instanceof CodaError) return fail(new Error(`Not a valid CODA file: ${e.message}`));
        return fail(e);
      }
    },
  );

  server.registerTool(
    "belgium_list_public_holidays",
    {
      title: "Belgian public holidays",
      description:
        "The ten legal public holidays in Belgium for a year, with date, weekday and Dutch, French and English names. " +
        "Easter Monday, Ascension Day and Whit Monday are computed from Easter. fallsOnSunday marks holidays that employers " +
        "must replace with another day. Regional or community holidays and sector days are not included.",
      inputSchema: { year: z.number().int().min(2000).max(2100).describe("Year, e.g. 2027") },
      annotations: LOCAL,
    },
    async ({ year }) =>
      ok({
        year,
        holidays: publicHolidays(year),
        note: "If a holiday falls on a Sunday or a usual day of inactivity, the employer sets a replacement day.",
        source: SOURCES.holidays,
      }),
  );

  server.registerTool(
    "belgium_validate_national_number",
    {
      title: "Validate a national register number",
      description:
        "Checks a Belgian national register number (rijksregisternummer) or bis number: 11 digits and the mod-97 check " +
        "digits for a birth year before or after 2000. Returns valid, type, and the birth date, century and sex as encoded in the number. " +
        "Those encoded values are not authoritative (the CBSS says the birth date cannot be derived from the number); use them as hints only. " +
        "The number itself is never echoed back, stored or logged. Only use it when the user has a lawful reason to process it.",
      inputSchema: { number: z.string().min(1).max(30).describe("National register or bis number, any notation") },
      annotations: LOCAL,
    },
    async ({ number }) => ok({ ...checkNationalNumber(number), sources: [SOURCES.nationalNumber, SOURCES.bisNumber] }),
  );

  server.registerTool(
    "belgium_get_postcode",
    {
      title: "Postcode to place, province and region",
      description:
        "Looks up a 4-digit Belgian postcode in the bpost list: every place that uses it, the municipality, the province " +
        "and the region (Flemish, Walloon or Brussels-Capital). Use to check an address or to route by region. " +
        "Places carry their local name as bpost lists them; province names are given in English and Dutch.",
      inputSchema: { postcode: z.string().regex(/^\d{4}$/, "Four digits").describe("Postcode, e.g. 9000") },
      annotations: LOCAL,
    },
    async ({ postcode }) => {
      const places = placesByPostcode(postcode);
      return ok({
        postcode,
        found: places.length > 0,
        places,
        note: places.length === 0 ? "Not in the bpost list." : null,
        listSource: POSTCODE_LIST_SOURCE,
        sources: [SOURCES.postcodes, SOURCES.provinces],
      });
    },
  );

  server.registerTool(
    "belgium_search_postcodes",
    {
      title: "Find postcodes by place name",
      description:
        "Finds Belgian postcodes by place or municipality name (accents and case ignored), with province and region. " +
        "Use when an address has a town but no postcode, or to see all postcodes of a municipality.",
      inputSchema: {
        name: z.string().min(2).max(80).describe("Place or municipality name, e.g. Gent or Liège"),
        limit: z.number().int().min(1).max(200).default(50),
      },
      annotations: LOCAL,
    },
    async ({ name, limit }) => {
      const places = searchPlaces(name);
      return ok({ places: places.slice(0, limit), total: places.length, truncated: places.length > limit, listSource: POSTCODE_LIST_SOURCE });
    },
  );

  server.registerTool(
    "belgium_search_software",
    {
      title: "Search the Belgian MCP library",
      description:
        "Searches the directory of MCP servers for software Belgian businesses use, by software name, category or task, " +
        "e.g. 'accounting', 'Peppol', 'Yuki'. Covers official vendor servers, community servers, the servers in this " +
        "library (with their hosted URL on mcp.vandam.ai) and guides for software without a server. Returns status " +
        "(official, server, community or guide), endpoint or install command, auth method and docs; official servers rank " +
        "first. Use it to decide which server to connect. The list is a snapshot taken when this server was built.",
      inputSchema: {
        query: z.string().min(1).max(120).describe("Software name, category or task"),
        status: z.enum(["official", "server", "community", "guide"]).optional().describe("Only one kind of entry"),
        limit: z.number().int().min(1).max(50).default(10),
      },
      annotations: LOCAL,
    },
    async ({ query, status, limit }) => {
      try {
        const cat = getCatalogue();
        const hits = searchCatalogue(cat, query, status);
        return ok({
          results: hits.slice(0, limit).map((e) => describeEntry(e)),
          total: hits.length,
          catalogueSnapshot: cat.generatedAt,
          catalogueEntries: cat.entries.length,
        });
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    "belgium_get_software",
    {
      title: "Get one library entry",
      description:
        "One entry of the Belgian MCP library by slug (e.g. yuki, teamleader, peppol), with its full tool list when it is " +
        "a server. Use after belgium_search_software to see exactly what a server can do and whether it can write.",
      inputSchema: { slug: z.string().regex(/^[a-z0-9-]+$/, "Lower-case slug").describe("Entry slug") },
      annotations: LOCAL,
    },
    async ({ slug }) => {
      try {
        const cat = getCatalogue();
        const all = cat.entries.filter((x) => x.slug === slug);
        if (!all.length) {
          return fail(new Error(`No entry "${slug}" in the catalogue snapshot (${cat.entries.length} entries). Use belgium_search_software.`));
        }
        // the same software can have an official server, our server and a guide; show the best first, the rest as alternatives
        const order = ["official", "server", "community", "guide"];
        all.sort((a, b) => order.indexOf(a.status) - order.indexOf(b.status));
        const [e, ...others] = all;
        return ok({ ...describeEntry(e, true), alternatives: others.map((o) => describeEntry(o)), catalogueSnapshot: cat.generatedAt });
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    "belgium_list_recipes",
    {
      title: "List agent recipes",
      description:
        "Lists worked recipes that combine several servers to answer a real Belgian business question, such as " +
        "'customer paid but still open in the books' or 'vet a new supplier'. Returns slug, title, question, the servers " +
        "each recipe needs and a summary. Use it when a question spans more than one system, then read one with belgium_get_recipe.",
      inputSchema: { server: z.string().regex(/^[a-z0-9-]+$/).optional().describe("Only recipes that use this server slug") },
      annotations: LOCAL,
    },
    async ({ server: only }) => {
      try {
        const cat = getCatalogue();
        const list = (cat.recipes ?? []).filter((r) => !only || r.servers.includes(only));
        return ok({ recipes: list.map(({ text: _t, ...r }) => r), total: list.length, catalogueSnapshot: cat.generatedAt });
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    "belgium_get_recipe",
    {
      title: "Read one agent recipe",
      description:
        "The full text of one recipe by slug: which servers and why, the tool calls in order with the arguments that " +
        "matter, how to join the data (enterprise number, OGM, IBAN, invoice number), Belgian gotchas and what never to do without asking.",
      inputSchema: { slug: z.string().regex(/^[a-z0-9-]+$/, "Lower-case slug").describe("Recipe slug") },
      annotations: LOCAL,
    },
    async ({ slug }) => {
      try {
        const cat = getCatalogue();
        const r = (cat.recipes ?? []).find((x) => x.slug === slug);
        if (!r) return fail(new Error(`No recipe "${slug}". Use belgium_list_recipes.`));
        return ok({ ...r, catalogueSnapshot: cat.generatedAt });
      } catch (e) {
        return fail(e);
      }
    },
  );
}

export const TOOL_NAMES = [
  "belgium_validate_kbo_number",
  "belgium_validate_vat_number",
  "belgium_generate_ogm",
  "belgium_validate_ogm",
  "belgium_validate_iban",
  "belgium_get_bank",
  "belgium_parse_coda",
  "belgium_list_public_holidays",
  "belgium_validate_national_number",
  "belgium_get_postcode",
  "belgium_search_postcodes",
  "belgium_search_software",
  "belgium_get_software",
  "belgium_list_recipes",
  "belgium_get_recipe",
] as const;
