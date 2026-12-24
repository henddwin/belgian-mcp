/**
 * Minimal, read-only client for the Fluvius open data portal (opendata.fluvius.be).
 *
 * The portal runs on Opendatasoft (now Huwise). Paths and parameters follow the
 * portal's own OpenAPI document at
 * https://opendata.fluvius.be/api/explore/v2.1/swagger.json (Explore API v2.1)
 * and the Explore API reference at https://help.opendatasoft.com/apis/ods-explore-v2/
 * (both read on 24 December 2026). The API only supports GET, so this client
 * cannot change anything upstream.
 *
 * No key is needed for the public datasets. An optional key is sent as
 * `Authorization: Apikey <key>`, the header form the Explore API docs recommend.
 */

export const DEFAULT_BASE_URL = "https://opendata.fluvius.be/api/explore/v2.1";

/** Only these GET paths (relative to the base URL) may be called. */
const ALLOWED_PATHS: RegExp[] = [
  /^\/catalog\/datasets$/,
  /^\/catalog\/datasets\/[A-Za-z0-9_-][A-Za-z0-9_.-]*$/,
  /^\/catalog\/datasets\/[A-Za-z0-9_-][A-Za-z0-9_.-]*\/records$/,
  /^\/catalog\/datasets\/[A-Za-z0-9_-][A-Za-z0-9_.-]*\/facets$/,
  /^\/catalog\/datasets\/[A-Za-z0-9_-][A-Za-z0-9_.-]*\/attachments$/,
];

export type QueryValue = string | number | boolean | undefined | string[];
export type Query = Record<string, QueryValue>;

export interface FluviusConfig {
  baseUrl: string;
  /** Optional Opendatasoft API key; public datasets work without one. */
  apiKey?: string;
  cacheSeconds: number;
  timeoutMs: number;
  fetchImpl?: typeof fetch;
}

export class FluviusError extends Error {
  constructor(
    message: string,
    readonly status?: number,
    readonly errorCode?: string,
  ) {
    super(message);
  }
}

export function configFromEnv(env: NodeJS.ProcessEnv = process.env): FluviusConfig {
  const cache = Number(env.FLUVIUS_CACHE_SECONDS ?? 300);
  const base = env.FLUVIUS_BASE_URL?.trim() || DEFAULT_BASE_URL;
  return {
    baseUrl: base.replace(/\/+$/, ""),
    apiKey: env.FLUVIUS_API_KEY?.trim() || undefined,
    cacheSeconds: Number.isFinite(cache) && cache >= 0 ? cache : 300,
    timeoutMs: 30_000,
  };
}

/** Encode a value as an ODSQL string literal (double quotes, backslash escapes). */
export function odsqlString(value: string): string {
  return `"${value.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
}

export function buildUrl(baseUrl: string, path: string, query: Query = {}): string {
  const url = new URL(baseUrl + path);
  for (const [k, v] of Object.entries(query)) {
    if (v === undefined || v === "") continue;
    if (Array.isArray(v)) for (const item of v) url.searchParams.append(k, item);
    else url.searchParams.set(k, String(v));
  }
  return url.toString();
}

/** Turn an upstream error body into a readable message, keeping the vendor text. */
export function describeError(status: number, body: string): { message: string; code?: string } {
  let parsed: any = null;
  try {
    parsed = JSON.parse(body);
  } catch {
    /* not JSON */
  }
  // 400/404 shape: { error_code, message }. 429 shape: { errorcode, reset_time, limit_time_unit, call_limit, error }.
  if (parsed && typeof parsed === "object") {
    if (typeof parsed.message === "string") {
      return { message: `Fluvius open data API ${status} ${parsed.error_code ?? ""}: ${parsed.message}`.replace("  ", " "), code: parsed.error_code };
    }
    if (typeof parsed.error === "string") {
      const extra =
        parsed.call_limit !== undefined
          ? ` (limit ${parsed.call_limit} calls per ${parsed.limit_time_unit ?? "period"}, resets ${parsed.reset_time ?? "unknown"})`
          : "";
      return { message: `Fluvius open data API ${status}: ${parsed.error}${extra}`, code: parsed.errorcode !== undefined ? String(parsed.errorcode) : undefined };
    }
  }
  const snippet = body.trim().slice(0, 300);
  return { message: `Fluvius open data API ${status}${snippet ? `: ${snippet}` : ""}` };
}

export class FluviusClient {
  private readonly cache = new Map<string, { expires: number; value: any }>();
  /** Every URL requested, for tests and debugging. */
  readonly calls: string[] = [];

  constructor(readonly config: FluviusConfig) {}

  async get(path: string, query: Query = {}): Promise<any> {
    if (!ALLOWED_PATHS.some((re) => re.test(path))) {
      throw new FluviusError(`Path ${path} is not on this server's read-only allowlist.`);
    }
    const url = buildUrl(this.config.baseUrl, path, query);
    const now = Date.now();
    if (this.config.cacheSeconds > 0) {
      const hit = this.cache.get(url);
      if (hit && hit.expires > now) return hit.value;
    }
    this.calls.push(url);
    const headers: Record<string, string> = { Accept: "application/json" };
    if (this.config.apiKey) headers.Authorization = `Apikey ${this.config.apiKey}`;
    const f = this.config.fetchImpl ?? fetch;
    let res: Response;
    try {
      res = await f(url, { method: "GET", headers, signal: AbortSignal.timeout(this.config.timeoutMs) });
    } catch (e) {
      const reason = e instanceof Error ? e.message : String(e);
      throw new FluviusError(`Could not reach the Fluvius open data API (${this.config.baseUrl}): ${reason}`);
    }
    const text = await res.text();
    if (!res.ok) {
      const { message, code } = describeError(res.status, text);
      throw new FluviusError(message, res.status, code);
    }
    let value: any;
    try {
      value = JSON.parse(text);
    } catch {
      throw new FluviusError(`Fluvius open data API returned ${res.status} but the body is not JSON: ${text.slice(0, 200)}`, res.status);
    }
    if (this.config.cacheSeconds > 0) {
      this.cache.set(url, { expires: now + this.config.cacheSeconds * 1000, value });
      if (this.cache.size > 500) this.cache.delete(this.cache.keys().next().value as string);
    }
    return value;
  }

  listDatasets(query: Query) {
    return this.get("/catalog/datasets", query);
  }
  getDataset(datasetId: string, query: Query = {}) {
    return this.get(`/catalog/datasets/${encodeURIComponent(datasetId)}`, query);
  }
  records(datasetId: string, query: Query) {
    return this.get(`/catalog/datasets/${encodeURIComponent(datasetId)}/records`, query);
  }
  facets(datasetId: string, query: Query) {
    return this.get(`/catalog/datasets/${encodeURIComponent(datasetId)}/facets`, query);
  }
  attachments(datasetId: string) {
    return this.get(`/catalog/datasets/${encodeURIComponent(datasetId)}/attachments`);
  }
}
