/**
 * Read-only HTTP client for three keyless public sources:
 *
 * 1. OpenHolidays API (https://openholidaysapi.org, OpenAPI definition at
 *    https://openholidaysapi.org/swagger/v1/swagger.json): public and school holidays.
 * 2. GBFS feeds of Belgian shared-mobility operators (spec: https://gbfs.org/specification/,
 *    versions 2.x and 3.0 at https://github.com/MobilityData/gbfs).
 * 3. Stad Gent open data on Opendatasoft (Explore API v2.1,
 *    https://help.opendatasoft.com/apis/ods-explore-v2/): real-time car park and bike parking occupancy.
 *
 * Only GET requests to the hosts in ALLOWED_HOSTS leave the process. Nothing is written anywhere.
 * Upstream errors are thrown with the HTTP status and the provider's own message.
 */
import { findSystem, MobilitySystem, SYSTEMS } from "./systems.js";

export const OPENHOLIDAYS_BASE = "https://openholidaysapi.org";
export const GENT_ODS_BASE = "https://data.stad.gent/api/explore/v2.1";

export const GENT_DATASETS = {
  carParks: "bezetting-parkeergarages-real-time",
  bikeParkings: "real-time-bezettingen-fietsenstallingen-gent",
} as const;

export const ALLOWED_HOSTS = new Set<string>([
  new URL(OPENHOLIDAYS_BASE).host,
  new URL(GENT_ODS_BASE).host,
  ...SYSTEMS.map((s) => new URL(s.autoDiscoveryUrl).host),
]);

export interface MobilityConfig {
  cacheSeconds: number;
  timeoutMs: number;
  fetchImpl?: typeof fetch;
}

export class MobilityError extends Error {}

export function configFromEnv(env: Record<string, string | undefined> = process.env): MobilityConfig {
  const cache = Number(env.MOBILITY_BE_CACHE_SECONDS ?? 60);
  const timeout = Number(env.MOBILITY_BE_TIMEOUT_MS ?? 20_000);
  return {
    cacheSeconds: Number.isFinite(cache) && cache >= 0 ? cache : 60,
    timeoutMs: Number.isFinite(timeout) && timeout > 0 ? timeout : 20_000,
  };
}

/** Pull the provider's own error text out of a JSON or text body. */
export function upstreamMessage(body: string): string {
  try {
    const j = JSON.parse(body);
    // OpenHolidays: RFC 7807 ProblemDetails {title, detail, errors?}. Opendatasoft: {error_code, message}.
    const parts: string[] = [];
    if (j.error_code) parts.push(String(j.error_code));
    if (j.message) parts.push(String(j.message));
    if (j.title) parts.push(String(j.title));
    if (j.detail) parts.push(String(j.detail));
    if (j.errors && typeof j.errors === "object") {
      for (const [k, v] of Object.entries(j.errors)) parts.push(`${k}: ${Array.isArray(v) ? v.join(" ") : String(v)}`);
    }
    if (parts.length) return parts.join(": ");
  } catch {
    // not JSON
  }
  const text = body.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
  return text.slice(0, 300) || "(empty body)";
}

export class MobilityClient {
  readonly config: MobilityConfig;
  private readonly fetchImpl: typeof fetch;
  private readonly cache = new Map<string, { at: number; value: unknown }>();

  constructor(config: MobilityConfig) {
    this.config = config;
    this.fetchImpl = config.fetchImpl ?? fetch;
  }

  async getJson(url: string, label: string): Promise<any> {
    const u = new URL(url);
    if (u.protocol !== "https:" || !ALLOWED_HOSTS.has(u.host)) {
      throw new MobilityError(`Refused: ${u.host} is not one of the public sources this server reads.`);
    }
    const ttl = this.config.cacheSeconds * 1000;
    const hit = this.cache.get(url);
    if (ttl > 0 && hit && Date.now() - hit.at < ttl) return hit.value;

    let res: Response;
    try {
      res = await this.fetchImpl(url, {
        method: "GET",
        headers: { Accept: "application/json", "User-Agent": "belgian-mcp-mobility-be/0.1.0" },
        signal: AbortSignal.timeout(this.config.timeoutMs),
      });
    } catch (e) {
      throw new MobilityError(`Network error calling ${label}: ${e instanceof Error ? e.message : String(e)}`);
    }
    const body = await res.text();
    if (!res.ok) throw new MobilityError(`${label} returned HTTP ${res.status}: ${upstreamMessage(body)}`);
    let value: unknown;
    try {
      value = JSON.parse(body);
    } catch {
      throw new MobilityError(`${label} returned HTTP ${res.status} with a body that is not JSON.`);
    }
    if (ttl > 0) this.cache.set(url, { at: Date.now(), value });
    return value;
  }

