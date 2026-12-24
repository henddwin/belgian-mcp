import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { FluviusClient, Query, configFromEnv, odsqlString } from "./client.js";

export const SERVER_INFO = { name: "belgian-mcp-fluvius", version: "0.1.0" };

export const INSTRUCTIONS =
  "Read-only access to the public open data of Fluvius, the distribution grid operator for electricity and gas in Flanders " +
  "(opendata.fluvius.be). Data is aggregated (per municipality, postcode, street or sector), never per customer or EAN. " +
  "Dataset content is in Dutch: municipalities are upper case (GENT, AALST), energy is Elektriciteit or Gas, direction is Afname (off-take) or Injectie. " +
  "Start with a named tool (grid operator, consumption, local production, charge points, batteries, energy sharing, access points). " +
  "For anything else use fluvius_list_datasets, then fluvius_get_dataset for the field names, then fluvius_query_records.";

/** Dataset IDs used by the named tools, as listed in the portal catalogue on 24 December 2026. */
export const DATASETS = {
  gridOperator: "1_23-dnb-per-gemeente-en-per-sector",
  consumptionBySector: "1_01-verbruiksgegevens-op-nace-sectorniveau000",
  consumptionByStreet: "1_03-verbruiksgegevens-op-straatniveau",
  localProduction: "1_33-lp-open-data-fluvius",
  productionInstallations: "1_20-lijst-van-decentrale-productie-installaties-gekoppeld-aan-het-distributiene",
  evChargePoints: "1_21-aangemelde-oplaadpunten-voor-ev",
  storageSystems: "1_22-energieopslagsystemen-gekoppeld-op-distributienet",
  energySharing: "energiedelen-in-vlaanderen-per-gemeente",
  accessPoints: "1_17-aantal-actieve-toegangspunten",
} as const;

let shared: FluviusClient | null = null;
export function sharedFluviusClient(): FluviusClient {
  if (!shared) shared = new FluviusClient(configFromEnv());
  return shared;
}

export function createServer(client: FluviusClient = sharedFluviusClient()): McpServer {
  const server = new McpServer(SERVER_INFO, { instructions: INSTRUCTIONS });
  registerTools(server, client);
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
const READ_ONLY = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true } as const;

const round = (n: number, d = 2) => Math.round(n * 10 ** d) / 10 ** d;

export function stripHtml(s: unknown): string | null {
  if (typeof s !== "string" || !s) return null;
  const text = s
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/p>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/[ \t]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{2,}/g, "\n")
    .trim();
  return text || null;
}

const datasetId = z
  .string()
  .regex(/^[A-Za-z0-9_-][A-Za-z0-9_.-]*$/, "Dataset IDs contain letters, digits, '_', '-' and '.' only")
  .describe("Dataset ID as returned by fluvius_list_datasets, e.g. 1_33-lp-open-data-fluvius");
const postcode = z.string().regex(/^\d{4}$/, "Belgian postcode: four digits").describe("Belgian postcode, four digits, e.g. 9000");
const municipality = z
  .string()
  .min(2)
  .max(60)
  .describe("Main municipality (hoofdgemeente) in Dutch, e.g. Gent, Aalst, Sint-Niklaas. Case does not matter.");
const yearMonth = z.string().regex(/^\d{4}-\d{2}$/, "Use YYYY-MM");

/** Fluvius stores main municipalities in upper case. */
export function upperMunicipality(s: string): string {
  return s.trim().toLocaleUpperCase("nl-BE");
}

function and(...clauses: (string | undefined | false)[]): string | undefined {
  const parts = clauses.filter((c): c is string => typeof c === "string" && c.length > 0);
  return parts.length ? parts.join(" and ") : undefined;
}

