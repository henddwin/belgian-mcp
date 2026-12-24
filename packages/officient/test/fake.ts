// Offline fake of the Officient API. Fixtures are synthetic, shaped after the documented samples
// at https://apidocs.officient.io/reference
import { MemoryTokenStore, OfficientClient, type TokenSet } from "../src/client.js";

export interface Req {
  method: string;
  path: string;
  query: Record<string, string>;
  body: any;
}
export type Handler = (req: Req) => unknown;
export interface Recorded extends Req {
  url: string;
  auth?: string;
  headers: Record<string, string>;
}

export function reply(status: number, body?: unknown, headers: Record<string, string> = {}) {
  return { __reply: true, status, body, headers };
}

/** routes are keyed "METHOD /path" (path without /1.0), e.g. "GET /people/list" */
export function fakeApi(routes: Record<string, Handler | Handler[]>) {
  const calls: Recorded[] = [];
  const counters: Record<string, number> = {};
  const f = (async (input: string | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    const method = init?.method ?? "GET";
    const path = url.pathname.replace(/^\/1\.0/, "");
    let body: any;
    try {
      body = init?.body ? JSON.parse(String(init.body)) : undefined;
    } catch {
      body = String(init?.body);
    }
    const headers = (init?.headers ?? {}) as Record<string, string>;
    const req: Req = { method, path, query: Object.fromEntries(url.searchParams), body };
    calls.push({ ...req, url: String(input), auth: headers.Authorization, headers });
    const key = `${method} ${path}`;
    const route = routes[key];
    if (!route) return new Response(JSON.stringify({ status_code: 400, reason_phrase: `no fake for ${key}` }), { status: 400 });
    const n = (counters[key] = (counters[key] ?? 0) + 1);
    const h = Array.isArray(route) ? route[Math.min(n - 1, route.length - 1)] : route;
    const out: any = h(req);
    if (out && out.__reply) {
      return new Response(out.body === undefined ? null : JSON.stringify(out.body), { status: out.status, headers: out.headers });
    }
    return new Response(JSON.stringify(out), { status: 200, headers: { "Content-Type": "application/json" } });
  }) as typeof fetch;
  return { fetch: f, calls };
}

export const NOW = Date.parse("2026-12-15T10:00:00Z");

export function validTokens(): TokenSet {
  return { access_token: "access-1", refresh_token: "refresh-1", expires_at: NOW + 3_000_000 };
}

export function makeClient(
  routes: Record<string, Handler | Handler[]>,
  tokens: TokenSet | null = validTokens(),
  extra: { staticToken?: string } = {},
) {
  const api = fakeApi(routes);
  const store = new MemoryTokenStore(tokens);
  const sleeps: number[] = [];
  // a virtual clock: sleeping moves it forward, so the rate limiter can be tested without waiting
  let t = NOW;
  const client = new OfficientClient({
    clientId: "client-id",
    clientSecret: "client-secret",
    store,
    fetch: api.fetch,
    now: () => t,
    sleep: async (ms) => {
      sleeps.push(ms);
      t += ms;
    },
    ...extra,
  });
  return { client, store, calls: api.calls, sleeps };
}

/** paginate a fixed array the way Officient does (?page=0,1,2.. with 30 per page) */
export function paged<T>(rows: T[], withTotal = false): Handler {
  return (req) => {
    const page = Number(req.query.page ?? 0);
    return { data: rows.slice(page * 30, page * 30 + 30), ...(withTotal ? { total_record_count: rows.length } : {}) };
  };
}
