/**
 * Cheqroom REST client.
 *
 * Built from Cheqroom's official API documentation (a public Notion site linked from the Cheqroom help centre), read on
 * 24 December 2026:
 * - Index: https://cheqroom.notion.site/15ba28376bc980278cb3e90801cb0f2e
 * - Set up: https://cheqroom.notion.site/Cheqroom-API-Set-up-163a28376bc980f59878dafc5bf12336
 * - Basics Requests: https://cheqroom.notion.site/Cheqroom-API-Basics-Requests-170a28376bc9808dacbac66eb4d2b6b4
 * - Managing Items: https://cheqroom.notion.site/173a28376bc980aea910ee2a4334e532
 * - Managing Reservations & Check-outs: https://cheqroom.notion.site/27ba28376bc9806cb7b8ce47c2788861
 * - Managing Users: https://cheqroom.notion.site/253a28376bc980708d66f2294b86641a
 * - Help centre: https://knowledge.cheqroom.com/helpcenter/how-to-managing-api-keys
 *
 * What those pages say:
 * - Request domain https://api.cheqroom.com, request URL /api/latest/[user-id]/null/jwt/<resource>..., where [user-id]
 *   is "the User ID associated with the API Key".
 * - Every request sends "Authorization: Bearer [token]" and "Content-Type: application/json".
 * - Single records are GET (items/[id], reservations/[id], customers/[id], users/call/me). Searches are POST with a
 *   JSON body (items/search, reservations/search, customers/search, [booking-type]/search).
 * - Errors: a status code other than 200 with a body like {"status": "422 Unprocessable Entity", "message": "..."}.
 * - No rate limits are documented.
 *
 * The lock: Cheqroom uses POST for its searches, so "GET only" would make the server useless. Instead this client
 * allows, with writes off, GET plus POST to exactly the four documented search paths. Every other non-GET request is
 * refused before it leaves the process unless CHEQROOM_ALLOW_WRITE=1.
 */

export class CheqroomError extends Error {
  constructor(
    message: string,
    readonly status?: number,
  ) {
    super(message);
  }
}

export interface CheqroomConfig {
  apiKey: string;
  /** The Cheqroom user id linked to the API key; it is part of every request path. */
  userId: string;
  allowWrite: boolean;
  timeoutMs: number;
  fetchImpl?: typeof fetch;
}

/** The documented request domain and path prefix. Fixed: there is no variable that can change the host. */
export const API_ORIGIN = "https://api.cheqroom.com";
export const API_PREFIX = "/api/latest";

/** The POST paths that only read data (searches). Allowed even when writes are off. */
export const READ_ONLY_POST_PATHS = ["items/search", "reservations/search", "checkouts/search", "customers/search"] as const;

const USER_AGENT = "belgian-mcp-cheqroom/0.1.0";

/** Conservative id pattern for anything that goes into a path: no slashes, dots, spaces or query characters. */
export const ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;

const flag = (v: string | undefined) => ["1", "true", "yes"].includes((v ?? "").trim().toLowerCase());

export function assertId(value: string, what: string): string {
  if (!ID_PATTERN.test(value)) {
    throw new CheqroomError(`${what} must be a Cheqroom id (letters, digits, - or _ only), got "${value.slice(0, 80)}".`);
  }
  return value;
}

export function configFromEnv(env: NodeJS.ProcessEnv = process.env): CheqroomConfig {
  return {
    apiKey: env.CHEQROOM_API_KEY?.trim() ?? "",
    userId: env.CHEQROOM_USER_ID?.trim() ?? "",
    allowWrite: flag(env.CHEQROOM_ALLOW_WRITE),
    timeoutMs: 30_000,
  };
}

export type Query = Record<string, string | number | boolean | undefined>;

export interface RequestOptions {
  query?: Query;
  /** Sent as application/json. */
  json?: unknown;
}

export interface CheqroomResponse {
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

export class CheqroomClient {
  /** "METHOD path" of every request sent, for tests and debugging. Never contains secrets. */
  readonly calls: string[] = [];

  constructor(readonly config: CheqroomConfig) {}

  get configured(): boolean {
    return Boolean(this.config.apiKey && this.config.userId);
  }

