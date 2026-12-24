// Offline fake of the WinBooks on Web REST API. Fixtures are synthetic, shaped after the documented samples in
// https://help-winbooks.atlassian.net/wiki/spaces/DEV/pages/3211271/WinBooks+on+Web+Rest+API
import { MemoryTokenStore, WinbooksClient, type TokenSet } from "../src/client.js";

export const HOST = "https://rapi.example.test";
export const FOLDER = "DEMO_FOLDER";

export interface Recorded {
  url: string;
  /** "<METHOD> <path after the host, without query>" */
  key: string;
  method: string;
  query: Record<string, string>;
  body: any;
  headers: Record<string, string>;
}
export type Handler = (req: Recorded) => unknown;

export function reply(status: number, body?: unknown, headers: Record<string, string> = {}) {
  return { __reply: true, status, body, headers };
}

export function fakeApi(routes: Record<string, Handler | Handler[]>) {
  const calls: Recorded[] = [];
  const counters: Record<string, number> = {};
  const f = (async (input: string | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    const raw = String(init?.body ?? "");
    let body: any = raw;
    try {
      body = JSON.parse(raw);
    } catch {
      body = Object.fromEntries(new URLSearchParams(raw));
    }
    const method = init?.method ?? "GET";
    const key = `${method} ${decodeURIComponent(url.pathname)}`;
    const rec: Recorded = {
      url: String(input),
      key,
      method,
      query: Object.fromEntries(url.searchParams),
      body,
      headers: (init?.headers ?? {}) as Record<string, string>,
    };
    calls.push(rec);
    const route = routes[key];
    if (!route) return new Response(`no fake for ${key}`, { status: 404 });
    const n = (counters[key] = (counters[key] ?? 0) + 1);
    const h = Array.isArray(route) ? route[Math.min(n - 1, route.length - 1)] : route;
    const out: any = h(rec);
    if (out && out.__reply) {
      const text = out.body === undefined ? null : typeof out.body === "string" ? out.body : JSON.stringify(out.body);
      return new Response(text, { status: out.status, headers: out.headers });
    }
    if (out === undefined) return new Response(null, { status: 200 });
    return new Response(JSON.stringify(out), { status: 200, headers: { "Content-Type": "application/json" } });
  }) as typeof fetch;
  return { fetch: f, calls };
}

export const NOW = Date.parse("2026-12-15T10:00:00Z");

export function validTokens(): TokenSet {
  return { access_token: "access-1", refresh_token: "refresh-1", expires_at: NOW + 600_000 };
}

/** the documented token response shape (expires_in is a string in the sample) */
export const tokenResponse = (n: number) => ({
  access_token: `access-${n}`,
  scope: null,
  token_type: "bearer",
  expires_in: "900",
  refresh_token: `refresh-${n}`,
});

export function makeClient(routes: Record<string, Handler | Handler[]>, tokens: TokenSet | null = validTokens()) {
  const api = fakeApi(routes);
  const store = new MemoryTokenStore(tokens);
  const sleeps: number[] = [];
  const client = new WinbooksClient({
    host: `${HOST}/`,
    email: "integration@example.test",
    exchangeToken: "exchange-token-synthetic",
    folder: FOLDER,
    store,
    fetch: api.fetch,
    now: () => NOW,
    sleep: async (ms) => {
      sleeps.push(ms);
    },
  });
  return { client, store, calls: api.calls, sleeps };
}

/** route key helpers */
export const criteriaRoute = (oms: string, folder = FOLDER) => `POST /app/${oms}/Folder/${folder}/ExecuteCriteria`;
export const getRoute = (om: string, code: string, folder = FOLDER) => `GET /app/${om}/${code}/Folder/${folder}`;
