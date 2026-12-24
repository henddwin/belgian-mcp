/**
 * Yesplan REST API client.
 *
 * Built from the official Yesplan manual, read 24 December 2026:
 * - REST API: https://manual.yesplan.be/en/developers/rest-api/
 * - Dataviews API: https://manual.yesplan.be/en/developers/dataviews/
 * - Developers overview: https://manual.yesplan.be/en/developers/
 * - API keys: https://manual.yesplan.be/en/guides/create-api-key/
 *
 * What those pages say, and what this file does with it:
 * - Every installation has its own address, https://<organization>.yesplan.be, and the API lives under /api/.
 * - "All requests need to include an API key as the value of an api_key URL query parameter." There is no header
 *   alternative in the manual, so this client adds api_key to the query string itself. Because the key is then part of
 *   the URL, it is redacted ("***") from every error message, every logged call and every URL handed back to a tool.
 * - No key or a bad key: 401. Missing permission for the user behind the key: 403. Rate limited: 429 with Retry-After.
 * - "The body of the response may or may not include further details on the error; and may or may not be parseable
 *   as JSON." Errors therefore carry the status and the body text as it came, shortened and redacted.
 * - Pagination: query resources answer {"pagination": {"next", "expires"}, "data": [...]}. The next page is fetched by
 *   GET on the "next" URL (completed with the api_key).
 *
 * One lock lives here, before any request leaves the process: PUT (the only modifying method the manual documents) is
 * refused unless YESPLAN_ALLOW_WRITE=1. One POST is allowed while writes are off: POST /api/dataviewresult/<id>/json,
 * which the Dataviews API documents as the way to request (compute) a dataview result. It reads data and changes
 * nothing in the installation. Every other POST is refused.
 */

export class YesplanError extends Error {
  constructor(
    message: string,
    readonly status?: number,
  ) {
    super(message);
  }
}

export interface YesplanConfig {
  apiKey: string;
  /** The installation's address, e.g. https://theater.yesplan.be. Always https on a subdomain of yesplan.be. */
  baseUrl: string;
  allowWrite: boolean;
  timeoutMs: number;
  fetchImpl?: typeof fetch;
}

/** The domain every installation lives on. The same domain goes into UPSTREAM_DOMAINS in hosted/src/app.ts. */
export const VENDOR_DOMAINS = ["yesplan.be"];
/** Yesplan's own sites on that domain, which are not customer installations. */
const NOT_INSTALLATIONS = ["www", "manual", "learning", "status"];

const USER_AGENT = "belgian-mcp-yesplan/0.1.0";

const flag = (v: string | undefined) => ["1", "true", "yes"].includes((v ?? "").trim().toLowerCase());

/**
 * Returns the installation origin (https://<organization>.yesplan.be) or "" when nothing is configured.
 * Refuses anything that is not https on a single subdomain of yesplan.be, so a configured or caller-sent URL can never
 * point the server (and the API key, which travels in the query string) at another host.
 */
export function normalizeBaseUrl(raw: string | undefined): string {
  const value = (raw ?? "").trim();
  if (!value) return "";
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new YesplanError(`YESPLAN_URL is not a valid URL: "${value}". Use your installation's address, e.g. https://yourorganization.yesplan.be.`);
  }
  const host = url.hostname.toLowerCase();
  const sub = host.endsWith(".yesplan.be") ? host.slice(0, -".yesplan.be".length) : "";
  const okHost = Boolean(sub) && /^[a-z0-9-]+$/.test(sub) && !NOT_INSTALLATIONS.includes(sub);
  const okPath = url.pathname === "/" || url.pathname === "";
  if (url.protocol !== "https:" || url.port || !okHost || !okPath || url.search || url.hash || url.username || url.password) {
    throw new YesplanError(
      "YESPLAN_URL must be an https address on yesplan.be (your installation, e.g. https://yourorganization.yesplan.be), without a port, path or query.",
    );
  }
  return url.origin;
}

export function configFromEnv(env: NodeJS.ProcessEnv = process.env): YesplanConfig {
  return {
    apiKey: env.YESPLAN_API_KEY?.trim() ?? "",
    baseUrl: normalizeBaseUrl(env.YESPLAN_URL),
    allowWrite: flag(env.YESPLAN_ALLOW_WRITE),
    timeoutMs: 30_000,
  };
}

export type Query = Record<string, string | number | boolean | undefined>;

export interface RequestOptions {
  /** Query parameters. `true` sends a bare flag (e.g. ?valuesonly), as the manual's examples do. */
  query?: Query;
  /** Sent as application/json. */
  json?: unknown;
}

export interface YesplanResponse {
  status: number;
  headers: Headers;
  /** Parsed JSON, or null for an empty body (204). */
  body: any;
}

/** Builds a query string. Empty values are skipped; `true` becomes a bare flag such as `summarized`. */
export function buildQuery(query: Query = {}): string {
  const parts: string[] = [];
  for (const [k, v] of Object.entries(query)) {
    if (v === undefined || v === "" || v === false) continue;
    if (v === true) parts.push(encodeURIComponent(k));
    else parts.push(`${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`);
  }
  return parts.length ? `?${parts.join("&")}` : "";
}

/**
 * Encodes a Yesplan query (e.g. `date:28-03-2013`, `name:"The Film Festival"`) for use as one path segment. Colons
 * stay readable as in the manual's examples; everything else that is not URL-safe is percent-encoded.
 */
export function encodeQuerySegment(q: string): string {
  return encodeURIComponent(q).replace(/%3A/gi, ":");
}

