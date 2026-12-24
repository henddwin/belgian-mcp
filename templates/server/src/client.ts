/**
 * Example REST client.
 *
 * TEMPLATE: this file talks to an imaginary API at https://api.example.com. Replace every endpoint, header and error
 * shape with what the vendor's official API reference says, and write down here which pages you read and on which
 * date, like this:
 *
 * Built from the official API reference at https://docs.example.com/api (read DD Month YYYY):
 * - Base URL: https://api.example.com. A sandbox lives at https://sandbox.api.example.com.
 * - Every call sends the API key as "Authorization: Bearer <key>".
 * - Errors are JSON {"error": {"code", "message"}} with a 4xx or 5xx status.
 * - 429 means rate limited; the Retry-After header gives the seconds to wait.
 *
 * One lock lives here, before any request leaves the process: anything other than GET is refused unless
 * EXAMPLE_ALLOW_WRITE=1. Keep that lock even when the tools are gated too.
 */

// TEMPLATE: rename ExampleError, ExampleConfig and ExampleClient to the provider's name.
export class ExampleError extends Error {
  constructor(
    message: string,
    readonly status?: number,
    readonly code?: string,
  ) {
    super(message);
  }
}

export interface ExampleConfig {
  apiKey: string;
  /** API base, e.g. https://api.example.com. Always https and always on the vendor's own domain. */
  apiUrl: string;
  allowWrite: boolean;
  timeoutMs: number;
  fetchImpl?: typeof fetch;
}

// TEMPLATE: the documented production base URL, and the vendor domain(s) a configured URL must stay on.
// The same domains go into UPSTREAM_DOMAINS in hosted/src/app.ts when the hosted adapter accepts a URL variable.
export const DEFAULT_API_URL = "https://api.example.com";
export const VENDOR_DOMAINS = ["example.com"];

const USER_AGENT = "belgian-mcp-example/0.1.0"; // TEMPLATE: belgian-mcp-<slug>/<version>

const flag = (v: string | undefined) => ["1", "true", "yes"].includes((v ?? "").trim().toLowerCase());

/**
 * Returns the API base without a trailing slash. Empty means the documented production host.
 * Refuses anything that is not https on the vendor's domain, so a configured or caller-sent URL can never point the
 * server (and the caller's API key) at another host.
 */
export function normalizeApiUrl(raw: string | undefined): string {
  const value = (raw ?? "").trim();
  if (!value) return DEFAULT_API_URL;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new ExampleError(`EXAMPLE_API_URL is not a valid URL: "${value}". Leave it empty for ${DEFAULT_API_URL}.`);
  }
  const host = url.hostname.toLowerCase();
  const onVendor = VENDOR_DOMAINS.some((d) => host === d || host.endsWith(`.${d}`));
  if (url.protocol !== "https:" || url.port || !onVendor) {
    throw new ExampleError(`EXAMPLE_API_URL must be an https address on ${VENDOR_DOMAINS.join(", ")}, without a port.`);
  }
  return `${url.origin}${url.pathname.replace(/\/+$/, "")}`;
}

// TEMPLATE: one line per variable, all of them listed in .env.example.
export function configFromEnv(env: NodeJS.ProcessEnv = process.env): ExampleConfig {
  return {
    apiKey: env.EXAMPLE_API_KEY?.trim() ?? "",
    apiUrl: normalizeApiUrl(env.EXAMPLE_API_URL),
    allowWrite: flag(env.EXAMPLE_ALLOW_WRITE),
    timeoutMs: 30_000,
  };
}

export type Query = Record<string, string | number | boolean | undefined>;

export interface RequestOptions {
  query?: Query;
  /** Sent as application/json. */
  json?: unknown;
}

export interface ExampleResponse {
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

export class ExampleClient {
  /** "METHOD path" of every request sent, for tests and debugging. Never contains secrets. */
  readonly calls: string[] = [];

  constructor(readonly config: ExampleConfig) {}

  get configured(): boolean {
    return Boolean(this.config.apiKey);
  }

  private assertConfigured() {
    // TEMPLATE: say where in the vendor's own product the user creates the key, step by step.
    if (!this.config.apiKey) {
      throw new ExampleError("Example is not connected yet: EXAMPLE_API_KEY is not set. Create an API key in Example under Settings > API.");
    }
  }

  /** Authenticated call. Path starts with /v1/. */
  async request(method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE", path: string, opts: RequestOptions = {}): Promise<ExampleResponse> {
    // TEMPLATE: the documented path prefix of the API.
    if (!path.startsWith("/v1/")) throw new ExampleError(`Refused: unexpected Example path ${path}.`);
    if (method !== "GET" && !this.config.allowWrite) {
      throw new ExampleError(`Refused: ${method} ${path} changes data in Example and EXAMPLE_ALLOW_WRITE is not set to 1.`);
    }
    this.assertConfigured();
    const label = `${method} ${path}`;
    const url = `${this.config.apiUrl}${path}${buildQuery(opts.query)}`;

    // TEMPLATE: the documented auth header. Never put a key in the URL.
    const headers: Record<string, string> = {
      Authorization: `Bearer ${this.config.apiKey}`,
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
      throw new ExampleError(`Network error calling Example (${label}): ${e instanceof Error ? e.message : e}`);
    }

    const text = await res.text();
    let parsed: any = null;
    if (text.trim()) {
      try {
        parsed = JSON.parse(text);
      } catch {
        if (res.ok) throw new ExampleError(`Example returned HTTP ${res.status} with a body that is not JSON for ${label}.`, res.status);
      }
    }
    if (!res.ok) throw this.toError(res, parsed, text, label);
    return { status: res.status, headers: res.headers, body: parsed };
  }

  // TEMPLATE: read the vendor's documented error shape. Pass the vendor's code and message through as they are; never
  // replace an error with an empty or cached answer.
  private toError(res: Response, body: any, text: string, label: string): ExampleError {
    const code = typeof body?.error?.code === "string" ? body.error.code : undefined;
    const message = typeof body?.error?.message === "string" ? body.error.message : undefined;
    let detail = [code, message].filter(Boolean).join(": ");
    if (!detail) detail = text.trim().slice(0, 300) || "no error body";
    let hint = "";
    if (res.status === 401 || res.status === 403) {
      hint = " Check EXAMPLE_API_KEY and that the key has access to this part of the account.";
    } else if (res.status === 429) {
      const wait = res.headers.get("Retry-After");
      hint = ` Example rate limited this call${wait ? `; retry after ${wait} seconds` : ""}.`;
    }
    return new ExampleError(`Example returned HTTP ${res.status} for ${label}: ${detail}.${hint}`, res.status, code);
  }
}
