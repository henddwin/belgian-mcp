/**
 * Channable REST client.
 *
 * Built from the official "Channable order connection API" reference at https://api.channable.com/v1/docs and its
 * OpenAPI document at https://api.channable.com/v1/openapi (both read 24 December 2026):
 * - Host https://api.channable.com, protocol HTTPS. Most paths sit under
 *   /v1/companies/{company_id}/projects/{project_id} (or /v2/... for the endpoints named "V2"); the transporter
 *   lists live under /v1/transporters.
 * - Every request sends the company API token as "Authorization: Bearer <token>". Only company owners can generate a
 *   token (Company settings > Channable API); tokens expire after one year and two can be valid at once.
 * - Errors: {"status": "error", "message": "..."} (ChannableErrorResponse), or for 422 the validation shape
 *   {"detail": [{"loc": [...], "msg": "...", "type": "..."}]}.
 * - Rate limit per company: max 4 requests per second with a burst of 200 (leaky bucket); 429 when exceeded.
 *
 * One lock lives here, before any request leaves the process: anything other than GET is refused unless
 * CHANNABLE_ALLOW_WRITE=1. Keep that lock even though the tools are gated too.
 */

export class ChannableError extends Error {
  constructor(
    message: string,
    readonly status?: number,
    readonly code?: string,
  ) {
    super(message);
  }
}

export interface ChannableConfig {
  apiToken: string;
  /** Channable company id (Company settings > Channable API). */
  companyId: string;
  /** Default project id (project Settings > Project id). Tools may pass another one. */
  projectId: string;
  allowWrite: boolean;
  timeoutMs: number;
  fetchImpl?: typeof fetch;
}

/** The only documented host. There is no sandbox host: the sandbox is a "Channable Sandbox" connection in a project. */
export const API_URL = "https://api.channable.com";

const USER_AGENT = "belgian-mcp-channable/0.1.0";

const flag = (v: string | undefined) => ["1", "true", "yes"].includes((v ?? "").trim().toLowerCase());

export function configFromEnv(env: NodeJS.ProcessEnv = process.env): ChannableConfig {
  return {
    apiToken: env.CHANNABLE_API_TOKEN?.trim() ?? "",
    companyId: env.CHANNABLE_COMPANY_ID?.trim() ?? "",
    projectId: env.CHANNABLE_PROJECT_ID?.trim() ?? "",
    allowWrite: flag(env.CHANNABLE_ALLOW_WRITE),
    timeoutMs: 30_000,
  };
}

export type QueryValue = string | number | boolean | undefined | Array<string | number>;
export type Query = Record<string, QueryValue>;

export interface RequestOptions {
  query?: Query;
  /** Sent as application/json. */
  json?: unknown;
}

export interface ChannableResponse {
  status: number;
  headers: Headers;
  /** Parsed JSON, or null for an empty body. */
  body: any;
}

/** Builds a query string. Arrays repeat the key (status=a&status=b), as the OpenAPI array parameters expect. */
export function buildQuery(query: Query = {}): string {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(query)) {
    if (Array.isArray(v)) for (const item of v) p.append(k, String(item));
    else if (v !== undefined && v !== "") p.append(k, String(v));
  }
  const s = p.toString();
  return s ? `?${s}` : "";
}

const ID = /^\d+$/;

export class ChannableClient {
  /** "METHOD path" of every request sent, for tests and debugging. Never contains secrets. */
  readonly calls: string[] = [];

  constructor(readonly config: ChannableConfig) {}

  get configured(): boolean {
    return Boolean(this.config.apiToken && this.config.companyId);
  }

  private assertConfigured() {
    if (!this.config.apiToken) {
      throw new ChannableError(
        "Channable is not connected yet: CHANNABLE_API_TOKEN is not set. A company owner generates it in app.channable.com under Company settings > Channable API.",
      );
    }
    if (!ID.test(this.config.companyId)) {
      throw new ChannableError(
        "CHANNABLE_COMPANY_ID is not set or not a number. It is shown in app.channable.com under Company settings > Channable API.",
      );
    }
  }

  /** The project id to use: the tool argument, else CHANNABLE_PROJECT_ID. */
  project(projectId?: number | string): string {
    const value = String(projectId ?? this.config.projectId ?? "").trim();
    if (!ID.test(value)) {
      throw new ChannableError(
        "No Channable project id: pass project_id or set CHANNABLE_PROJECT_ID. It is shown in the project's Settings as Project id.",
      );
    }
    return value;
  }

  /** "/v1/companies/{company}/projects/{project}" (or /v2/...). */
  projectPath(version: "v1" | "v2", projectId?: number | string): string {
    this.assertConfigured();
    return `/${version}/companies/${this.config.companyId}/projects/${this.project(projectId)}`;
  }

  /** Authenticated call. Path starts with /v1/ or /v2/. */
  async request(method: "GET" | "POST", path: string, opts: RequestOptions = {}): Promise<ChannableResponse> {
    if (!/^\/v[12]\//.test(path)) throw new ChannableError(`Refused: unexpected Channable path ${path}.`);
    if (method !== "GET" && !this.config.allowWrite) {
      throw new ChannableError(`Refused: ${method} ${path} changes data in Channable and CHANNABLE_ALLOW_WRITE is not set to 1.`);
    }
    this.assertConfigured();
    const label = `${method} ${path}`;
    const url = `${API_URL}${path}${buildQuery(opts.query)}`;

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
      throw new ChannableError(`Network error calling Channable (${label}): ${e instanceof Error ? e.message : e}`);
    }

    const text = await res.text();
    let parsed: any = null;
    if (text.trim()) {
      try {
        parsed = JSON.parse(text);
      } catch {
        if (res.ok) throw new ChannableError(`Channable returned HTTP ${res.status} with a body that is not JSON for ${label}.`, res.status);
      }
    }
    if (!res.ok) throw this.toError(res, parsed, text, label);
    return { status: res.status, headers: res.headers, body: parsed };
  }

  private toError(res: Response, body: any, text: string, label: string): ChannableError {
    let detail = "";
    if (typeof body?.message === "string") detail = body.message;
    else if (Array.isArray(body?.detail)) {
      detail = body.detail
        .map((d: any) => `${Array.isArray(d?.loc) ? d.loc.join(".") : "?"}: ${d?.msg ?? "invalid"}`)
        .join("; ");
    } else if (typeof body?.detail === "string") detail = body.detail;
    if (!detail) detail = text.trim().slice(0, 300) || "no error body";
    let hint = "";
    if (res.status === 401) hint = " The token is invalid, revoked or expired (tokens last one year); generate a new one under Company settings > Channable API.";
    else if (res.status === 403) hint = " The token has no access to this company or project; check CHANNABLE_COMPANY_ID and the project id.";
    else if (res.status === 429) {
      const wait = res.headers.get("Retry-After");
      hint = ` Channable rate limited this call (max 4 requests per second per company, burst 200)${wait ? `; retry after ${wait} seconds` : "; wait and retry"}.`;
    }
    return new ChannableError(`Channable returned HTTP ${res.status} for ${label}: ${detail}.${hint}`, res.status);
  }
}