  // ---------- OpenHolidays ----------

  openHolidays(path: "PublicHolidays" | "SchoolHolidays", params: Record<string, string | undefined>): Promise<any[]> {
    const q = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) if (v) q.set(k, v);
    return this.getJson(`${OPENHOLIDAYS_BASE}/${path}?${q.toString()}`, `OpenHolidays ${path}`).then((r) => {
      if (!Array.isArray(r)) throw new MobilityError(`OpenHolidays ${path} did not return a list.`);
      return r;
    });
  }

  // ---------- GBFS ----------

  system(id: string): MobilitySystem {
    const s = findSystem(id);
    if (!s) {
      throw new MobilityError(
        `Unknown system "${id}". Call mobility_be_list_shared_mobility_systems for the ids (for example bluebike, bruxelles, cc_smartbike_antwerp).`,
      );
    }
    return s;
  }

  /** Resolve feed name -> URL from the auto-discovery file (v2: data.<lang>.feeds, v3: data.feeds). */
  async feeds(system: MobilitySystem): Promise<{ version: string | null; language: string | null; feeds: Record<string, string> }> {
    const gbfs = await this.getJson(system.autoDiscoveryUrl, `${system.name} GBFS auto-discovery`);
    const data = gbfs?.data ?? {};
    let list: any[] | undefined;
    let language: string | null = null;
    if (Array.isArray(data.feeds)) {
      list = data.feeds;
    } else {
      const langs = Object.keys(data);
      const pick = ["nl", "en", "fr", "de"].find((l) => langs.includes(l)) ?? langs[0];
      if (pick) {
        language = pick;
        list = data[pick]?.feeds;
      }
    }
    if (!Array.isArray(list)) throw new MobilityError(`${system.name} GBFS auto-discovery has no feeds list.`);
    const feeds: Record<string, string> = {};
    for (const f of list) if (f?.name && f?.url) feeds[String(f.name)] = String(f.url);
    return { version: gbfs?.version ? String(gbfs.version) : null, language, feeds };
  }

  async feed(system: MobilitySystem, names: string[]): Promise<{ name: string; payload: any; version: string | null }> {
    const { feeds, version } = await this.feeds(system);
    const name = names.find((n) => feeds[n]);
    if (!name) {
      throw new MobilityError(
        `${system.name} does not publish ${names.join(" or ")}. Published feeds: ${Object.keys(feeds).join(", ") || "none"}.`,
      );
    }
    const payload = await this.getJson(feeds[name], `${system.name} ${name}`);
    return { name, payload, version: payload?.version ? String(payload.version) : version };
  }

  async optionalFeed(system: MobilitySystem, name: string): Promise<any | null> {
    const { feeds } = await this.feeds(system);
    if (!feeds[name]) return null;
    return this.getJson(feeds[name], `${system.name} ${name}`);
  }

  // ---------- Stad Gent (Opendatasoft Explore v2.1) ----------

  /**
   * All records of a dataset. The Explore v2.1 OpenAPI definition (data.stad.gent/api/explore/v2.1/swagger.json)
   * caps `limit` at 100 without group_by and `offset + limit` below 10000, so this pages with `offset` until
   * `total_count` is reached and refuses datasets larger than that instead of returning a silent partial list.
   */
  async gentRecords(dataset: string, params: Record<string, string | undefined> = {}): Promise<{ total: number; results: any[] }> {
    const PAGE = 100;
    const results: any[] = [];
    let total = 0;
    for (let offset = 0; ; offset += PAGE) {
      const q = new URLSearchParams({ limit: String(PAGE) });
      if (offset > 0) q.set("offset", String(offset));
      for (const [k, v] of Object.entries(params)) if (v) q.set(k, v);
      const r = await this.getJson(
        `${GENT_ODS_BASE}/catalog/datasets/${encodeURIComponent(dataset)}/records?${q.toString()}`,
        `Stad Gent open data (${dataset})`,
      );
      total = Number(r?.total_count ?? 0);
      if (total + PAGE > 10_000) throw new MobilityError(`Stad Gent dataset ${dataset} has ${total} records, more than the records endpoint can page through.`);
      const page = Array.isArray(r?.results) ? r.results : [];
      results.push(...page);
      if (page.length < PAGE || results.length >= total) break;
    }
    return { total, results };
  }
}
