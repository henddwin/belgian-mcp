/**
 * Minimal, read-only client for the Vlaamse Codex Open Data API.
 *
 * Paths, parameters and response models come from the published Swagger 2.0 description at
 * https://codex.opendata.api.vlaanderen.be/swagger/docs/v1 (UI: https://codex.opendata.api.vlaanderen.be/docs/),
 * fetched 2026-12-24, and from the release notes at https://codex.vlaanderen.be/apireleasenotes.aspx.
 *
 * The API is public: no key, no account, no auth header. It has no data-changing operations at all.
 * Two operations use POST only to carry a search body (GeavanceerdZoeken) or an id list; this client
 * allows POST for the advanced search alone.
 */

export const DEFAULT_BASE_URL = "https://codex.opendata.api.vlaanderen.be";

/** POST paths this client may call. They are searches; nothing is written. */
const ALLOWED_POST_PATHS = new Set(["/api/WetgevingDocument/GeavanceerdZoeken"]);

export interface CodexConfig {
  baseUrl: string;
  timeoutMs: number;
  /** Cache identical GET answers for N seconds. 0 = off. */
  cacheSeconds: number;
  fetchImpl?: typeof fetch;
}

export function configFromEnv(env: NodeJS.ProcessEnv = process.env): CodexConfig {
  const cache = Number(env.VLAAMSE_CODEX_CACHE_SECONDS ?? "300");
  const timeout = Number(env.VLAAMSE_CODEX_TIMEOUT_MS ?? "30000");
  return {
    baseUrl: (env.VLAAMSE_CODEX_BASE_URL || DEFAULT_BASE_URL).replace(/\/+$/, ""),
    cacheSeconds: Number.isFinite(cache) && cache >= 0 ? cache : 300,
    timeoutMs: Number.isFinite(timeout) && timeout > 0 ? timeout : 30000,
  };
}

/** An error answer from the Codex API, with the HTTP status and the API's own message. */
export class CodexApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly vendorMessage: string,
    public readonly method: string,
    public readonly path: string,
  ) {
    super(`Vlaamse Codex API returned HTTP ${status} for ${method} ${path}${vendorMessage ? `: ${vendorMessage}` : " (empty body)"}`);
    this.name = "CodexApiError";
  }
}

export type Query = Record<string, string | number | boolean | undefined | null>;

/**
 * The API answers errors in three observed shapes: a bare JSON string
 * ("Article '1' was not found ..."), an ASP.NET object ({"Message": "..."}), or an empty body.
 */
export function vendorMessage(body: string): string {
  const t = body.trim();
  if (!t) return "";
  try {
    const j = JSON.parse(t);
    if (typeof j === "string") return j;
    if (j && typeof j === "object") {
      const parts = [j.Message, j.MessageDetail, j.ExceptionMessage].filter((x) => typeof x === "string" && x);
      if (parts.length) return parts.join(" ");
    }
    return t.slice(0, 500);
  } catch {
    return t.slice(0, 500);
  }
}

export class CodexClient {
  private cache = new Map<string, { at: number; value: unknown }>();
  constructor(public readonly config: CodexConfig) {}

  /** Always true: the API needs no credentials. Kept so /health reads like the other servers. */
  get configured(): boolean {
    return true;
  }

  url(path: string, query: Query = {}): string {
    const u = new URL(this.config.baseUrl + path);
    for (const [k, v] of Object.entries(query)) {
      if (v === undefined || v === null || v === "") continue;
      u.searchParams.set(k, String(v));
    }
    return u.toString();
  }

  async get<T = any>(path: string, query: Query = {}): Promise<T> {
    const url = this.url(path, query);
    const ttl = this.config.cacheSeconds * 1000;
    if (ttl > 0) {
      const hit = this.cache.get(url);
      if (hit && Date.now() - hit.at < ttl) return hit.value as T;
    }
    const value = await this.request<T>("GET", path, url);
    if (ttl > 0) {
      this.cache.set(url, { at: Date.now(), value });
      if (this.cache.size > 500) this.cache.delete(this.cache.keys().next().value as string);
    }
    return value;
  }

  async post<T = any>(path: string, body: unknown, query: Query = {}): Promise<T> {
    if (!ALLOWED_POST_PATHS.has(path)) throw new Error(`Refused: POST ${path} is not on this read-only client's allowlist.`);
    return this.request<T>("POST", path, this.url(path, query), body);
  }

  private async request<T>(method: "GET" | "POST", path: string, url: string, body?: unknown): Promise<T> {
    const doFetch = this.config.fetchImpl ?? fetch;
    const headers: Record<string, string> = { Accept: "application/json" };
    if (body !== undefined) headers["Content-Type"] = "application/json";
    let res: Response;
    try {
      res = await doFetch(url, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(this.config.timeoutMs),
      });
    } catch (e) {
      const why = e instanceof Error ? e.message : String(e);
      throw new Error(`Could not reach the Vlaamse Codex API (${method} ${path}): ${why}`);
    }
    const text = await res.text();
    if (!res.ok) throw new CodexApiError(res.status, vendorMessage(text), method, path);
    if (!text.trim()) throw new Error(`Vlaamse Codex API returned an empty body for ${method} ${path} (HTTP ${res.status}).`);
    try {
      return JSON.parse(text) as T;
    } catch {
      throw new Error(`Vlaamse Codex API returned a non-JSON body for ${method} ${path} (HTTP ${res.status}): ${text.slice(0, 200)}`);
    }
  }
}
