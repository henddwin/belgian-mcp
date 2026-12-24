/**
 * Tellent Recruitee ATS API client.
 *
 * Built from the official Recruitee API documentation, read on 24 December 2026:
 * - Getting started (https://docs.recruitee.com/reference/getting-started, page updated 15 December 2026):
 *   base URL https://api.recruitee.com, every path starts with /c/<company_id>/, and every call sends the user's
 *   personal API token as "Authorization: Bearer <token>". Tokens are made per user and per company under
 *   Settings > Apps and plugins > API tokens and carry exactly that user's permissions. 1000 requests per minute per
 *   token.
 * - "API Changes: /offers refactor and rate limiting" (Tellent PDF linked from
 *   https://support.recruitee.com/en/articles/12087172-upcoming-changes-to-your-custom-api-integrations): a 429 status
 *   when the limit is exceeded, with an x-ratelimit header on the remaining quota.
 * - Error bodies in the reference samples: {"error": "Resource access requires authentication!", "error_code": null}
 *   for 401, and {"error": ["Name can't be blank"], "error_fields": {...}} for 422.
 *
 * One lock lives here, before any request leaves the process: anything other than GET is refused unless
 * RECRUITEE_ALLOW_WRITE=1. Keep that lock even though the write tool is gated too.
 */

export class RecruiteeError extends Error {
  constructor(
    message: string,
    readonly status?: number,
  ) {
    super(message);
  }
}

export interface RecruiteeConfig {
  apiToken: string;
  /** Numeric company id or the company subdomain, as the reference allows. */
  companyId: string;
  allowWrite: boolean;
  timeoutMs: number;
  fetchImpl?: typeof fetch;
}

/** The only documented host of the ATS API. There is no sandbox and no configurable base URL. */
export const API_URL = "https://api.recruitee.com";

const USER_AGENT = "belgian-mcp-recruitee/0.1.0";

const flag = (v: string | undefined) => ["1", "true", "yes"].includes((v ?? "").trim().toLowerCase());

/**
 * Checks the company id before it goes into a URL path. The reference says the numeric company id or the company
 * subdomain can be used, so only digits, letters and hyphens are accepted; anything else could change the path.
 */
export function normalizeCompanyId(raw: string | undefined): string {
  const value = (raw ?? "").trim();
  if (!value) return "";
  if (!/^[A-Za-z0-9](?:[A-Za-z0-9-]{0,62})$/.test(value)) {
    throw new RecruiteeError(
      `RECRUITEE_COMPANY_ID must be the numeric company id or the company subdomain (letters, digits and hyphens only), not "${value}".`,
    );
  }
  return value;
}

export function configFromEnv(env: NodeJS.ProcessEnv = process.env): RecruiteeConfig {
  return {
    apiToken: env.RECRUITEE_API_TOKEN?.trim() ?? "",
    companyId: normalizeCompanyId(env.RECRUITEE_COMPANY_ID),
    allowWrite: flag(env.RECRUITEE_ALLOW_WRITE),
    timeoutMs: 30_000,
  };
}

/** A value of undefined or "" is skipped; an array is sent as repeated key[]=value pairs, as the reference shows. */
export type Query = Record<string, string | number | boolean | undefined | Array<string | number>>;

export interface RequestOptions {
  query?: Query;
  /** Sent as application/json. */
  json?: unknown;
}

export interface RecruiteeResponse {
  status: number;
  headers: Headers;
  /** Parsed JSON, or null for an empty body. */
  body: any;
}

export function buildQuery(query: Query = {}): string {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(query)) {
    if (Array.isArray(v)) {
      for (const item of v) p.append(`${k}[]`, String(item));
    } else if (v !== undefined && v !== "") {
      p.append(k, String(v));
    }
  }
  const s = p.toString();
  return s ? `?${s}` : "";
}

export class RecruiteeClient {
  /** "METHOD path" of every request sent, for tests and debugging. Never contains secrets. */
  readonly calls: string[] = [];

  constructor(readonly config: RecruiteeConfig) {}

  get configured(): boolean {
    return Boolean(this.config.apiToken && this.config.companyId);
  }

  private assertConfigured() {
    if (!this.config.apiToken) {
      throw new RecruiteeError(
        "Recruitee is not connected yet: RECRUITEE_API_TOKEN is not set. Create a personal API token in Recruitee under Settings > Apps and plugins > API tokens > Add new token.",
      );
    }
    if (!this.config.companyId) {
      throw new RecruiteeError(
        "Recruitee is not connected yet: RECRUITEE_COMPANY_ID is not set. The company id is shown on the API tokens page in Recruitee (Settings > Apps and plugins > API tokens).",
      );
    }
  }

  /**
   * Authenticated call. `path` is the part after /c/<company_id>, starting with a slash, for example "/offers".
   */
  async request(method: "GET" | "POST", path: string, opts: RequestOptions = {}): Promise<RecruiteeResponse> {
    if (!/^\/[a-z_]+(\/[A-Za-z0-9_-]+)*$/.test(path)) throw new RecruiteeError(`Refused: unexpected Recruitee path ${path}.`);
    if (method !== "GET" && !this.config.allowWrite) {
      throw new RecruiteeError(`Refused: ${method} ${path} changes data in Recruitee and RECRUITEE_ALLOW_WRITE is not set to 1.`);
    }
    this.assertConfigured();
    const fullPath = `/c/${encodeURIComponent(this.config.companyId)}${path}`;
    const label = `${method} ${fullPath}`;
    const url = `${API_URL}${fullPath}${buildQuery(opts.query)}`;

    const headers: Record<string, string> = {
      Authorization: `Bearer ${this.config.apiToken}`,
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
      throw new RecruiteeError(`Network error calling Recruitee (${label}): ${e instanceof Error ? e.message : e}`);
    }

    const text = await res.text();
    let parsed: any = null;
    if (text.trim()) {
      try {
        parsed = JSON.parse(text);
      } catch {
        if (res.ok) throw new RecruiteeError(`Recruitee returned HTTP ${res.status} with a body that is not JSON for ${label}.`, res.status);
      }
    }
    if (!res.ok) throw this.toError(res, parsed, text, label);
    return { status: res.status, headers: res.headers, body: parsed };
  }

  /** Passes Recruitee's own error text through; never replaces an error with an empty or cached answer. */
  private toError(res: Response, body: any, text: string, label: string): RecruiteeError {
    let detail = "";
    if (typeof body?.error === "string") detail = body.error;
    else if (Array.isArray(body?.error)) detail = body.error.map(String).join("; ");
    if (!detail) detail = text.trim().slice(0, 300) || "no error body";
    let hint = "";
    if (res.status === 401) {
      hint = " Check RECRUITEE_API_TOKEN: the token may be revoked, or its user may have been removed from the company.";
    } else if (res.status === 403) {
      hint = " The token has the permissions of the user who made it; that user's role may not allow this.";
    } else if (res.status === 404) {
      hint = " Check RECRUITEE_COMPANY_ID (tokens work for one company only) and the id you asked for.";
    } else if (res.status === 429) {
      const quota = res.headers.get("x-ratelimit");
      hint = ` Recruitee rate limited this call (1000 requests per minute per token)${quota ? `; x-ratelimit: ${quota}` : ""}.`;
    }
    return new RecruiteeError(`Recruitee returned HTTP ${res.status} for ${label}: ${detail}.${hint}`, res.status);
  }
}
