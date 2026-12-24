/**
 * MyParcel Core API client (MyParcel.nl and its Belgian platform SendMyParcel.be).
 *
 * Built from the official API reference at https://developer.myparcel.nl/api-reference/ (read 24 December 2026):
 * - Base URL: https://api.myparcel.nl, for platform 1 (myparcel) and platform 3 (belgie) alike
 *   (https://developer.myparcel.nl/api-reference/01.requests.html). The Belgian examples on the shipments page use
 *   https://api.sendmyparcel.be, which the older SendMyParcel reference (https://myparcelbe.github.io/api) gives as its
 *   base URL. MYPARCEL_API_URL may pick that host; nothing else is accepted.
 * - Every call sends "Authorization: bearer <base64 of the API key>"
 *   (https://developer.myparcel.nl/api-reference/05.authentication.html). There is no test environment; labels are
 *   only invoiced when a parcel is actually shipped (https://developer.myparcel.nl/api-reference/).
 * - The delivery_options and pickup_locations endpoints are documented without an Authorization header, so this
 *   client calls them without the key.
 * - A 4xx answer always has a body with the error description; the error codes are listed at
 *   https://developer.myparcel.nl/api-reference/15.user-exceptions.html.
 * - 429 Too Many Requests means the per-endpoint sliding window is full; waiting 5 minutes always resets it
 *   (https://developer.myparcel.nl/api-reference/01.requests.html#_1-d-rate-limiting).
 *
 * One lock lives here, before any request leaves the process: anything other than GET, and the label GET (which
 * registers a concept shipment with the carrier), is refused unless MYPARCEL_ALLOW_WRITE=1.
 */

export class MyparcelError extends Error {
  constructor(
    message: string,
    readonly status?: number,
    readonly code?: string,
  ) {
    super(message);
  }
}

export interface MyparcelConfig {
  apiKey: string;
  /** API base: https://api.myparcel.nl (default) or https://api.sendmyparcel.be. */
  apiUrl: string;
  allowWrite: boolean;
  timeoutMs: number;
  fetchImpl?: typeof fetch;
}

export const DEFAULT_API_URL = "https://api.myparcel.nl";
/** The two documented API hosts. A configured URL must be exactly one of them. */
export const VENDOR_HOSTS = ["api.myparcel.nl", "api.sendmyparcel.be"];
/** The domains of those hosts, for UPSTREAM_DOMAINS in hosted/src/app.ts. */
export const VENDOR_DOMAINS = ["myparcel.nl", "sendmyparcel.be"];

const VERSION = "0.1.0";
// The reference asks for a User-Agent naming the integration and the backend, e.g. "CustomApiCall/2 Node/18.13.0".
const USER_AGENT = `belgian-mcp-myparcel/${VERSION} Node/${typeof process !== "undefined" ? process.versions?.node ?? "unknown" : "unknown"}`;

const flag = (v: string | undefined) => ["1", "true", "yes"].includes((v ?? "").trim().toLowerCase());

/**
 * Returns the API base without a trailing slash. Empty means https://api.myparcel.nl.
 * Refuses anything that is not https on one of the two documented API hosts, so a configured or caller-sent URL can
 * never point the server (and the caller's API key) at another host.
 */
export function normalizeApiUrl(raw: string | undefined): string {
  const value = (raw ?? "").trim();
  if (!value) return DEFAULT_API_URL;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new MyparcelError(`MYPARCEL_API_URL is not a valid URL: "${value}". Leave it empty for ${DEFAULT_API_URL}.`);
  }
  const host = url.hostname.toLowerCase();
  if (url.protocol !== "https:" || url.port || !VENDOR_HOSTS.includes(host) || url.pathname.replace(/\/+$/, "") !== "") {
    throw new MyparcelError(`MYPARCEL_API_URL must be https://${VENDOR_HOSTS.join(" or https://")}, without a port or path.`);
  }
  return url.origin;
}

export function configFromEnv(env: NodeJS.ProcessEnv = process.env): MyparcelConfig {
  return {
    apiKey: env.MYPARCEL_API_KEY?.trim() ?? "",
    apiUrl: normalizeApiUrl(env.MYPARCEL_API_URL),
    allowWrite: flag(env.MYPARCEL_ALLOW_WRITE),
    timeoutMs: 30_000,
  };
}

export type Query = Record<string, string | number | boolean | undefined>;

export interface RequestOptions {
  query?: Query;
  /** Request body, serialised as JSON and sent with `contentType`. */
  json?: unknown;
  /** Content-Type for a body, e.g. application/vnd.shipment+json;version=1.1;charset=utf-8. */
  contentType?: string;
  accept?: string;
  acceptLanguage?: string;
  /** Documented without an Authorization header: the key is not sent and not required. */
  public?: boolean;
  /** A GET that changes state (the label call). Refused without MYPARCEL_ALLOW_WRITE=1. */
  write?: boolean;
}

export interface MyparcelResponse {
  status: number;
  headers: Headers;
  /** Parsed JSON, or null for an empty body (204). */
  body: any;
}

