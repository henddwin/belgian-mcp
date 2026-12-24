/**
 * Minimal client for the Flexmail email marketing REST API.
 *
 * Built from Flexmail's own OpenAPI document (version 1.6.0), checked on 24 December 2026:
 *   https://api.flexmail.eu/documentation/              (human-readable)
 *   https://api.flexmail.eu/documentation/openapi.json  (machine-readable)
 *   https://api.flexmail.eu/documentation/webhooks      (webhook delivery rules)
 *
 * Authentication is HTTP Basic: the account ID is the username, a personal
 * access token is the password. Responses are HAL (`_links`, `_embedded.item`);
 * errors are RFC 7807 problem documents.
 *
 * Every request other than GET is refused before it leaves the process unless
 * the client was created with allowWrite (FLEXMAIL_ALLOW_WRITE=1).
 */

export const DEFAULT_BASE_URL = "https://api.flexmail.eu";

export type QueryValue = string | number | boolean | undefined;
export type Query = Record<string, QueryValue>;
export type Method = "GET" | "POST" | "PATCH" | "PUT" | "DELETE";

export interface FlexmailConfig {
  accountId: string;
  token: string;
  baseUrl: string;
  allowWrite: boolean;
  timeoutMs: number;
  fetchImpl?: typeof fetch;
}

export class FlexmailError extends Error {
  constructor(
    message: string,
    readonly status?: number,
    readonly problem?: unknown,
  ) {
    super(message);
  }
}

export function resolveBaseUrl(env: NodeJS.ProcessEnv = process.env): string {
  const raw = env.FLEXMAIL_BASE_URL?.trim() || DEFAULT_BASE_URL;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new FlexmailError(`FLEXMAIL_BASE_URL is not a valid URL: "${raw}".`);
  }
  if (url.protocol !== "https:") throw new FlexmailError("FLEXMAIL_BASE_URL must use https.");
  return url.origin + url.pathname.replace(/\/+$/, "");
}

export function configFromEnv(env: NodeJS.ProcessEnv = process.env): FlexmailConfig {
  return {
    accountId: env.FLEXMAIL_ACCOUNT_ID?.trim() ?? "",
    token: env.FLEXMAIL_PERSONAL_ACCESS_TOKEN?.trim() ?? "",
    baseUrl: resolveBaseUrl(env),
    allowWrite: env.FLEXMAIL_ALLOW_WRITE?.trim() === "1",
    timeoutMs: 30_000,
  };
}

export function basicAuthHeader(accountId: string, token: string): string {
  return `Basic ${Buffer.from(`${accountId}:${token}`, "utf8").toString("base64")}`;
}

/** Turns an RFC 7807 problem document (Flexmail's error format) into one readable line. */
export function describeProblem(status: number, statusText: string, problem: any, rawText: string): string {
  const parts: string[] = [];
  if (problem && typeof problem === "object") {
    if (typeof problem.title === "string" && problem.title) parts.push(problem.title);
    if (typeof problem.detail === "string" && problem.detail) parts.push(problem.detail);
    if (typeof problem.parameter === "string") parts.push(`query parameter "${problem.parameter}"`);
    if (Array.isArray(problem.errors)) {
      for (const e of problem.errors) {
        if (e && typeof e === "object") parts.push(`${e.pointer ?? "?"}: ${e.message ?? "invalid"} (${e.constraint ?? "constraint"})`);
      }
    }
  } else if (rawText.trim()) {
    parts.push(rawText.trim().slice(0, 300));
  }
  const vendor = parts.length ? parts.join(". ") : statusText || "no message";
  let hint = "";
  if (status === 401) hint = " Check FLEXMAIL_ACCOUNT_ID (the numeric account ID, not an email address) and FLEXMAIL_PERSONAL_ACCESS_TOKEN.";
  else if (status === 403 && !/denied|permitted|plan/i.test(vendor))
    hint = " Flexmail answers 403 when the token lacks permission, when the feature is not in the account's plan, or when the contact unsubscribed from this interest themselves.";
  else if (status === 429)
    hint = " Flexmail allows 60 requests per minute per account, IP address and endpoint, plus a monthly request limit set by the plan. Wait for the next cycle before calling again.";
  return `Flexmail returned HTTP ${status}: ${vendor.replace(/\.$/, "")}.${hint}`;
}

export interface FlexmailResponse {
  status: number;
  /** Parsed JSON body, or null for an empty body (201 without content, 204). */
  data: any;
  /** Location header, set by Flexmail on 201 and 202 answers. */
  location: string | null;
  /** Deprecation header, set by Flexmail on endpoints it is phasing out. */
  deprecation: string | null;
}

export class FlexmailClient {
  /** "METHOD /path" for every request sent, in order. Used by tests and for debugging. */
  readonly calls: string[] = [];

  constructor(readonly config: FlexmailConfig) {}

  get configured(): boolean {
    return Boolean(this.config.accountId && this.config.token);
  }

  private assertConfigured() {
    if (!this.config.accountId) {
      throw new FlexmailError("Flexmail is not connected yet: FLEXMAIL_ACCOUNT_ID is not set in the server's environment.");
    }
    if (!this.config.token) {
      throw new FlexmailError(
        "Flexmail is not connected yet: FLEXMAIL_PERSONAL_ACCESS_TOKEN is not set. Create a token in Flexmail under Settings > API > Personal access tokens.",
      );
    }
  }

  async request(method: Method, path: string, opts: { query?: Query; body?: unknown } = {}): Promise<FlexmailResponse> {
    if (method !== "GET" && !this.config.allowWrite) {
      throw new FlexmailError(`Refused: ${method} ${path} changes data and FLEXMAIL_ALLOW_WRITE is not set to 1.`);
    }
    this.assertConfigured();
    if (!path.startsWith("/")) throw new FlexmailError(`Invalid path "${path}".`);
    const url = new URL(this.config.baseUrl + path);
    for (const [k, v] of Object.entries(opts.query ?? {})) {
      if (v !== undefined && v !== "") url.searchParams.set(k, String(v));
    }
    const headers: Record<string, string> = {
      Authorization: basicAuthHeader(this.config.accountId, this.config.token),
      Accept: "application/hal+json, application/json, application/problem+json",
    };
    const init: RequestInit = { method, headers, signal: AbortSignal.timeout(this.config.timeoutMs) };
    if (opts.body !== undefined) {
      headers["Content-Type"] = "application/json";
      init.body = JSON.stringify(opts.body);
    }
    this.calls.push(`${method} ${path}`);
    const doFetch = this.config.fetchImpl ?? fetch;
    let res: Response;
    try {
      res = await doFetch(url.toString(), init);
    } catch (e) {
      throw new FlexmailError(`Network error calling Flexmail (${method} ${path}): ${e instanceof Error ? e.message : e}`);
    }
    const text = await res.text();
    let data: any = null;
    let parsed = false;
    if (text.trim()) {
      try {
        data = JSON.parse(text);
        parsed = true;
      } catch {
        parsed = false;
      }
    }
    if (!res.ok) {
      throw new FlexmailError(describeProblem(res.status, res.statusText, parsed ? data : null, text), res.status, parsed ? data : undefined);
    }
    if (text.trim() && !parsed) {
      throw new FlexmailError(`Flexmail returned HTTP ${res.status} with a body that is not JSON for ${method} ${path}.`, res.status);
    }
    return {
      status: res.status,
      data,
      location: res.headers.get("Location"),
      deprecation: res.headers.get("Deprecation"),
    };
  }

  async get(path: string, query?: Query): Promise<any> {
    return (await this.request("GET", path, { query })).data;
  }
}