const DATAVIEW_REQUEST = /^\/api\/dataviewresult\/[A-Za-z0-9-]+\/json$/;

export class YesplanClient {
  /** "METHOD path" of every request sent, for tests and debugging. Never contains the key. */
  readonly calls: string[] = [];

  constructor(readonly config: YesplanConfig) {}

  get configured(): boolean {
    return Boolean(this.config.apiKey && this.config.baseUrl);
  }

  /** Replaces the API key wherever it might appear in a text. */
  redact(text: string): string {
    const key = this.config.apiKey;
    if (!key) return text;
    let out = text.split(key).join("***");
    const enc = encodeURIComponent(key);
    if (enc !== key) out = out.split(enc).join("***");
    return out;
  }

  private assertConfigured() {
    const missing = [!this.config.baseUrl && "YESPLAN_URL", !this.config.apiKey && "YESPLAN_API_KEY"].filter(Boolean);
    if (missing.length) {
      throw new YesplanError(
        `Yesplan is not connected yet: ${missing.join(" and ")} ${missing.length > 1 ? "are" : "is"} not set. ` +
          "YESPLAN_URL is your installation's address (https://yourorganization.yesplan.be). An administrator creates the key under " +
          "System Settings > Integrations > API Keys, for a dedicated non-administrator user.",
      );
    }
  }

  /**
   * Turns a page URL that Yesplan returned in pagination.next back into a path and query on the configured
   * installation. Refuses any other host. Any api_key in it is dropped; request() adds ours.
   */
  pageUrlToPath(pageUrl: string): { path: string; query: Query } {
    let u: URL;
    try {
      u = new URL(pageUrl);
    } catch {
      throw new YesplanError("next_page is not a valid URL. Pass the next_page value exactly as an earlier call returned it.");
    }
    if (!this.config.baseUrl || u.origin !== this.config.baseUrl || !u.pathname.startsWith("/api/")) {
      throw new YesplanError(`Refused: next_page must be a URL under ${this.config.baseUrl || "the configured YESPLAN_URL"}/api/.`);
    }
    const query: Query = {};
    for (const [k, v] of u.searchParams) if (k !== "api_key") query[k] = v === "" ? true : v;
    return { path: u.pathname, query };
  }

  /** Strips the api_key from a URL returned by Yesplan before it goes back to a tool result. */
  publicUrl(url: unknown): string | null {
    if (typeof url !== "string" || !url) return null;
    try {
      const u = new URL(url);
      u.searchParams.delete("api_key");
      return this.redact(u.toString());
    } catch {
      return this.redact(url);
    }
  }

  /** Authenticated call. Path starts with /api/. */
  async request(method: "GET" | "POST" | "PUT", path: string, opts: RequestOptions = {}): Promise<YesplanResponse> {
    if (!path.startsWith("/api/") || path.includes("..")) throw new YesplanError(`Refused: unexpected Yesplan path ${path}.`);
    if (method === "PUT" && !this.config.allowWrite) {
      throw new YesplanError(`Refused: PUT ${path} changes data in Yesplan and YESPLAN_ALLOW_WRITE is not set to 1.`);
    }
    if (method === "POST" && !DATAVIEW_REQUEST.test(path)) {
      throw new YesplanError(`Refused: POST ${path} is not a dataview result request, the only POST this server sends.`);
    }
    this.assertConfigured();
    const label = `${method} ${path}`;
    const query = { ...(opts.query ?? {}), api_key: this.config.apiKey };
    const url = `${this.config.baseUrl}${path}${buildQuery(query)}`;

    const headers: Record<string, string> = { Accept: "application/json", "User-Agent": USER_AGENT };
    let body: string | undefined;
    if (opts.json !== undefined) {
      headers["Content-Type"] = "application/json";
      body = JSON.stringify(opts.json);
    }

    const doFetch = this.config.fetchImpl ?? fetch;
    this.calls.push(this.redact(label));
    let res: Response;
    try {
      res = await doFetch(url, { method, headers, body, signal: AbortSignal.timeout(this.config.timeoutMs) });
    } catch (e) {
      throw new YesplanError(this.redact(`Network error calling Yesplan (${label}): ${e instanceof Error ? e.message : e}`));
    }

    const text = await res.text();
    if (!res.ok) throw this.toError(res, text, label);
    let parsed: any = null;
    if (text.trim()) {
      try {
        parsed = JSON.parse(text);
      } catch {
        throw new YesplanError(this.redact(`Yesplan returned HTTP ${res.status} with a body that is not JSON for ${label}.`), res.status);
      }
    }
    return { status: res.status, headers: res.headers, body: parsed };
  }

  /** The manual says error bodies may or may not be JSON, so the status and body text are passed on as they came. */
  private toError(res: Response, text: string, label: string): YesplanError {
    let detail = text.trim().slice(0, 300) || "no error body";
    let hint = "";
    if (res.status === 401) {
      hint = " The API key is missing or not valid: check YESPLAN_API_KEY (System Settings > Integrations > API Keys).";
    } else if (res.status === 403) {
      hint = " The user behind this API key lacks the permission for this data (System Settings > Users > Permission Templates).";
    } else if (res.status === 404) {
      hint = " Nothing exists at this address: check the id, the query syntax, or (for a dataview result) whether it expired.";
    } else if (res.status === 429) {
      const wait = res.headers.get("Retry-After");
      hint = ` Yesplan rate limited this call${wait ? `; retry after ${wait} seconds` : ""}. Query URLs cost more than id URLs.`;
    }
    return new YesplanError(this.redact(`Yesplan returned HTTP ${res.status} for ${label}: ${detail}.${hint}`), res.status);
  }
}
