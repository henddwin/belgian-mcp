/**
 * Shiftbase REST client.
 *
 * Built from the official Shiftbase API reference at https://developer.shiftbase.com (Stoplight project "core",
 * OpenAPI export of the "Shiftbase" service, openapi/reference/shiftbase-core.json), read 24 December 2026:
 * - Base URL: https://api.shiftbase.com/api (the only server in the OpenAPI document). There is no sandbox.
 * - Every call sends "Authorization: API <key>". The key is made in Shiftbase under Settings > App center >
 *   Public API > Add, and the open API needs the App Center Plus add-on (workspace home page and the "API" security
 *   scheme). The other documented type, "USER <token>" from POST /users/login, is not used here.
 * - Every answer is JSON {data, meta}. On an error, meta.status is "error", meta.status_message holds the message and
 *   meta.feedback lists messages with a level (and a field for validation feedback).
 * - Rate limit: 180 requests per minute. Over it Shiftbase answers 429 with a Retry-After header in seconds.
 * - 426 means the account's plan is too low for the endpoint (for example "Basic plan or above is required").
 *
 * One lock lives here, before any request leaves the process: anything other than GET is refused unless
 * SHIFTBASE_ALLOW_WRITE=1. The server registers no write tools today; the lock stays anyway.
 */

export class ShiftbaseError extends Error {
  constructor(
    message: string,
    readonly status?: number,
  ) {
    super(message);
  }
}

export interface ShiftbaseConfig {
  apiKey: string;
  /** Always https://api.shiftbase.com/api. Kept in the config so tests and /health can report it. */
  apiUrl: string;
  allowWrite: boolean;
  timeoutMs: number;
  fetchImpl?: typeof fetch;
}

/** The documented production base URL. It is fixed: no variable can change the host. */
export const API_URL = "https://api.shiftbase.com/api";

const USER_AGENT = "belgian-mcp-shiftbase/0.1.0";

const flag = (v: string | undefined) => ["1", "true", "yes"].includes((v ?? "").trim().toLowerCase());

export function configFromEnv(env: NodeJS.ProcessEnv = process.env): ShiftbaseConfig {
  return {
    apiKey: env.SHIFTBASE_API_KEY?.trim() ?? "",
    apiUrl: API_URL,
    allowWrite: flag(env.SHIFTBASE_ALLOW_WRITE),
    timeoutMs: 30_000,
  };
}

export type Query = Record<string, string | number | boolean | undefined>;

export interface RequestOptions {
  query?: Query;
  /** Sent as application/json. */
  json?: unknown;
}

export interface ShiftbaseResponse {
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

/** Segments that go into a path (ids, e-mail addresses) are encoded, so they can never add a path or a query. */
export function pathSegment(value: string): string {
  return encodeURIComponent(value.trim());
}

export class ShiftbaseClient {
  /** "METHOD path" of every request sent, for tests and debugging. Never contains secrets. */
  readonly calls: string[] = [];

  constructor(readonly config: ShiftbaseConfig) {}

  get configured(): boolean {
    return Boolean(this.config.apiKey);
  }

  private assertConfigured() {
    if (!this.config.apiKey) {
      throw new ShiftbaseError(
        "Shiftbase is not connected yet: SHIFTBASE_API_KEY is not set. Create a key in Shiftbase under Settings > App center > Public API > Add (needs the App Center Plus add-on).",
      );
    }
  }

  /** Authenticated call. Path starts with / and is relative to https://api.shiftbase.com/api. */
  async request(method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE", path: string, opts: RequestOptions = {}): Promise<ShiftbaseResponse> {
    if (!/^\/[A-Za-z0-9_\-./%@]*$/.test(path) || path.includes("..")) throw new ShiftbaseError(`Refused: unexpected Shiftbase path ${path}.`);
    if (method !== "GET" && !this.config.allowWrite) {
      throw new ShiftbaseError(`Refused: ${method} ${path} changes data in Shiftbase and SHIFTBASE_ALLOW_WRITE is not set to 1.`);
    }
    this.assertConfigured();
    const label = `${method} ${path}`;
    const url = `${this.config.apiUrl}${path}${buildQuery(opts.query)}`;

    // Documented header: "Authorization: API <key>". Never put the key in the URL.
    const headers: Record<string, string> = {
      Authorization: `API ${this.config.apiKey}`,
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
      throw new ShiftbaseError(`Network error calling Shiftbase (${label}): ${e instanceof Error ? e.message : e}`);
    }

    const text = await res.text();
    let parsed: any = null;
    if (text.trim()) {
      try {
        parsed = JSON.parse(text);
      } catch {
        if (res.ok) throw new ShiftbaseError(`Shiftbase returned HTTP ${res.status} with a body that is not JSON for ${label}.`, res.status);
      }
    }
    if (!res.ok) throw this.toError(res, parsed, text, label);
    if (parsed?.meta?.status === "error") throw this.toError(res, parsed, text, label);
    return { status: res.status, headers: res.headers, body: parsed };
  }

  /** The documented error body is {data: [], meta: {status: "error", status_message, feedback: [{message, level, field?}]}}. */
  private toError(res: Response, body: any, text: string, label: string): ShiftbaseError {
    const parts: string[] = [];
    const statusMessage = typeof body?.meta?.status_message === "string" ? body.meta.status_message.trim() : "";
    if (statusMessage) parts.push(statusMessage);
    const feedback: any[] = Array.isArray(body?.meta?.feedback) ? body.meta.feedback : [];
    for (const f of feedback) {
      const msg = typeof f?.message === "string" ? f.message.trim() : "";
      if (!msg || msg === statusMessage) continue;
      parts.push(typeof f?.field === "string" && f.field ? `${f.field}: ${msg}` : msg);
    }
    let detail = parts.join("; ");
    if (!detail) detail = text.trim().slice(0, 300) || "no error body";
    let hint = "";
    if (res.status === 401) {
      hint = " Check SHIFTBASE_API_KEY: it must be an active key of type API from Settings > App center > Public API.";
    } else if (res.status === 403) {
      hint = " The key works but lacks the permission for this data; check the permissions of the Public API key in Shiftbase.";
    } else if (res.status === 426) {
      hint = " The Shiftbase plan of this account does not include this feature.";
    } else if (res.status === 429) {
      const wait = res.headers.get("Retry-After");
      hint = ` Shiftbase allows 180 requests per minute${wait ? `; retry after ${wait} seconds` : ""}.`;
    }
    return new ShiftbaseError(`Shiftbase returned HTTP ${res.status} for ${label}: ${detail}.${hint}`, res.status);
  }
}
