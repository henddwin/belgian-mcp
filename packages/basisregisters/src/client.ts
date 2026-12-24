/**
 * Minimal client for two public services of Digitaal Vlaanderen:
 *
 * 1. Basisregisters Vlaanderen API (gebouwen- en adressenregister), base URL https://api.basisregisters.vlaanderen.be.
 *    Built from the official OpenAPI document (version 2026-11-23), read in December 2026:
 *      https://docs.basisregisters.vlaanderen.be/docs/api-documentation.html
 *      https://docs.basisregisters.vlaanderen.be/docs/v2/docs.json
 *    Read endpoints are anonymous; an optional API key (header x-api-key) raises the rate limit:
 *      https://basisregisters.vlaanderen.be/apikey  and  https://basisregisters.vlaanderen.be/apikey/limieten
 *    Errors are RFC 7807 problem documents (application/problem+json), with validationErrors on 400.
 *
 * 2. Geopunt services on https://geo.api.vlaanderen.be (no key):
 *      Geolocation v4  https://geo.api.vlaanderen.be/geolocation/Help/V4   (suggestion, geocoding, reverse geocoding)
 *      CaPaKey v2      https://geo.api.vlaanderen.be/capakey/v2/Help       (cadastral parcels)
 *
 * Only GET requests exist in this client. The register's POST "acties" endpoints are for municipal
 * address administrators (OAuth scope dv_ar_adres_beheer) and are deliberately not wrapped.
 */

export const DEFAULT_REGISTER_URL = "https://api.basisregisters.vlaanderen.be";
export const DEFAULT_GEO_URL = "https://geo.api.vlaanderen.be";

export type QueryValue = string | number | boolean | undefined | null;
export type Query = Record<string, QueryValue>;
export type Service = "register" | "geo";

export interface BasisregistersConfig {
  /** Optional API key for api.basisregisters.vlaanderen.be. Empty = anonymous (shared 25 requests/second). */
  apiKey: string;
  registerBaseUrl: string;
  geoBaseUrl: string;
  timeoutMs: number;
  /** Wait before the single retry after an HTTP 429, when the server sends no Retry-After header. */
  retryDelayMs: number;
  fetchImpl?: typeof fetch;
}

export class BasisregistersError extends Error {
  constructor(
    message: string,
    readonly status?: number,
    readonly problem?: unknown,
  ) {
    super(message);
  }
}

export function resolveUrl(name: string, raw: string | undefined, fallback: string): string {
  const value = raw?.trim() || fallback;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new BasisregistersError(`${name} is not a valid URL: "${value}".`);
  }
  if (url.protocol !== "https:") throw new BasisregistersError(`${name} must use https.`);
  return url.origin + url.pathname.replace(/\/+$/, "");
}

export function configFromEnv(env: NodeJS.ProcessEnv = process.env): BasisregistersConfig {
  return {
    apiKey: env.BASISREGISTERS_API_KEY?.trim() ?? "",
    registerBaseUrl: resolveUrl("BASISREGISTERS_BASE_URL", env.BASISREGISTERS_BASE_URL, DEFAULT_REGISTER_URL),
    geoBaseUrl: resolveUrl("BASISREGISTERS_GEO_BASE_URL", env.BASISREGISTERS_GEO_BASE_URL, DEFAULT_GEO_URL),
    timeoutMs: 30_000,
    retryDelayMs: 500,
  };
}

const SERVICE_NAME: Record<Service, string> = { register: "Basisregisters Vlaanderen", geo: "Geopunt (geo.api.vlaanderen.be)" };

