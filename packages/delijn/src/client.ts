/**
 * Minimal, read-only client for the De Lijn Open Data API (v1).
 *
 * Two APIs behind the same Azure API Management gateway and the same subscription key:
 *   core:   https://api.delijn.be/DLKernOpenData/api/v1   ("Open Data V1 Core API")
 *   search: https://api.delijn.be/DLZoekOpenData/v1        ("Open Data V1 Search API")
 *
 * Paths, parameters and response fields were taken from the OpenAPI definitions the
 * developer portal at https://data.delijn.be publishes (fetched 2026-12-15, re-checked 2026-12-24).
 *
 * The client only knows how to send GET. Both APIs are GET-only, so nothing can be changed.
 */

export const DEFAULT_CORE_BASE_URL = "https://api.delijn.be/DLKernOpenData/api/v1";
export const DEFAULT_SEARCH_BASE_URL = "https://api.delijn.be/DLZoekOpenData/v1";
export const KEY_HEADER = "Ocp-Apim-Subscription-Key";

export type Api = "core" | "search";
export type QueryValue = string | number | boolean | undefined;
export type Query = Record<string, QueryValue>;

export interface DeLijnConfig {
  subscriptionKey: string;
  coreBaseUrl: string;
  searchBaseUrl: string;
  /** How long answers that are not real-time may be reused. 0 turns the cache off. */
  cacheSeconds: number;
  timeoutMs: number;
  fetchImpl?: typeof fetch;
}

export class DeLijnError extends Error {
  constructor(
    message: string,
    /** HTTP status from De Lijn, when the request got that far. */
    readonly status?: number,
  ) {
    super(message);
    this.name = "DeLijnError";
  }
}

function trimSlash(s: string): string {
  return s.replace(/\/+$/, "");
}

export function configFromEnv(env: NodeJS.ProcessEnv = process.env): DeLijnConfig {
  const cache = Number(env.DELIJN_CACHE_SECONDS ?? 300);
  return {
    subscriptionKey: env.DELIJN_SUBSCRIPTION_KEY?.trim() ?? "",
    coreBaseUrl: trimSlash(env.DELIJN_CORE_BASE_URL?.trim() || DEFAULT_CORE_BASE_URL),
    searchBaseUrl: trimSlash(env.DELIJN_SEARCH_BASE_URL?.trim() || DEFAULT_SEARCH_BASE_URL),
    cacheSeconds: Number.isFinite(cache) && cache >= 0 ? cache : 300,
    timeoutMs: 30_000,
  };
}

/** Build "/haltes/3/303980/real-time" from segments; every segment is URL-encoded. */
export function buildPath(...segments: (string | number)[]): string {
  return "/" + segments.map((s) => encodeURIComponent(String(s))).join("/");
}

/** The vendor's own message from an error body: APIM sends {statusCode, message}, the backend may send other JSON or text. */
export function vendorMessage(body: string): string {
  const text = body.trim();
  if (!text) return "";
  try {
    const j = JSON.parse(text);
    if (j && typeof j === "object") {
      for (const k of ["message", "omschrijving", "error", "detail", "title"]) {
        if (typeof (j as any)[k] === "string" && (j as any)[k]) return (j as any)[k];
      }
    }
  } catch {
    // not JSON: fall through to the raw text
  }
  return text.length > 500 ? `${text.slice(0, 500)}...` : text;
}

function hint(status: number): string {
  if (status === 401) {
    return " Check DELIJN_SUBSCRIPTION_KEY: it must be the primary or secondary key of an active subscription to the product \"Open Data Free Subscribe Here\" on data.delijn.be.";
  }
  if (status === 403) return " The key is valid but may be out of quota or not subscribed to this API.";
  if (status === 429) return " De Lijn applies call limits per subscription. Wait before trying again, or ask De Lijn for a higher limit.";
  return "";
}

export class DeLijnClient {
  private readonly cache = new Map<string, { expires: number; value: any }>();
  /** Every request path sent, for tests and debugging. Never contains the key. */
  readonly calls: string[] = [];

  constructor(readonly config: DeLijnConfig) {}

  get configured(): boolean {
    return Boolean(this.config.subscriptionKey);
  }

  private baseUrl(api: Api): string {
    return api === "core" ? this.config.coreBaseUrl : this.config.searchBaseUrl;
  }

  /**
   * GET one resource and return the parsed JSON.
   * `cache: false` is for real-time answers, which must never be reused.
   */
  async get(api: Api, path: string, query: Query = {}, opts: { cache?: boolean } = {}): Promise<any> {
    if (!this.config.subscriptionKey) {
      throw new DeLijnError(
        "De Lijn is not connected yet: DELIJN_SUBSCRIPTION_KEY is not set. Create a free account on https://data.delijn.be, subscribe to the product \"Open Data Free Subscribe Here\" and put the key in the server's environment.",
      );
    }
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(query)) if (v !== undefined && v !== "") qs.set(k, String(v));
    const suffix = qs.size ? `?${qs.toString()}` : "";
    const url = `${this.baseUrl(api)}${path}${suffix}`;

    const ttl = opts.cache === false ? 0 : this.config.cacheSeconds * 1000;
    const hit = this.cache.get(url);
    if (ttl > 0 && hit && hit.expires > Date.now()) return hit.value;

    const doFetch = this.config.fetchImpl ?? fetch;
    this.calls.push(`${api}:${path}${suffix}`);
    let res: Response;
    try {
      res = await doFetch(url, {
        method: "GET",
        headers: { [KEY_HEADER]: this.config.subscriptionKey, Accept: "application/json" },
        signal: AbortSignal.timeout(this.config.timeoutMs),
      });
    } catch (e) {
      throw new DeLijnError(`Network error calling De Lijn (GET ${path}): ${e instanceof Error ? e.message : e}`);
    }
    const text = await res.text();
    if (!res.ok) {
      const msg = vendorMessage(text) || res.statusText || "no message";
      const retry = res.headers.get("Retry-After");
      throw new DeLijnError(
        `De Lijn returned HTTP ${res.status} for GET ${path}: ${msg}${retry ? ` (Retry-After: ${retry}s)` : ""}${hint(res.status)}`,
        res.status,
      );
    }
    if (!text.trim()) return null;
    let value: any;
    try {
      value = JSON.parse(text);
    } catch {
      throw new DeLijnError(`De Lijn returned HTTP ${res.status} with a body that is not JSON for GET ${path}.`, res.status);
    }
    if (ttl > 0) this.cache.set(url, { expires: Date.now() + ttl, value });
    return value;
  }
}
