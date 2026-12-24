/**
 * Minimal, read-only client for the VDAB open data APIs.
 *
 * Two API products on VDAB's open data developer portal (https://developer.vdab.be/opendata/),
 * both behind the same IBM API Connect gateway and the same kind of key:
 *   competent: https://api.vdab.be/services/opendata/competent/v2   ("Competent 2", API version 4.0.0)
 *   events:    https://api.vdab.be/services/opendata/evenementen/v1 ("VDAB evenementen", API version 1.0.0)
 *
 * Paths, parameters, the X-IBM-Client-Id header and the response fields come from the OpenAPI files the portal
 * publishes under "API-specificaties downloaden" (fetched 2026-12-24) and from VDAB's example
 * "Voorbeeld voor testing - Competent 2 API" (September 2025).
 *
 * Both APIs only offer GET. This client can only send GET, so nothing at VDAB can be changed through it.
 *
 * VDAB's vacancy, training (Vind een opleiding), profile and reference APIs live on a different portal
 * (developer.vdab.be/openservices) and need a signed partner agreement. They are not wrapped here.
 */

export const DEFAULT_COMPETENT_BASE_URL = "https://api.vdab.be/services/opendata/competent/v2";
export const DEFAULT_EVENTS_BASE_URL = "https://api.vdab.be/services/opendata/evenementen/v1";
export const KEY_HEADER = "X-IBM-Client-Id";
/** Upper bound on cached answers per process. */
export const MAX_CACHE_ENTRIES = 500;

export type Api = "competent" | "events";
export type QueryValue = string | number | boolean | string[] | undefined;
export type Query = Record<string, QueryValue>;

export interface VdabConfig {
  apiKey: string;
  competentBaseUrl: string;
  eventsBaseUrl: string;
  /** How long identical answers may be reused. 0 turns the cache off. */
  cacheSeconds: number;
  timeoutMs: number;
  fetchImpl?: typeof fetch;
}

export class VdabError extends Error {
  constructor(
    message: string,
    /** HTTP status from VDAB, when the request got that far. */
    readonly status?: number,
  ) {
    super(message);
    this.name = "VdabError";
  }
}

function trimSlash(s: string): string {
  return s.replace(/\/+$/, "");
}

export function configFromEnv(env: NodeJS.ProcessEnv = process.env): VdabConfig {
  const cache = Number(env.VDAB_CACHE_SECONDS ?? 300);
  return {
    apiKey: env.VDAB_API_KEY?.trim() ?? "",
    competentBaseUrl: trimSlash(env.VDAB_COMPETENT_BASE_URL?.trim() || DEFAULT_COMPETENT_BASE_URL),
    eventsBaseUrl: trimSlash(env.VDAB_EVENTS_BASE_URL?.trim() || DEFAULT_EVENTS_BASE_URL),
    cacheSeconds: Number.isFinite(cache) && cache >= 0 ? cache : 300,
    timeoutMs: 30_000,
  };
}

/** Build "/releases/current/skills/abc" from segments; every segment is URL-encoded. */
export function buildPath(...segments: (string | number)[]): string {
  return "/" + segments.map((s) => encodeURIComponent(String(s))).join("/");
}

/**
 * The vendor's own message from an error body.
 * The gateway sends {httpCode, httpMessage, moreInformation} (seen live on a request without key);
 * the Competent backend sends {id, messages: [...]} (documented in the OpenAPI file);
 * the events API documents {code, message}.
 */
export function vendorMessage(body: string): string {
  const text = body.trim();
  if (!text) return "";
  try {
    const j = JSON.parse(text);
    if (j && typeof j === "object") {
      if (Array.isArray((j as any).messages) && (j as any).messages.length) return (j as any).messages.join(" ");
      const parts: string[] = [];
      for (const k of ["httpMessage", "moreInformation", "message", "error", "detail", "title"]) {
        const v = (j as any)[k];
        if (typeof v === "string" && v && !parts.includes(v)) parts.push(v);
      }
      if (parts.length) return parts.join(": ");
    }
  } catch {
    // not JSON: fall through to the raw text
  }
  return text.length > 500 ? `${text.slice(0, 500)}...` : text;
}