  private assertConfigured() {
    if (!this.config.apiKey) {
      throw new CheqroomError(
        "Cheqroom is not connected yet: CHEQROOM_API_KEY is not set. Create a key in Cheqroom under Settings > Integrations > API > Generate API Key.",
      );
    }
    if (!this.config.userId) {
      throw new CheqroomError("Cheqroom is not connected yet: CHEQROOM_USER_ID is not set. It is the id of the Cheqroom user the API key belongs to.");
    }
    assertId(this.config.userId, "CHEQROOM_USER_ID");
  }

  /**
   * Authenticated call. `resource` is the part after /api/latest/<user-id>/null/jwt/, for example "items/search".
   */
  async request(method: "GET" | "POST", resource: string, opts: RequestOptions = {}): Promise<CheqroomResponse> {
    if (resource.startsWith("/") || resource.includes("..") || resource.includes("?") || resource.includes("#")) {
      throw new CheqroomError(`Refused: unexpected Cheqroom path ${resource}.`);
    }
    const readOnlyPost = method === "POST" && (READ_ONLY_POST_PATHS as readonly string[]).includes(resource);
    if (method !== "GET" && !readOnlyPost && !this.config.allowWrite) {
      throw new CheqroomError(`Refused: ${method} ${resource} changes data in Cheqroom and CHEQROOM_ALLOW_WRITE is not set to 1.`);
    }
    this.assertConfigured();
    const path = `${API_PREFIX}/${this.config.userId}/null/jwt/${resource}`;
    const label = `${method} ${resource}`;
    const url = `${API_ORIGIN}${path}${buildQuery(opts.query)}`;

    const headers: Record<string, string> = {
      Authorization: `Bearer ${this.config.apiKey}`,
      Accept: "application/json",
      "Content-Type": "application/json",
      "User-Agent": USER_AGENT,
    };
    const body = opts.json !== undefined ? JSON.stringify(opts.json) : undefined;

    const doFetch = this.config.fetchImpl ?? fetch;
    this.calls.push(label);
    let res: Response;
    try {
      res = await doFetch(url, { method, headers, body, signal: AbortSignal.timeout(this.config.timeoutMs) });
    } catch (e) {
      throw new CheqroomError(`Network error calling Cheqroom (${label}): ${e instanceof Error ? e.message : e}`);
    }

    const text = await res.text();
    let parsed: any = null;
    if (text.trim()) {
      try {
        parsed = JSON.parse(text);
      } catch {
        if (res.ok) throw new CheqroomError(`Cheqroom returned HTTP ${res.status} with a body that is not JSON for ${label}.`, res.status);
      }
    }
    if (!res.ok) throw this.toError(res, parsed, text, label);
    return { status: res.status, headers: res.headers, body: parsed };
  }

  /** Passes Cheqroom's documented {status, message} through as it is, with a hint for the common cases. */
  private toError(res: Response, body: any, text: string, label: string): CheqroomError {
    const status = typeof body?.status === "string" ? body.status : undefined;
    const message = typeof body?.message === "string" ? body.message : undefined;
    let detail = [status, message].filter(Boolean).join(": ");
    if (!detail) detail = text.trim().slice(0, 300) || "no error body";
    // Never echo the key, even if an upstream error were to contain it.
    if (this.config.apiKey) detail = detail.split(this.config.apiKey).join("[redacted]");
    let hint = "";
    if (res.status === 401) {
      hint = " Check CHEQROOM_API_KEY (it may have been regenerated or revoked) and CHEQROOM_USER_ID.";
    } else if (res.status === 403) {
      hint = " The key has the same role and permissions as the user who created it; that user may not see this data.";
    } else if (res.status === 404) {
      hint = " Check the id, and that CHEQROOM_USER_ID is the user the key belongs to.";
    } else if (res.status === 422) {
      hint = " Cheqroom rejected the parameters; the message says which.";
    } else if (res.status === 429) {
      const wait = res.headers.get("Retry-After");
      hint = ` Cheqroom rate limited this call${wait ? `; retry after ${wait} seconds` : ""}.`;
    }
    return new CheqroomError(`Cheqroom returned HTTP ${res.status} for ${label}: ${detail}.${hint}`, res.status);
  }
}
