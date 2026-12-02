// Offline fake of the Teamleader API. Fixtures are synthetic, shaped after the documented samples
// at https://developer.focus.teamleader.eu/docs/api
import { MemoryTokenStore, TeamleaderClient, type TokenSet } from "../src/client.js";

export type Handler = (body: any) => unknown | { status: number; body?: unknown; headers?: Record<string, string> };
export interface Recorded {
  url: string;
  method: string;
  body: any;
  auth?: string;
}

export function reply(status: number, body?: unknown, headers: Record<string, string> = {}) {
  return { __reply: true, status, body, headers };
}

export function fakeApi(routes: Record<string, Handler | Handler[]>) {
  const calls: Recorded[] = [];
  const counters: Record<string, number> = {};
  const f = (async (input: string | URL, init?: RequestInit) => {
    const url = String(input);
    const raw = String(init?.body ?? "");
    let body: any = raw;
    try {
      body = JSON.parse(raw);
    } catch {
      body = Object.fromEntries(new URLSearchParams(raw));
    }
    const auth = (init?.headers as Record<string, string> | undefined)?.Authorization;
    calls.push({ url, method: init?.method ?? "GET", body, auth });
    const key = url.replace("https://api.focus.teamleader.eu/", "").replace("https://focus.teamleader.eu/oauth2/", "oauth:");
    const route = routes[key];
    if (!route) return new Response(JSON.stringify({ errors: [{ title: `no fake for ${key}` }] }), { status: 404 });
    const n = (counters[key] = (counters[key] ?? 0) + 1);
    const h = Array.isArray(route) ? route[Math.min(n - 1, route.length - 1)] : route;
    const out: any = h(body);
    if (out && out.__reply) {
      return new Response(out.body === undefined ? null : JSON.stringify(out.body), { status: out.status, headers: out.headers });
    }
    if (out === undefined) return new Response(null, { status: 204 });
    return new Response(JSON.stringify(out), { status: 200, headers: { "Content-Type": "application/json" } });
  }) as typeof fetch;
  return { fetch: f, calls };
}

export const NOW = Date.parse("2026-12-02T10:00:00Z");

export function validTokens(): TokenSet {
  return { access_token: "access-1", refresh_token: "refresh-1", expires_at: NOW + 3_000_000 };
}

export function makeClient(routes: Record<string, Handler | Handler[]>, tokens: TokenSet | null = validTokens()) {
  const api = fakeApi(routes);
  const store = new MemoryTokenStore(tokens);
  const sleeps: number[] = [];
  const client = new TeamleaderClient({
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

/** paginate a fixed array the way Teamleader does ({ page: { size, number } }) */
export function paged<T>(rows: T[], filterFn: (row: T, body: any) => boolean = () => true): Handler {
  return (body) => {
    const size = body?.page?.size ?? 20;
    const number = body?.page?.number ?? 1;
    const matching = rows.filter((r) => filterFn(r, body));
    return { data: matching.slice((number - 1) * size, number * size), meta: { page: { size, number }, matches: matching.length } };
  };
}