function hint(status: number): string {
  if (status === 401) {
    return " Check VDAB_API_KEY: it must be the API key (client ID) of an application registered on https://developer.vdab.be/opendata/.";
  }
  if (status === 403) {
    return " The key is known but the application may not be subscribed to this API product (Competent 2 or Evenementen) on the open data portal.";
  }
  if (status === 404) return " The release number or ID does not exist (anymore). Use release 'current' or list releases first.";
  if (status === 429) return " VDAB's Developer plan allows 2000 calls per minute per API. Wait before trying again.";
  return "";
}

export class VdabClient {
  private readonly cache = new Map<string, { expires: number; value: any }>();
  /** Every request URL sent, for tests and debugging. Never contains the key. */
  readonly calls: string[] = [];

  constructor(readonly config: VdabConfig) {}

  get configured(): boolean {
    return Boolean(this.config.apiKey);
  }

  private baseUrl(api: Api): string {
    return api === "competent" ? this.config.competentBaseUrl : this.config.eventsBaseUrl;
  }

  /** Query string with repeated keys for arrays (OpenAPI style form, explode true). */
  static queryString(query: Query): string {
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(query)) {
      if (v === undefined || v === "") continue;
      if (Array.isArray(v)) for (const item of v) qs.append(k, item);
      else qs.set(k, String(v));
    }
    return qs.size ? `?${qs.toString()}` : "";
  }

  /** GET one resource and return the parsed JSON. */
  async get(api: Api, path: string, query: Query = {}): Promise<any> {
    if (!this.config.apiKey) {
      throw new VdabError(
        "VDAB is not connected yet: VDAB_API_KEY is not set. Create a free account on https://developer.vdab.be/opendata/, register an application, subscribe it to Competent 2 and Evenementen, and put the application's API key in the server's environment.",
      );
    }
    const url = `${this.baseUrl(api)}${path}${VdabClient.queryString(query)}`;
    const ttl = this.config.cacheSeconds * 1000;
    const hit = this.cache.get(url);
    if (ttl > 0 && hit && hit.expires > Date.now()) return hit.value;

    this.calls.push(url);
    const fetchImpl = this.config.fetchImpl ?? fetch;
    let res: Response;
    try {
      res = await fetchImpl(url, {
        method: "GET",
        headers: {
          Accept: api === "competent" ? "application/hal+json, application/json" : "application/json",
          [KEY_HEADER]: this.config.apiKey,
        },
        signal: AbortSignal.timeout(this.config.timeoutMs),
      });
    } catch (e) {
      const reason = e instanceof Error ? e.message : String(e);
      throw new VdabError(`Could not reach VDAB (${this.baseUrl(api)}): ${reason}`);
    }
    const body = await res.text();
    if (!res.ok) {
      const msg = vendorMessage(body);
      throw new VdabError(`VDAB answered HTTP ${res.status}${msg ? `: ${msg}` : ""}.${hint(res.status)}`, res.status);
    }
    let value: any;
    try {
      value = body.trim() ? JSON.parse(body) : null;
    } catch {
      throw new VdabError(`VDAB answered HTTP ${res.status} with a body that is not JSON: ${body.slice(0, 200)}`, res.status);
    }
    if (ttl > 0) {
      // Keep a long-running HTTP server from growing without bound: drop expired entries, then the oldest.
      if (this.cache.size >= MAX_CACHE_ENTRIES) {
        const now = Date.now();
        for (const [k, v] of this.cache) if (v.expires <= now) this.cache.delete(k);
        while (this.cache.size >= MAX_CACHE_ENTRIES) this.cache.delete(this.cache.keys().next().value as string);
      }
      this.cache.set(url, { expires: Date.now() + ttl, value });
    }
    return value;
  }
}