/** Documented path roots this client may call. */
const ALLOWED_PATHS = [/^\/shipments(\/[\d;]+)?$/, /^\/shipment_labels\/[\d;]+$/, /^\/tracktraces\/[\d;]+$/, /^\/delivery_options$/, /^\/pickup_locations$/];

export function buildQuery(query: Query = {}): string {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(query)) if (v !== undefined && v !== "") p.append(k, String(v));
  // The reference writes list separators as plain commas and semicolons (status=1;2, positions=3,4).
  const s = p.toString().replace(/%2C/gi, ",").replace(/%3B/gi, ";").replace(/%3A/gi, ":");
  return s ? `?${s}` : "";
}

/** Joins shipment ids the way the reference shows them: 1;2. */
export function joinIds(ids: number[]): string {
  return ids.map((id) => String(Math.trunc(id))).join(";");
}

export class MyparcelClient {
  /** "METHOD path" of every request sent, for tests and debugging. Never contains secrets. */
  readonly calls: string[] = [];

  constructor(readonly config: MyparcelConfig) {}

  get configured(): boolean {
    return Boolean(this.config.apiKey);
  }

  private assertConfigured() {
    if (!this.config.apiKey) {
      throw new MyparcelError(
        "MyParcel is not connected yet: MYPARCEL_API_KEY is not set. In the MyParcel or SendMyParcel backoffice, open Shop Settings > Integration and generate an API key.",
      );
    }
  }

  async request(method: "GET" | "POST" | "DELETE", path: string, opts: RequestOptions = {}): Promise<MyparcelResponse> {
    if (!ALLOWED_PATHS.some((re) => re.test(path))) throw new MyparcelError(`Refused: unexpected MyParcel path ${path}.`);
    if ((method !== "GET" || opts.write) && !this.config.allowWrite) {
      throw new MyparcelError(`Refused: ${method} ${path} changes data in MyParcel and MYPARCEL_ALLOW_WRITE is not set to 1.`);
    }
    if (!opts.public) this.assertConfigured();
    const label = `${method} ${path}`;
    const url = `${this.config.apiUrl}${path}${buildQuery(opts.query)}`;

    const headers: Record<string, string> = {
      Accept: opts.accept ?? "application/json;charset=utf-8",
      "User-Agent": USER_AGENT,
    };
    // Never put a key in the URL. The reference asks for the base64-encoded key after "bearer".
    if (!opts.public) headers.Authorization = `bearer ${Buffer.from(this.config.apiKey, "utf8").toString("base64")}`;
    if (opts.acceptLanguage) headers["Accept-Language"] = opts.acceptLanguage;
    let body: string | undefined;
    if (opts.json !== undefined) {
      headers["Content-Type"] = opts.contentType ?? "application/json;charset=utf-8";
      body = JSON.stringify(opts.json);
    }

    const doFetch = this.config.fetchImpl ?? fetch;
    this.calls.push(label);
    let res: Response;
    try {
      res = await doFetch(url, { method, headers, body, signal: AbortSignal.timeout(this.config.timeoutMs) });
    } catch (e) {
      throw new MyparcelError(`Network error calling MyParcel (${label}): ${e instanceof Error ? e.message : e}`);
    }

    const text = await res.text();
    let parsed: any = null;
    if (text.trim()) {
      try {
        parsed = JSON.parse(text);
      } catch {
        if (res.ok) throw new MyparcelError(`MyParcel returned HTTP ${res.status} with a body that is not JSON for ${label}.`, res.status);
      }
    }
    if (!res.ok) throw this.toError(res, parsed, text, label);
    return { status: res.status, headers: res.headers, body: parsed };
  }

  // Passes MyParcel's own error codes and messages through. The errors array carries code plus message, title or
  // human (https://developer.myparcel.nl/api-reference/08.delivery-options.html shows {"errors":[{"code","message","human"}]}).
  private toError(res: Response, body: any, text: string, label: string): MyparcelError {
    const errors: any[] = Array.isArray(body?.errors) ? body.errors : [];
    const parts = errors
      .map((e) => [e?.code, e?.human ?? e?.message ?? e?.title].filter((x) => x !== undefined && x !== null && x !== "").join(": "))
      .filter(Boolean);
    if (!parts.length && typeof body?.message === "string") parts.push(body.message);
    let detail = parts.join("; ");
    if (!detail) detail = text.trim().slice(0, 300) || "no error body";
    const code = errors[0]?.code !== undefined ? String(errors[0].code) : undefined;
    let hint = "";
    if (res.status === 401 || res.status === 403) {
      hint = " Check MYPARCEL_API_KEY (Shop Settings > Integration in the backoffice) and that it belongs to this shop.";
    } else if (res.status === 402) {
      hint = " The account pays in advance: this label has to be paid in the backoffice first.";
    } else if (res.status === 429) {
      hint = " MyParcel rate limited this endpoint; waiting 5 minutes resets the window. Do not retry in a loop.";
    }
    return new MyparcelError(`MyParcel returned HTTP ${res.status} for ${label}: ${detail}.${hint}`, res.status, code);
  }
}
