/**
 * Minimal, read-only client for the TED Search API v3 of the EU Publications Office.
 *
 * Source of every name used here: the official OpenAPI document served at
 * https://api.ted.europa.eu/api-v3.yaml (operation `search`, schema
 * `PublicExpertSearchRequestV1` / `ExpertSearchResponse`), and the TED Developers'
 * Corner (https://ted.europa.eu/en/simap/developers-corner-for-reusers), which says
 * the search API "can be accessed anonymously". Checked December 2026.
 *
 * Only POST /v3/notices/search is ever called. The other v3 operations (submit,
 * validate, stop-publication, ...) need an eSender API key and are not reachable
 * through this client.
 */

export const DEFAULT_BASE_URL = "https://api.ted.europa.eu";
export const SEARCH_PATH = "/v3/notices/search";

/** Limits from the OpenAPI description of the pagination mode. */
export const MAX_NOTICES_PER_PAGE = 250;
export const MAX_FIELDS_PER_PAGE = 10_000;
export const MAX_RETRIEVABLE_NOTICES = 15_000;

export type Scope = "LATEST" | "ACTIVE" | "ALL";

/** Request body, field names exactly as in PublicExpertSearchRequestV1. */
export interface SearchRequest {
  query: string;
  fields: string[];
  page?: number;
  limit?: number;
  scope?: Scope;
  checkQuerySyntax?: boolean;
  paginationMode?: "PAGE_NUMBER" | "ITERATION";
  onlyLatestVersions?: boolean;
  iterationNextToken?: string;
}

/** Response body, field names exactly as in ExpertSearchResponse. */
export interface SearchResponse {
  notices: Record<string, unknown>[];
  totalNoticeCount: number | null;
  iterationNextToken: string | null;
  timedOut: boolean;
}

export interface TedConfig {
  baseUrl: string;
  timeoutMs: number;
  cacheSeconds: number;
  fetchImpl?: typeof fetch;
}

export class TedApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly type: string | null,
    readonly details: unknown,
  ) {
    super(message);
    this.name = "TedApiError";
  }
}

export function configFromEnv(env: Record<string, string | undefined> = process.env): TedConfig {
  const base = (env.E_PROCUREMENT_TED_BASE_URL ?? "").trim() || DEFAULT_BASE_URL;
  const cache = Number(env.E_PROCUREMENT_CACHE_SECONDS ?? "60");
  const timeout = Number(env.E_PROCUREMENT_TIMEOUT_MS ?? "30000");
  return {
    baseUrl: base.replace(/\/+$/, ""),
    cacheSeconds: Number.isFinite(cache) && cache >= 0 ? cache : 60,
    timeoutMs: Number.isFinite(timeout) && timeout > 0 ? timeout : 30_000,
  };
}

export class TedClient {
  readonly config: TedConfig;
  private readonly fetchImpl: typeof fetch;
  private readonly cache = new Map<string, { at: number; value: SearchResponse }>();

  constructor(config: TedConfig) {
    this.config = config;
    this.fetchImpl = config.fetchImpl ?? fetch;
  }

  get searchUrl(): string {
    return `${this.config.baseUrl}${SEARCH_PATH}`;
  }

  async search(request: SearchRequest): Promise<SearchResponse> {
    const limit = request.limit ?? 10;
    if (limit < 1 || limit > MAX_NOTICES_PER_PAGE) {
      throw new Error(`limit must be between 1 and ${MAX_NOTICES_PER_PAGE} (TED Search API limit).`);
    }
    if (request.fields.length * limit > MAX_FIELDS_PER_PAGE) {
      throw new Error(`fields x limit must stay at or below ${MAX_FIELDS_PER_PAGE} (TED Search API limit).`);
    }
    const body = JSON.stringify(request);
    const ttl = this.config.cacheSeconds * 1000;
    if (ttl > 0) {
      const hit = this.cache.get(body);
      if (hit && Date.now() - hit.at < ttl) return hit.value;
    }

    let res: Response;
    try {
      res = await this.fetchImpl(this.searchUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body,
        signal: AbortSignal.timeout(this.config.timeoutMs),
      });
    } catch (e) {
      const why = e instanceof Error ? e.message : String(e);
      throw new Error(`Could not reach the TED Search API at ${this.searchUrl}: ${why}`);
    }

    const text = await res.text();
    let json: any = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      json = null;
    }

    if (!res.ok) {
      // Live responses wrap the documented error object (QuerySyntaxErrorError, QueryUnknownFieldError, ...)
      // as { message, error: { type, location, ... } }; the OpenAPI file shows the inner object alone.
      const errorObj = json?.error && typeof json.error === "object" ? json.error : json && typeof json.type === "string" ? json : null;
      const type: string | null = typeof errorObj?.type === "string" ? errorObj.type : null;
      const vendorMessage: string =
        (typeof json?.message === "string" && json.message) || (text.slice(0, 500) || res.statusText || "no message");
      const location = errorObj?.location;
      const where = location && !/line \d+/.test(vendorMessage) ? ` (line ${location.beginLine}, column ${location.beginColumn})` : "";
      throw new TedApiError(
        `TED Search API returned HTTP ${res.status}${type ? ` ${type}` : ""}: ${vendorMessage}${where}`,
        res.status,
        type,
        errorObj,
      );
    }
    if (!json || !Array.isArray(json.notices)) {
      throw new TedApiError(
        `TED Search API returned HTTP ${res.status} without a notices array: ${text.slice(0, 300)}`,
        res.status,
        null,
        null,
      );
    }

    const value: SearchResponse = {
      notices: json.notices,
      totalNoticeCount: typeof json.totalNoticeCount === "number" ? json.totalNoticeCount : null,
      iterationNextToken: json.iterationNextToken ?? null,
      timedOut: Boolean(json.timedOut),
    };
    if (ttl > 0) this.cache.set(body, { at: Date.now(), value });
    return value;
  }
}
