/**
 * Ticketmatic REST client.
 *
 * Built from the official Ticketmatic API documentation at https://apps.ticketmatic.com/docs/api/ (read 24 December
 * 2026), and from the official Go client github.com/ticketmatic/tm-go (MIT, read the same day) for the two wire details
 * the pages do not spell out (how object parameters travel in a GET query string, and the error body shape):
 * - Base URL: https://apps.ticketmatic.com/api/1/{accountname}/... ("Resource URL" on every endpoint page). There is
 *   no documented sandbox host, so the base URL is fixed and not configurable.
 * - Authentication (https://apps.ticketmatic.com/docs/api/coreconcepts/authentication/): an accesskey/secretkey pair.
 *   This client uses request signing so the secret key never leaves the process:
 *   Authorization: TM-HMAC-SHA256 key=ACCESSKEY ts=TIMESTAMP sign=SIGNATURE, where TIMESTAMP is UTC ISO-8601 without
 *   zone (2014-09-23T17:23:00) and SIGNATURE = hex(HMAC-SHA256(secretkey, accesskey + accountshortname + timestamp)).
 *   The timestamp may not be older than 30 minutes or Ticketmatic answers 401.
 * - Object parameters on GET calls (simplefilter, context) are sent as JSON strings in the query string, exactly as
 *   tm-go's prepareUrl does; scalars are sent as plain values.
 * - Errors (https://apps.ticketmatic.com/docs/api/coreconcepts/errors/): 400, 401, 403, 429 (with Retry-After in
 *   seconds) and 500. tm-go reads an error body {"code", "message", "applicationcode", "applicationdata"}.
 * - Translatable fields come back in the account's default language unless an Accept-Language header asks for another
 *   (https://apps.ticketmatic.com/docs/api/coreconcepts/translations/).
 *
 * One lock lives here, before any request leaves the process: anything other than GET is refused unless
 * TICKETMATIC_ALLOW_WRITE=1. The single exception is POST /tools/queries, which the documentation describes as
 * executing "read-only queries on the public data model"; the tool layer also refuses anything that is not a SELECT.
 */
import { createHmac } from "node:crypto";

export class TicketmaticError extends Error {
  constructor(
    message: string,
    readonly status?: number,
    readonly code?: string,
  ) {
    super(message);
  }
}

export interface TicketmaticConfig {
  /** Account short name, the {accountname} in every URL (for example "rch" in the documentation's sample). */
  account: string;
  accessKey: string;
  secretKey: string;
  /** Optional Accept-Language code (en, nl, fr, de, ...) for translatable fields. */
  language: string;
  allowWrite: boolean;
  timeoutMs: number;
  fetchImpl?: typeof fetch;
  /** For tests: a fixed clock. */
  now?: () => Date;
}

/** The documented production host. Not configurable, so the keys can only ever go to Ticketmatic. */
export const API_BASE = "https://apps.ticketmatic.com/api/1";

/** POST paths that only read data and may run with writes off. */
export const READ_ONLY_POSTS = ["/tools/queries"];

const USER_AGENT = "belgian-mcp-ticketmatic/0.1.0";

const flag = (v: string | undefined) => ["1", "true", "yes"].includes((v ?? "").trim().toLowerCase());

/** Account short names are used inside the URL path, so only plain lowercase letters, digits, - and _ are allowed. */
export function normalizeAccount(raw: string | undefined): string {
  const value = (raw ?? "").trim();
  if (value && !/^[A-Za-z0-9_-]{1,64}$/.test(value)) {
    throw new TicketmaticError(
      `TICKETMATIC_ACCOUNT must be the account short name (letters, digits, - or _), not a URL: "${value.slice(0, 80)}".`,
    );
  }
  return value;
}

export function normalizeLanguage(raw: string | undefined): string {
  const value = (raw ?? "").trim().toLowerCase();
  if (value && !/^[a-z]{2}$/.test(value)) {
    throw new TicketmaticError(`TICKETMATIC_LANGUAGE must be a two-letter language code such as nl, fr or en: "${value.slice(0, 20)}".`);
  }
  return value;
}

export function configFromEnv(env: NodeJS.ProcessEnv = process.env): TicketmaticConfig {
  return {
    account: normalizeAccount(env.TICKETMATIC_ACCOUNT),
    accessKey: env.TICKETMATIC_ACCESS_KEY?.trim() ?? "",
    secretKey: env.TICKETMATIC_SECRET_KEY?.trim() ?? "",
    language: normalizeLanguage(env.TICKETMATIC_LANGUAGE),
    allowWrite: flag(env.TICKETMATIC_ALLOW_WRITE),
    timeoutMs: 30_000,
  };
}

/** UTC timestamp in the documented format, e.g. 2014-09-23T17:23:00. */
export function timestamp(d: Date): string {
  return d.toISOString().slice(0, 19);
}

/** The documented signature: hex HMAC-SHA256 of accesskey + accountshortname + timestamp, keyed with the secret key. */
export function sign(accessKey: string, secretKey: string, account: string, ts: string): string {
  return createHmac("sha256", secretKey).update(`${accessKey}${account}${ts}`).digest("hex");
}

export type QueryValue = string | number | boolean | Record<string, unknown> | unknown[] | undefined;
export type Query = Record<string, QueryValue>;

export interface RequestOptions {
  query?: Query;
  /** Sent as application/json. */
  json?: unknown;
}