/** Turns an error answer into one readable line with the HTTP status and the vendor's own message. */
export function describeError(service: Service, status: number, statusText: string, problem: any, rawText: string): string {
  const parts: string[] = [];
  if (problem && typeof problem === "object") {
    if (typeof problem.title === "string" && problem.title) parts.push(problem.title.replace(/[.!]+$/, ""));
    if (typeof problem.detail === "string" && problem.detail) parts.push(problem.detail.replace(/[.!]+$/, ""));
    if (typeof problem.Message === "string" && problem.Message) parts.push(problem.Message.replace(/[.!]+$/, ""));
    const ve = problem.validationErrors;
    if (ve && typeof ve === "object") {
      for (const [field, errors] of Object.entries(ve)) {
        if (!Array.isArray(errors)) continue;
        for (const e of errors as any[]) {
          const where = field ? `${field}: ` : "";
          parts.push(`${where}${e?.reason ?? "invalid"}${e?.code ? ` (code ${e.code})` : ""}`.replace(/[.!]+$/, ""));
        }
      }
    }
  } else if (rawText.trim()) {
    parts.push(rawText.trim().slice(0, 300));
  }
  const vendor = parts.length ? parts.join(". ") : statusText || "no message";
  let hint = "";
  if (status === 429) {
    hint =
      service === "register"
        ? " The register limits requests per second; anonymous use shares one limit, and adresmatch has an extra limit shared by all keys. Set BASISREGISTERS_API_KEY (request one at https://basisregisters.vlaanderen.be/apikey) or wait a moment."
        : " Wait a moment before calling again.";
  } else if (status === 401 || status === 403) {
    hint = service === "register" ? " Check BASISREGISTERS_API_KEY, or remove it to call anonymously." : "";
  }
  return `${SERVICE_NAME[service]} returned HTTP ${status}: ${vendor}.${hint}`;
}

export function buildQuery(query: Query = {}): string {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(query)) {
    if (v === undefined || v === null || v === "") continue;
    p.set(k, String(v));
  }
  const s = p.toString();
  return s ? `?${s}` : "";
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export class BasisregistersClient {
  /** "service GET /path?query" for every request sent, in order. Used by tests and for debugging. */
  readonly calls: string[] = [];

  constructor(readonly config: BasisregistersConfig) {}

  get hasApiKey(): boolean {
    return Boolean(this.config.apiKey);
  }

  /** GET on the Basisregisters Vlaanderen API. `path` starts with /v2/. */
  register(path: string, query?: Query): Promise<any> {
    return this.get("register", path, query);
  }

  /** GET on geo.api.vlaanderen.be (Geolocation, CaPaKey). `path` starts with /geolocation/ or /capakey/. */
  geo(path: string, query?: Query): Promise<any> {
    return this.get("geo", path, query);
  }

  private async get(service: Service, path: string, query?: Query): Promise<any> {
    const base = service === "register" ? this.config.registerBaseUrl : this.config.geoBaseUrl;
    const url = `${base}${path}${buildQuery(query)}`;
    const headers: Record<string, string> = { Accept: "application/json" };
    // The key belongs to the register only; it is never sent to the Geopunt host.
    if (service === "register" && this.config.apiKey) headers["x-api-key"] = this.config.apiKey;
    const doFetch = this.config.fetchImpl ?? fetch;

    for (let attempt = 0; ; attempt++) {
      this.calls.push(`${service} GET ${path}${buildQuery(query)}`);
      let res: Response;
      try {
        res = await doFetch(url, { method: "GET", headers, signal: AbortSignal.timeout(this.config.timeoutMs) });
      } catch (e) {
        const why = e instanceof Error ? e.message : String(e);
        throw new BasisregistersError(`${SERVICE_NAME[service]} could not be reached (${why}).`);
      }
      const text = await res.text();
      // The vendor advises a short pause and one retry on 429. One retry, then the error surfaces.
      if (res.status === 429 && attempt === 0) {
        const ra = Number(res.headers.get("retry-after"));
        await sleep(Number.isFinite(ra) && ra > 0 ? Math.min(ra * 1000, 5000) : this.config.retryDelayMs);
        continue;
      }
      let data: any = null;
      if (text.trim()) {
        try {
          data = JSON.parse(text);
        } catch {
          data = null;
        }
      }
      if (!res.ok) {
        throw new BasisregistersError(describeError(service, res.status, res.statusText, data, text), res.status, data ?? text);
      }
      if (data === null && text.trim()) {
        throw new BasisregistersError(`${SERVICE_NAME[service]} returned HTTP ${res.status} with a body that is not JSON: ${text.trim().slice(0, 200)}`, res.status);
      }
      return data;
    }
  }
}