/** Latest value of a date field, optionally within a filter. Returns e.g. "2025" or "2026-11" or "2026-09-01". */
async function latestValue(client: FluviusClient, dataset: string, field: string, where?: string): Promise<string | null> {
  const res = await client.records(dataset, { select: field, where, order_by: `${field} desc`, limit: 1 });
  const v = res?.results?.[0]?.[field];
  return v === undefined || v === null ? null : String(v);
}

function rows(res: any): any[] {
  return Array.isArray(res?.results) ? res.results : [];
}

function sum(list: any[], key: string): number {
  return round(list.reduce((a, r) => a + (typeof r[key] === "number" ? r[key] : 0), 0), 3);
}

export function normalizeDataset(d: any, withFields: boolean) {
  const m = d?.metas?.default ?? {};
  const out: Record<string, unknown> = {
    datasetId: d?.dataset_id ?? null,
    title: m.title ?? null,
    titleEn: m.title_en ?? null,
    theme: m.theme ?? null,
    keywords: m.keyword ?? null,
    recordsCount: m.records_count ?? null,
    modified: m.modified ?? null,
    updateFrequency: m.update_frequency ?? null,
    license: m.license ?? null,
    licenseUrl: m.license_url ?? null,
    hasRecords: d?.has_records ?? null,
    url: d?.dataset_id ? `https://opendata.fluvius.be/explore/dataset/${d.dataset_id}/` : null,
  };
  if (withFields) {
    out.description = stripHtml(m.description_en) ?? stripHtml(m.description);
    out.fields = (Array.isArray(d?.fields) ? d.fields : []).map((f: any) => ({
      name: f.name,
      type: f.type,
      label: f.label ?? null,
      description: typeof f.description === "string" ? f.description.trim() || null : null,
      facet: Boolean(f.annotations?.facet),
    }));
    out.attachments = (Array.isArray(d?.attachments) ? d.attachments : []).map((a: any) => ({
      id: a.id,
      title: a.title ?? null,
      mimetype: a.mimetype ?? null,
      url: a.url ?? null,
    }));
  }
  return out;
}

// ---------- tools ----------

export const TOOL_NAMES = [
  "fluvius_list_datasets",
  "fluvius_get_dataset",
  "fluvius_query_records",
  "fluvius_list_facet_values",
  "fluvius_list_attachments",
  "fluvius_get_grid_operator",
  "fluvius_get_consumption_by_sector",
  "fluvius_get_street_consumption",
  "fluvius_get_local_production",
  "fluvius_summarize_production_installations",
  "fluvius_summarize_ev_charge_points",
  "fluvius_summarize_storage_systems",
  "fluvius_get_energy_sharing",
  "fluvius_count_access_points",
] as const;