export interface TicketmaticResponse {
  status: number;
  headers: Headers;
  /** Raw body text (the ticket stream endpoint returns one JSON object per line). */
  text: string;
  /** Parsed JSON, or null for an empty or non-JSON body. */
  body: any;
}

/** Object values become JSON strings, as in the official Go client; empty values are left out. */
export function buildQuery(query: Query = {}): string {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(query)) {
    if (v === undefined || v === "") continue;
    if (typeof v === "object") {
      if (Array.isArray(v) ? v.length === 0 : Object.keys(v).length === 0) continue;
      p.append(k, JSON.stringify(v));
    } else {
      p.append(k, String(v));
    }
  }
  const s = p.toString();
  return s ? `?${s}` : "";
}

export class TicketmaticClient {
  /** "METHOD path" of every request sent, for tests and debugging. Never contains secrets. */
  readonly calls: string[] = [];

  constructor(readonly config: TicketmaticConfig) {}

  get configured(): boolean {
    return Boolean(this.config.account && this.config.accessKey && this.config.secretKey);
  }

  private assertConfigured() {
    const missing = [
      !this.config.account && "TICKETMATIC_ACCOUNT",
      !this.config.accessKey && "TICKETMATIC_ACCESS_KEY",
      !this.config.secretKey && "TICKETMATIC_SECRET_KEY",
    ].filter(Boolean);
    if (missing.length) {
      throw new TicketmaticError(
        `Ticketmatic is not connected yet: ${missing.join(", ")} not set. Ticketmatic issues an API key pair on request: ` +
          "e-mail support@ticketmatic.com with the account short name and why you need API access.",
      );
    }
  }

  /** Authenticated call. Path is relative to /api/1/{accountname} and starts with "/". */
  async request(method: "GET" | "POST" | "PUT" | "DELETE", path: string, opts: RequestOptions = {}): Promise<TicketmaticResponse> {
    if (!/^\/[A-Za-z0-9/_-]*$/.test(path)) throw new TicketmaticError(`Refused: unexpected Ticketmatic path ${path}.`);
    const readOnlyPost = method === "POST" && READ_ONLY_POSTS.includes(path);
    if (method !== "GET" && !readOnlyPost && !this.config.allowWrite) {
      throw new TicketmaticError(`Refused: ${method} ${path} changes data in Ticketmatic and TICKETMATIC_ALLOW_WRITE is not set to 1.`);
    }
    this.assertConfigured();
    const label = `${method} ${path}`;
    const url = `${API_BASE}/${this.config.account}${path}${buildQuery(opts.query)}`;

    const ts = timestamp((this.config.now ?? (() => new Date()))());
    const headers: Record<string, string> = {
      Authorization: `TM-HMAC-SHA256 key=${this.config.accessKey} ts=${ts} sign=${sign(this.config.accessKey, this.config.secretKey, this.config.account, ts)}`,
      Accept: "application/json",
      "User-Agent": USER_AGENT,
    };
    if (this.config.language) headers["Accept-Language"] = this.config.language;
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
      throw new TicketmaticError(`Network error calling Ticketmatic (${label}): ${e instanceof Error ? e.message : e}`);
    }

    const text = await res.text();
    let parsed: any = null;
    if (text.trim()) {
      try {
        parsed = JSON.parse(text);
      } catch {
        parsed = null;
      }
    }
    if (!res.ok) throw this.toError(res, parsed, text, label);
    return { status: res.status, headers: res.headers, text, body: parsed };
  }

  /** A JSON call whose 200 body must parse as JSON. */
  async json(method: "GET" | "POST" | "PUT" | "DELETE", path: string, opts: RequestOptions = {}): Promise<any> {
    const res = await this.request(method, path, opts);
    if (res.body === null && res.text.trim()) {
      throw new TicketmaticError(`Ticketmatic returned HTTP ${res.status} with a body that is not JSON for ${method} ${path}.`, res.status);
    }
    return res.body;
  }

  // The error shape read by the official Go client: {"code", "message", "applicationcode", "applicationdata"}.
  // The vendor's message is passed through as is; an error is never replaced by an empty or cached answer.
  private toError(res: Response, body: any, text: string, label: string): TicketmaticError {
    const message = typeof body?.message === "string" ? body.message : undefined;
    const appCode = body?.applicationcode !== undefined && body?.applicationcode !== 0 ? String(body.applicationcode) : undefined;
    let detail = [appCode && `application code ${appCode}`, message].filter(Boolean).join(": ");
    if (!detail) detail = text.trim().slice(0, 300) || "no error body";
    let hint = "";
    if (res.status === 401) {
      hint =
        " Check TICKETMATIC_ACCOUNT, TICKETMATIC_ACCESS_KEY and TICKETMATIC_SECRET_KEY, and that this machine's clock is right: a signed request older than 30 minutes is refused.";
    } else if (res.status === 403) {
      hint = " The API key is not allowed to do this: it lacks the permission, or the application it belongs to is locked.";
    } else if (res.status === 429) {
      const wait = res.headers.get("Retry-After");
      hint = ` Ticketmatic rate limited this call${wait ? `; retry after ${wait} seconds` : ""}.`;
    } else if (res.status >= 500) {
      hint = " This is an error inside Ticketmatic; their support asks to be told about these.";
    }
    return new TicketmaticError(`Ticketmatic returned HTTP ${res.status} for ${label}: ${detail}.${hint}`, res.status, appCode);
  }
}
