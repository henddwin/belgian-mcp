/**
 * Kiyoh (and its sister platform Klantenvertellen) REST client.
 *
 * Built from Kiyoh's own API documentation, published by Kiyoh on its knowledge base (eKomi Confluence, space KB,
 * "API Documentation"), read on 24 December 2026:
 * - "Review Publishing API: reviews en statistieken ophalen", kiyoh-review-publication-api.pdf, Kiyoh, November 2026,
 *   attached to https://ekomi01.atlassian.net/wiki/spaces/KB/pages/3130327053/KV+Kiyoh+Publishing+API
 * - "Review invite interface, Version 2.2", KV&Kiyoh_Review_Invite_API_V2.2.pdf, attached to
 *   https://ekomi01.atlassian.net/wiki/spaces/KB/pages/3131146248/KV+Kiyoh+Invite+API
 *
 * What those pages say, and this file follows:
 * - Hosts: https://www.kiyoh.com for Kiyoh (tenant 98) and https://www.klantenvertellen.nl for Klantenvertellen
 *   (tenant 99). All calls over HTTPS. The tenant comes from the token, not from a query parameter.
 * - Every call sends the token in the header "X-Publication-Api-Token". The same token serves the Invite and the
 *   Publication API; the customer finds it in the Kiyoh dashboard under Invite > Extra options.
 * - Errors are JSON {httpCode, errorCode, id, detailedError: [{errorCode, message}]}; 400 for bad or missing dates
 *   (INVALID_DATE, DATE_OUT_OF_RANGE) or a missing locationId, 401 for a bad token, role or location group.
 * - No numeric rate limit is documented. Kiyoh asks callers to cache and not to retry endlessly when the API is down.
 *
 * One lock lives here, before any request leaves the process: anything other than GET is refused unless
 * KIYOH_ALLOW_WRITE=1. Keep that lock even when the tools are gated too.
 */

export class KiyohError extends Error {
  constructor(
    message: string,
    readonly status?: number,
    readonly code?: string,
  ) {
    super(message);
  }
}

export type KiyohPlatform = "kiyoh" | "klantenvertellen";

export interface KiyohConfig {
  apiToken: string;
  /** Default location (account) id, used when a tool call does not name one. May be empty. */
  locationId: string;
  platform: KiyohPlatform;
  allowWrite: boolean;
  timeoutMs: number;
  fetchImpl?: typeof fetch;
}

/** The two documented hosts. The base URL is chosen from this table only; no variable can point elsewhere. */
export const PLATFORM_HOSTS: Record<KiyohPlatform, string> = {
  kiyoh: "https://www.kiyoh.com",
  klantenvertellen: "https://www.klantenvertellen.nl",
};

const USER_AGENT = "belgian-mcp-kiyoh/0.1.0";

const flag = (v: string | undefined) => ["1", "true", "yes"].includes((v ?? "").trim().toLowerCase());

/** Empty means Kiyoh. Anything other than the two documented platforms is refused. */
export function parsePlatform(raw: string | undefined): KiyohPlatform {
  const value = (raw ?? "").trim().toLowerCase();
  if (!value) return "kiyoh";
  if (value === "kiyoh" || value === "klantenvertellen") return value;
  throw new KiyohError(`KIYOH_PLATFORM must be "kiyoh" or "klantenvertellen" (got "${raw}"). Leave it empty for Kiyoh.`);
}

export function configFromEnv(env: NodeJS.ProcessEnv = process.env): KiyohConfig {
  return {
    apiToken: env.KIYOH_API_TOKEN?.trim() ?? "",
    locationId: env.KIYOH_LOCATION_ID?.trim() ?? "",
    platform: parsePlatform(env.KIYOH_PLATFORM),
    allowWrite: flag(env.KIYOH_ALLOW_WRITE),
    timeoutMs: 30_000,
  };
}

export type Query = Record<string, string | number | boolean | undefined>;

export interface RequestOptions {
  query?: Query;
  /** Sent as application/json. */
  json?: unknown;
}

export interface KiyohResponse {
  status: number;
  headers: Headers;
  /** Parsed JSON, or null for an empty body. */
  body: any;
}

export function buildQuery(query: Query = {}): string {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(query)) if (v !== undefined && v !== "") p.append(k, String(v));
  const s = p.toString();
  return s ? `?${s}` : "";
}

export class KiyohClient {
  /** "METHOD path" of every request sent, for tests and debugging. Never contains secrets. */
  readonly calls: string[] = [];