export function registerTools(server: McpServer, client: FluviusClient) {
  // ----- generic Explore API tools -----

  server.registerTool(
    "fluvius_list_datasets",
    {
      title: "List Fluvius open datasets",
      description:
        "The datasets on opendata.fluvius.be: ID, Dutch and English title, theme, keywords, record count, last change and licence. " +
        "Use it to find the dataset ID for a question that no named tool covers. `search` does a full-text search in titles, descriptions and keywords.",
      inputSchema: {
        search: z.string().max(100).optional().describe("Full-text search, e.g. laadpunten, zonnepanelen, verbruik"),
        theme: z.string().max(100).optional().describe("Exact theme, e.g. Energiedelen or Marktwerking"),
        limit: z.number().int().min(1).max(100).default(100),
        offset: z.number().int().min(0).max(9_900).default(0),
      },
      annotations: READ_ONLY,
    },
    async ({ search, theme, limit, offset }) => {
      try {
        const where = and(search ? `search(${odsqlString(search)})` : undefined, theme ? `theme=${odsqlString(theme)}` : undefined);
        const res = await client.listDatasets({ where, limit, offset, order_by: "dataset_id" });
        const items = rows(res).map((d) => normalizeDataset(d, false));
        return ok({ totalCount: res?.total_count ?? items.length, returned: items.length, datasets: items });
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    "fluvius_get_dataset",
    {
      title: "Fluvius dataset schema",
      description:
        "One dataset's description, field names with type, label and meaning, which fields are facets, its attachments and licence. " +
        "Call this before fluvius_query_records so the select, where and group_by use real field names.",
      inputSchema: { datasetId },
      annotations: READ_ONLY,
    },
    async ({ datasetId: id }) => {
      try {
        const res = await client.getDataset(id);
        return ok(normalizeDataset(res, true));
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    "fluvius_query_records",
    {
      title: "Query a Fluvius dataset",
      description:
        "Rows from any Fluvius dataset, filtered and optionally aggregated with ODSQL (Opendatasoft Query Language). " +
        "Returns totalCount and the rows. Use it when no named tool fits. Examples: " +
        'where=`hoofdgemeente="GENT" and verbruiksjaar=date\'2024\'`, ' +
        "select=`sector, sum(afname) as afname`, group_by=`sector`, order_by=`afname desc`. " +
        "String values go in double quotes. Without groupBy the API returns at most 100 rows per call and offset+limit may not exceed 10000 (20000 with groupBy).",
      inputSchema: {
        datasetId,
        select: z.string().max(1000).optional().describe("Fields or expressions, comma separated; aggregations like sum(x), count(*), avg(x)"),
        where: z.string().max(2000).optional().describe("ODSQL filter, e.g. postcode=\"9000\" and jaartal_indienstname=\"2025\""),
        groupBy: z.string().max(500).optional().describe("Group-by expression, e.g. type or year(maand_in_dienst) as jaar"),
        orderBy: z.string().max(500).optional().describe("e.g. afname desc"),
        refine: z.array(z.string().max(200)).max(10).optional().describe("Facet filters as FACET:VALUE, e.g. verbruiksjaar:2024"),
        exclude: z.array(z.string().max(200)).max(10).optional().describe("Facet values to exclude as FACET:VALUE"),
        limit: z.number().int().min(1).max(1000).default(20).describe("Max 100 without groupBy; up to 1000 with groupBy"),
        offset: z.number().int().min(0).max(19_999).default(0),
      },
      annotations: READ_ONLY,
    },
    async ({ datasetId: id, select, where, groupBy, orderBy, refine, exclude, limit, offset }) => {
      try {
        if (!groupBy && limit > 100) {
          return fail(new Error("Without groupBy the Explore API returns at most 100 rows per call. Lower limit or page with offset."));
        }
        if (offset + limit > (groupBy ? 20_000 : 10_000)) {
          return fail(
            new Error(`offset + limit may not exceed ${groupBy ? "20000 with" : "10000 without"} groupBy (Explore API limit). Aggregate instead of paging this far.`),
          );
        }
        const res = await client.records(id, {
          select,
          where,
          group_by: groupBy,
          order_by: orderBy,
          refine,
          exclude,
          limit,
          offset,
        });
        const list = rows(res);
        return ok({ datasetId: id, totalCount: res?.total_count ?? list.length, returned: list.length, offset, rows: list });
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    "fluvius_list_facet_values",
    {
      title: "Facet values of a dataset",
      description:
        "The distinct values (with counts) of one or more facet fields in a dataset, optionally within a filter. " +
        "Use it to learn the exact spelling of values before filtering, e.g. which sectors, years or technologies exist.",
      inputSchema: {
        datasetId,
        facets: z.array(z.string().regex(/^[A-Za-z0-9_]+$/)).min(1).max(10).describe("Facet field names, e.g. [\"sector\", \"verbruiksjaar\"]"),
        where: z.string().max(2000).optional(),
        refine: z.array(z.string().max(200)).max(10).optional(),
      },
      annotations: READ_ONLY,
    },
    async ({ datasetId: id, facets, where, refine }) => {
      try {
        const res = await client.facets(id, { facet: facets, where, refine });
        const out = (Array.isArray(res?.facets) ? res.facets : []).map((f: any) => ({
          facet: f.name,
          values: (Array.isArray(f.facets) ? f.facets : []).map((v: any) => ({ value: v.value, count: v.count, state: v.state })),
        }));
        return ok({ datasetId: id, facets: out });
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    "fluvius_list_attachments",
    {
      title: "Dataset attachments",
      description:
        "Files attached to a dataset (legends, field explanations, and for the consumption profile datasets the zipped quarter-hour or hourly profiles), with download URLs. " +
        "Use it when a dataset has no records or when a code needs its legend.",
      inputSchema: { datasetId },
      annotations: READ_ONLY,
    },
    async ({ datasetId: id }) => {
      try {
        const res = await client.attachments(id);
        const list = (Array.isArray(res?.attachments) ? res.attachments : []).map((a: any) => ({
          id: a?.metas?.id ?? null,
          title: a?.metas?.title ?? null,
          mimetype: a?.metas?.mimetype ?? a?.metas?.["mime-type"] ?? null, // live responses use "mimetype", the OpenAPI schema says "mime-type"
          url: a?.metas?.url ?? a?.href ?? null,
        }));
        return ok({ datasetId: id, attachments: list });
      } catch (e) {
        return fail(e);
      }
    },
  );

  // ----- named tools on the most used datasets -----

  server.registerTool(
    "fluvius_get_grid_operator",
    {
      title: "Grid operator for a postcode",
      description:
        "Which distribution grid operator (DNB, e.g. Fluvius Imewo) serves electricity and gas for a postcode or municipality in Flanders, and whether the gas is high (H) or low (L) calorific. " +
        "Use it for questions like 'which netbeheerder is my address on'. The dataset has two gas type fields with the same description (gastype and gastype_fluvius) that can disagree, for example during the L-to-H gas conversion; both are returned and the difference is not documented.",
      inputSchema: {
        postcode: postcode.optional(),
        municipality: municipality.optional().describe("Municipality or sub-municipality name; full-text match, may return several"),
      },
      annotations: READ_ONLY,
    },
    async ({ postcode: pc, municipality: name }) => {
      try {
        if (!pc && !name) return fail(new Error("Give a postcode or a municipality."));
        const where = and(pc ? `code=${odsqlString(pc)}` : undefined, name ? `search(community, ${odsqlString(name)})` : undefined);
        const res = await client.records(DATASETS.gridOperator, { where, limit: 50, order_by: "code" });
        const list = rows(res).map((r) => ({
          postcode: r.code ?? null,
          municipality: r.community ?? null,
          electricityOperator: r.dnbelectricity ?? null,
          gasOperator: r.dnbgas ?? null,
          gasType: r.gastype ?? null,
          gasTypeFluvius: r.gastype_fluvius ?? null,
        }));
        const disagree = list.some((m) => m.gasType !== m.gasTypeFluvius);
        return ok({
          dataset: DATASETS.gridOperator,
          totalCount: res?.total_count ?? list.length,
          matches: list,
          ...(disagree
            ? { note: "gasType and gasTypeFluvius differ here. Both fields carry the same description in the dataset and the difference is not documented (unverified); say both values instead of picking one." }
            : {}),
        });
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    "fluvius_get_consumption_by_sector",
    {
      title: "Energy use per sector in a municipality",
      description:
        "Yearly electricity and gas off-take (afname) and injection per NACE sector (households, industry, tertiary, agriculture, transport, ...) in one main municipality, with the number of access points. " +
        "Defaults to the latest year available. Use it for 'how much electricity does industry in Aalst use' or to compare sectors.",
      inputSchema: {
        municipality,
        year: z.number().int().min(2000).max(2100).optional().describe("Calendar year; omitted = latest year in the data"),
        energy: z.enum(["Elektriciteit", "Gas"]).optional(),
        bySubsector: z.boolean().default(false).describe("Split each sector into its NACE subsectors"),
      },
      annotations: READ_ONLY,
    },
    async ({ municipality: name, year, energy, bySubsector }) => {
      try {
        const ds = DATASETS.consumptionBySector;
        const base = and(`hoofdgemeente=${odsqlString(upperMunicipality(name))}`, energy ? `energie=${odsqlString(energy)}` : undefined)!;
        const y = year !== undefined ? String(year) : await latestValue(client, ds, "verbruiksjaar", base);
        if (!y) return ok({ dataset: ds, municipality: upperMunicipality(name), year: null, rows: [], note: "No rows for this municipality. Check the spelling with fluvius_list_facet_values or use the Dutch name." });
        const groups = ["energie", "richting", "sector", ...(bySubsector ? ["subsector"] : [])].join(", ");
        const res = await client.records(ds, {
          select: `${groups}, sum(afname) as afname, sum(injectie) as injectie, sum(aantal_toegangspunten) as access_points`,
          where: and(base, `verbruiksjaar=date'${y}'`),
          group_by: groups,
          order_by: groups,
          limit: 1000,
        });
        const list = rows(res).map((r) => ({
          energy: r.energie,
          direction: r.richting,
          sector: r.sector,
          ...(bySubsector ? { subsector: r.subsector } : {}),
          offtake: r.afname ?? null,
          injection: r.injectie ?? null,
          accessPoints: r.access_points ?? null,
        }));
        return ok({
          dataset: ds,
          municipality: upperMunicipality(name),
          year: y,
          unit: "unverified: the dataset does not state the unit; the street dataset uses kWh",
          note: "The field descriptions of afname and injectie say 'werkelijk gemeten ... enkel bij markttoegangspunt categorie continu en digitaal'. Whether yearly-read meters are included in these totals is not clear from the dataset (unverified).",
          rows: list,
        });
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    "fluvius_get_street_consumption",
    {
      title: "Energy use per street",
      description:
        "Yearly electricity and gas off-take and injection in kWh for the streets of one main municipality whose name matches, with the number of access points per street. " +
        "Use it for 'what does the average connection on our street use'. Streets with very few connections may be missing for privacy (unverified).",
      inputSchema: {
        municipality,
        street: z.string().min(2).max(80).describe("Street name or part of it, e.g. Veldstraat"),
        year: z.number().int().min(2000).max(2100).optional().describe("Calendar year; omitted = all years"),
        energy: z.enum(["Elektriciteit", "Gas"]).optional(),
      },
      annotations: READ_ONLY,
    },
    async ({ municipality: name, street, year, energy }) => {
      try {
        const ds = DATASETS.consumptionByStreet;
        const res = await client.records(ds, {
          where: and(
            `hoofdgemeente=${odsqlString(upperMunicipality(name))}`,
            `search(straat, ${odsqlString(street)})`,
            year !== undefined ? `verbruiksjaar=date'${year}'` : undefined,
            energy === "Gas" ? `(energie="Gas" or energie="Aardgas")` : energy ? `energie=${odsqlString(energy)}` : undefined,
          ),
          order_by: "verbruiksjaar desc, straat, energie, richting",
          limit: 100,
        });
        const list = rows(res).map((r) => ({
          year: r.verbruiksjaar,
          street: r.straat,
          energy: r.energie,
          direction: r.richting,
          accessPoints: r.aantal_toegangspunten ?? null,
          offtakeKwh: r.afname_kwh ?? null,
          injectionKwh: r.injectie_kwh ?? null,
          offtakeKwhPerAccessPoint:
            typeof r.afname_kwh === "number" && r.aantal_toegangspunten ? round(r.afname_kwh / r.aantal_toegangspunten, 0) : null,
        }));
        const total = res?.total_count ?? list.length;
        return ok({ dataset: ds, municipality: upperMunicipality(name), totalCount: total, returned: list.length, truncated: total > list.length, rows: list });
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    "fluvius_get_local_production",
    {
      title: "Local production per municipality",
      description:
        "Number of local production installations in service (solar, wind, CHP, biomass, ...) and installed power in kVA per technology, for one main municipality or for all of Fluvius' area, at the latest monthly snapshot. " +
        "Use it for 'how much solar is installed in Gent'.",
      inputSchema: {
        municipality: municipality.optional().describe("Main municipality; omitted = totals for the whole Fluvius area"),
        month: yearMonth.optional().describe("Snapshot month YYYY-MM; omitted = latest. On 24 December 2026 the dataset held only one snapshot (2026-11)."),
      },
      annotations: READ_ONLY,
    },
    async ({ municipality: name, month }) => {
      try {
        const ds = DATASETS.localProduction;
        const place = name ? `hoofdgemeente=${odsqlString(upperMunicipality(name))}` : undefined;
        const m = month ?? (await latestValue(client, ds, "peildatum", place));
        if (!m) return ok({ dataset: ds, municipality: name ? upperMunicipality(name) : null, snapshot: null, technologies: [] });
        const res = await client.records(ds, {
          select: "technologie, sum(aantalinstallaties) as installations, sum(geinstalleerdvermogen_kva) as kva",
          where: and(place, `peildatum=date'${m}'`),
          group_by: "technologie",
          order_by: "kva desc",
          limit: 100,
        });
        const list = rows(res).map((r) => ({ technology: r.technologie, installations: r.installations ?? null, installedKva: r.kva ?? null }));
        if (month && list.length === 0) {
          const snaps = await client.records(ds, { select: "peildatum, count(*) as n", group_by: "peildatum", order_by: "peildatum desc", limit: 100 });
          return ok({
            dataset: ds,
            municipality: name ? upperMunicipality(name) : null,
            snapshot: m,
            technologies: [],
            availableSnapshots: rows(snaps).map((r) => String(r.peildatum).slice(0, 7)),
            note: "No rows for this snapshot month. The dataset only holds the snapshots listed in availableSnapshots; for history by year of commissioning use fluvius_summarize_production_installations.",
          });
        }
        return ok({
          dataset: ds,
          municipality: name ? upperMunicipality(name) : null,
          snapshot: m,
          totalInstallations: sum(list, "installations"),
          totalInstalledKva: sum(list, "installedKva"),
          technologies: list,
        });
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    "fluvius_summarize_production_installations",
    {
      title: "Production installations in a postcode",
      description:
        "Count and installed power of the individual production installations (solar panels, CHP, wind, ...) connected in one postcode, grouped by installation type or by year of commissioning. " +
        "Use it for postcode-level questions and growth over the years; for municipality totals use fluvius_get_local_production.",
      inputSchema: {
        postcode,
        groupBy: z.enum(["type", "year"]).default("type"),
      },
      annotations: READ_ONLY,
    },
    async ({ postcode: pc, groupBy }) => {
      try {
        const ds = DATASETS.productionInstallations;
        const field = groupBy === "year" ? "jaartal_in_dienstname" : "type";
        const res = await client.records(ds, {
          select: `${field}, count(*) as installations, sum(geinstalleerd_productievermogen_kva) as kva, sum(geinstalleerd_productievermogen_m3n_h) as m3n_h`,
          where: `postcode=${odsqlString(pc)}`,
          group_by: field,
          order_by: groupBy === "year" ? field : "installations desc",
          limit: 200,
        });
        const list = rows(res).map((r) => ({
          [groupBy]: r[field] ?? null,
          installations: r.installations ?? null,
          installedKva: r.kva ?? null,
          installedM3nPerHour: r.m3n_h ?? null,
        }));
        return ok({ dataset: ds, postcode: pc, groupedBy: groupBy, totalInstallations: sum(list, "installations"), totalInstalledKva: sum(list, "installedKva"), groups: list });
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    "fluvius_summarize_ev_charge_points",
    {
      title: "Private EV charge points in a postcode",
      description:
        "Registered private charging points for electric vehicles in one postcode, per year of commissioning, with total power in kVA. " +
        "Only charge points known to Fluvius; not a list of public chargers.",
      inputSchema: { postcode },
      annotations: READ_ONLY,
    },
    async ({ postcode: pc }) => {
      try {
        const ds = DATASETS.evChargePoints;
        const res = await client.records(ds, {
          select: "jaartal_indienstname, count(*) as charge_points, sum(vermogen_kva) as kva",
          where: `postcode=${odsqlString(pc)}`,
          group_by: "jaartal_indienstname",
          order_by: "jaartal_indienstname",
          limit: 200,
        });
        const list = rows(res).map((r) => ({ year: r.jaartal_indienstname ?? null, chargePoints: r.charge_points ?? null, totalKva: r.kva ?? null }));
        return ok({ dataset: ds, postcode: pc, totalChargePoints: sum(list, "chargePoints"), totalKva: sum(list, "totalKva"), byYear: list });
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    "fluvius_summarize_storage_systems",
    {
      title: "Batteries in a postcode",
      description:
        "Energy storage systems (home batteries up to 25 kVA and larger batteries) connected in one postcode: count, total storage capacity in kWh and inverter power in kVA per technology type.",
      inputSchema: { postcode },
      annotations: READ_ONLY,
    },
    async ({ postcode: pc }) => {
      try {
        const ds = DATASETS.storageSystems;
        const res = await client.records(ds, {
          select: "type_technologie, count(*) as systems, sum(capaciteit_kwh) as kwh, sum(geinstalleerd_productievermogen_kva) as kva",
          where: `postcode=${odsqlString(pc)}`,
          group_by: "type_technologie",
          order_by: "systems desc",
          limit: 50,
        });
        const list = rows(res).map((r) => ({ technology: r.type_technologie ?? null, systems: r.systems ?? null, capacityKwh: r.kwh ?? null, powerKva: r.kva ?? null }));
        return ok({ dataset: ds, postcode: pc, totalSystems: sum(list, "systems"), totalCapacityKwh: sum(list, "capacityKwh"), byTechnology: list });
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    "fluvius_get_energy_sharing",
    {
      title: "Energy sharing per postcode",
      description:
        "Active energy-sharing groups (energiedelen) and participating access points in one postcode or municipality for one month, per group type " +
        "(1NU sharing with yourself, APP within one building, P2P, MPP, REC and CEC energy communities), with the summed power of participating local production. Defaults to the latest month.",
      inputSchema: {
        postcode: postcode.optional(),
        municipality: municipality.optional(),
        month: yearMonth.optional().describe("YYYY-MM; omitted = latest month"),
      },
      annotations: READ_ONLY,
    },
    async ({ postcode: pc, municipality: name, month }) => {
      try {
        if (!pc && !name) return fail(new Error("Give a postcode or a municipality."));
        const ds = DATASETS.energySharing;
        const place = and(pc ? `postcode=${odsqlString(pc)}` : undefined, name ? `gemeente=${odsqlString(upperMunicipality(name))}` : undefined)!;
        const period = month ? `${month}-01` : await latestValue(client, ds, "periode", place);
        if (!period) return ok({ dataset: ds, period: null, groupTypes: [], note: "No energy-sharing rows for this place." });
        const res = await client.records(ds, {
          select:
            "groep_type, sum(aantal_actieve_groepen_energiedelen) as groups, sum(aantal_actief_deelnemende_toegangspunten) as access_points, " +
            "sum(aantal_actief_deelnemende_toegangspunten_injectie) as injecting_access_points, sum(vermogen_lp_installaties) as kva",
          where: and(place, `periode=date'${period}'`),
          group_by: "groep_type",
          order_by: "groep_type",
          limit: 20,
        });
        const list = rows(res).map((r) => ({
          groupType: r.groep_type ?? null,
          activeGroups: r.groups ?? null,
          participatingAccessPoints: r.access_points ?? null,
          injectingAccessPoints: r.injecting_access_points ?? null,
          productionKva: r.kva ?? null,
        }));
        return ok({
          dataset: ds,
          postcode: pc ?? null,
          municipality: name ? upperMunicipality(name) : null,
          period,
          note: "A group with participants in several postcodes is counted in each of them, so group counts do not add up across postcodes.",
          groupTypes: list,
        });
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    "fluvius_count_access_points",
    {
      title: "Active access points in a postcode",
      description:
        "Number of active access points (EANs with at least one supply contract) in one postcode for one month, per energy (electricity, gas), market service and metering type " +
        "(Digitaal = digital meter, Jaarlijks = yearly read, Maandelijks, Continu). Defaults to the latest month. Use it for digital-meter roll-out or connection counts. " +
        "Electricity injection has its own access points (market services S_PURINJ/S_PURINJE, S_COCOINJ, S_COMINJE, S_COMPROD), so byEnergy.total counts those too; " +
        "byEnergy.offtake counts only off-take access points (S_PUROFFT, S_COMPENS) and is the better base for 'what share of connections has a digital meter'.",
      inputSchema: {
        postcode,
        month: yearMonth.optional().describe("YYYY-MM; omitted = latest month"),
      },
      annotations: READ_ONLY,
    },
    async ({ postcode: pc, month }) => {
      try {
        const ds = DATASETS.accessPoints;
        const place = `leveringsadres_postcode=${odsqlString(pc)}`;
        const m = month ?? (await latestValue(client, ds, "rapporteringsmaand", place));
        if (!m) return ok({ dataset: ds, postcode: pc, month: null, rows: [] });
        const groups = "sector, marktservice_code, markttoegangspunt_mhp_categorie";
        const res = await client.records(ds, {
          select: `${groups}, sum(aantal_markttoegangspunten) as access_points`,
          where: and(place, `rapporteringsmaand=date'${m}'`),
          group_by: groups,
          order_by: groups,
          limit: 200,
        });
        const list = rows(res).map((r) => ({
          energy: r.sector ?? null,
          marketService: r.marktservice_code ?? null,
          meteringType: r.markttoegangspunt_mhp_categorie ?? null,
          accessPoints: r.access_points ?? null,
        }));
        return ok({ dataset: ds, postcode: pc, month: m, byEnergy: summarizeAccessPoints(list), rows: list });
      } catch (e) {
        return fail(e);
      }
    },
  );
}

/** Market service codes for off-take, from the marktservice_code field description of dataset 1_17. */
export const OFFTAKE_SERVICES = new Set(["S_PUROFFT", "S_COMPENS"]);

type Share = { total: number; digital: number; digitalShare: number | null };
export function summarizeAccessPoints(list: { energy: unknown; marketService: unknown; meteringType: unknown; accessPoints: number | null }[]) {
  const out: Record<string, Share & { offtake: Share }> = {};
  const add = (s: Share, r: { meteringType: unknown; accessPoints: number | null }) => {
    s.total += r.accessPoints ?? 0;
    if (r.meteringType === "Digitaal") s.digital += r.accessPoints ?? 0;
  };
  for (const r of list) {
    const e = (out[String(r.energy)] ??= { total: 0, digital: 0, digitalShare: null, offtake: { total: 0, digital: 0, digitalShare: null } });
    add(e, r);
    if (OFFTAKE_SERVICES.has(String(r.marketService))) add(e.offtake, r);
  }
  for (const e of Object.values(out)) {
    e.digitalShare = e.total ? round(e.digital / e.total, 3) : null;
    e.offtake.digitalShare = e.offtake.total ? round(e.offtake.digital / e.offtake.total, 3) : null;
  }
  return out;
}
