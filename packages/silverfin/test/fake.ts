// Offline fake of the Silverfin API. Fixtures are synthetic, shaped after the documented response schemas
// at https://developer.silverfin.com/reference
import { MemoryTokenStore, SilverfinClient, type TokenSet } from "../src/client.js";

export interface Recorded {
  url: string;
  method: string;
  /** path below /api/v4/f/<firm_id>, or "oauth:token" */
  path: string;
  query: Record<string, string>;
  /** multipart fields in order, for POST calls */
  form: [string, string][];
  auth?: string;
  headers: Record<string, string>;
}
export type Handler = (call: Recorded) => unknown;

export function reply(status: number, body?: unknown, headers: Record<string, string> = {}) {
  return { __reply: true, status, body, headers };
}

export const FIRM = "1001";
const API = `https://live.getsilverfin.com/api/v4/f/${FIRM}`;

/** routes are keyed "GET /companies" or "POST oauth:token" */
export function fakeApi(routes: Record<string, Handler | Handler[]>) {
  const calls: Recorded[] = [];
  const counters: Record<string, number> = {};
  const f = (async (input: string | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    const method = init?.method ?? "GET";
    const full = url.origin + url.pathname;
    const path = full.startsWith(API) ? full.slice(API.length) : url.pathname.endsWith("/oauth/token") ? "oauth:token" : url.pathname;
    const form: [string, string][] = [];
    if (init?.body instanceof FormData) for (const [k, v] of init.body.entries()) form.push([k, String(v)]);
    const headers = (init?.headers as Record<string, string> | undefined) ?? {};
    const call: Recorded = { url: String(input), method, path, query: Object.fromEntries(url.searchParams), form, auth: headers.Authorization, headers };
    calls.push(call);
    const key = `${method} ${path}`;
    const route = routes[key];
    if (!route) return new Response(JSON.stringify({ error: `no fake for ${key}` }), { status: 404 });
    const n = (counters[key] = (counters[key] ?? 0) + 1);
    const h = Array.isArray(route) ? route[Math.min(n - 1, route.length - 1)] : route;
    const out: any = await h(call);
    if (out && out.__reply) {
      return new Response(out.body === undefined ? null : typeof out.body === "string" ? out.body : JSON.stringify(out.body), {
        status: out.status,
        headers: out.headers,
      });
    }
    return new Response(JSON.stringify(out), { status: 200, headers: { "Content-Type": "application/json" } });
  }) as typeof fetch;
  return { fetch: f, calls };
}

export const NOW = Date.parse("2026-12-15T10:00:00Z");

export function validTokens(): TokenSet {
  return { access_token: "access-1", refresh_token: "refresh-1", expires_at: NOW + 3_000_000, firm_id: FIRM };
}

export function makeClient(routes: Record<string, Handler | Handler[]>, tokens: TokenSet | null = validTokens()) {
  const api = fakeApi(routes);
  const store = new MemoryTokenStore(tokens);
  const sleeps: number[] = [];
  const client = new SilverfinClient({
    clientId: "client-id",
    clientSecret: "client-secret",
    redirectUri: "http://localhost:8765/callback",
    store,
    fetch: api.fetch,
    now: () => NOW,
    sleep: async (ms) => {
      sleeps.push(ms);
    },
  });
  return { client, store, calls: api.calls, sleeps };
}

/** paginate a fixed array the way Silverfin does (page, per_page query parameters, bare JSON array) */
export function paged<T>(rows: T[], filterFn: (row: T, call: Recorded) => boolean = () => true): Handler {
  return (call) => {
    const size = Number(call.query.per_page ?? 200);
    const page = Number(call.query.page ?? 1);
    return rows.filter((r) => filterFn(r, call)).slice((page - 1) * size, page * size);
  };
}