  constructor(readonly config: KiyohConfig) {}

  get apiUrl(): string {
    return PLATFORM_HOSTS[this.config.platform];
  }

  get configured(): boolean {
    return Boolean(this.config.apiToken);
  }

  private assertConfigured() {
    if (!this.config.apiToken) {
      throw new KiyohError(
        "Kiyoh is not connected yet: KIYOH_API_TOKEN is not set. Copy the API token from the Kiyoh dashboard under Invite > Extra options.",
      );
    }
  }

  /** The location id from the tool call, else KIYOH_LOCATION_ID, else a clear error. */
  location(fromCall: string | undefined): string {
    const id = (fromCall ?? "").trim() || this.config.locationId;
    if (!id) {
      throw new KiyohError(
        "No location id: pass location_id, or set KIYOH_LOCATION_ID. kiyoh_list_updated_locations lists the location ids this token can see.",
      );
    }
    return id;
  }

  /** Authenticated call. Path starts with /v1/publication/ or /v1/invite/. */
  async request(method: "GET" | "POST", path: string, opts: RequestOptions = {}): Promise<KiyohResponse> {
    if (!path.startsWith("/v1/publication/") && !path.startsWith("/v1/invite/")) {
      throw new KiyohError(`Refused: unexpected Kiyoh path ${path}.`);
    }
    if (method !== "GET" && !this.config.allowWrite) {
      throw new KiyohError(`Refused: ${method} ${path} changes data in Kiyoh and KIYOH_ALLOW_WRITE is not set to 1.`);
    }
    this.assertConfigured();
    const label = `${method} ${path}`;
    const url = `${this.apiUrl}${path}${buildQuery(opts.query)}`;

    const headers: Record<string, string> = {
      "X-Publication-Api-Token": this.config.apiToken,
      Accept: "application/json",
      "User-Agent": USER_AGENT,
    };
    let body: string | undefined;
    if (opts.json !== undefined) {
      headers["Content-Type"] = "application/json";
      body = JSON.stringify(opts.json);
    }

    const doFetch = this.config.fetchImpl ?? fetch;
    this.calls.push(label);
    let res: Response;
    try {
      res = await doFetch(url, { method, headers, body, signal: AbortSignal.timeout(this.config.timeoutMs) });
    } catch (e) {
      throw new KiyohError(`Network error calling Kiyoh (${label}): ${e instanceof Error ? e.message : e}`);
    }

    const text = await res.text();
    let parsed: any = null;
    if (text.trim()) {
      try {
        parsed = JSON.parse(text);
      } catch {
        if (res.ok) throw new KiyohError(`Kiyoh returned HTTP ${res.status} with a body that is not JSON for ${label}.`, res.status);
      }
    }
    if (!res.ok) throw this.toError(res, parsed, text, label);
    return { status: res.status, headers: res.headers, body: parsed };
  }

  /** Reads the documented error body {httpCode, errorCode, id, detailedError: [{errorCode, message}]} as it is. */
  private toError(res: Response, body: any, text: string, label: string): KiyohError {
    const code = typeof body?.errorCode === "string" ? body.errorCode : undefined;
    const details: any[] = Array.isArray(body?.detailedError) ? body.detailedError : body?.detailedError ? [body.detailedError] : [];
    const detailText = details
      .map((d) => [d?.errorCode, d?.message].filter((x) => typeof x === "string" && x).join(": "))
      .filter(Boolean)
      .join("; ");
    let detail = [code, detailText].filter(Boolean).join(" (") + (code && detailText ? ")" : "");
    if (!detail) detail = text.trim().slice(0, 300) || "no error body";
    let hint = "";
    if (res.status === 401 || res.status === 403) {
      hint =
        " Check KIYOH_API_TOKEN (Kiyoh dashboard, Invite > Extra options), that KIYOH_PLATFORM matches the platform the account lives on, and that the token belongs to this location or group.";
    } else if (res.status === 400 && /DATE/.test(`${code ?? ""} ${detailText}`)) {
      hint = " Dates are YYYY-MM-DD or YYYY-MM-DDTHH:mm:ss.SSSZ; a date too far back can be refused.";
    } else if (res.status === 429 || res.status >= 500) {
      hint = " Kiyoh asks callers not to retry endlessly: wait and try again later.";
    }
    return new KiyohError(`Kiyoh returned HTTP ${res.status} for ${label}: ${detail}.${hint}`, res.status, code);
  }
}
