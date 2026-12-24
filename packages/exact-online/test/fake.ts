// Offline fake of the Exact Online REST API. All fixtures are synthetic; field names follow the reference at
// https://start.exactonline.be/docs/HlpRestAPIResources.aspx
import { ExactOnlineClient, MemoryTokenStore, type TokenSet } from "../src/client.js";

export const BASE = "https://start.exactonline.be";
export const DIVISION = 123456;

export interface Req {
  query: Record<string, string>;
  body: any;
  url: string;
}
export type Handler = (req: Req) => unknown;
export interface Recorded {
  url: string;
  path: string;
  query: Record<string, string>;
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
    const u = new URL(url);
    const raw = init?.body === undefined ? "" : String(init.body);
    let body: any = undefined;
    if (raw) {
      try {
        body = JSON.parse(raw);
      } catch {
        body = Object.fromEntries(new URLSearchParams(raw));
      }
    }
    const query = Object.fromEntries(u.searchParams);
    const key = u.pathname.startsWith("/api/oauth2/") ? `oauth:${u.pathname.slice(12)}` : u.pathname.replace("/api/v1/", "");
    const auth = (init?.headers as Record<string, string> | undefined)?.Authorization;
    calls.push({ url, path: key, query, method: init?.method ?? "GET", body, auth });
    const route = routes[key];
    if (!route) {
      return new Response(JSON.stringify({ error: { code: "", message: { lang: "", value: `no fake for ${key}` } } }), { status: 404 });
    }
    const n = (counters[key] = (counters[key] ?? 0) + 1);
    const h = Array.isArray(route) ? route[Math.min(n - 1, route.length - 1)] : route;
    const out: any = h({ query, body, url });
    if (out && out.__reply) {
      return new Response(out.body === undefined ? null : JSON.stringify(out.body), { status: out.status, headers: out.headers });
    }
    return new Response(JSON.stringify(out), { status: 200, headers: { "Content-Type": "application/json" } });
  }) as typeof fetch;
  return { fetch: f, calls };
}

export const NOW = Date.parse("2026-12-15T10:00:00Z");

export function validTokens(): TokenSet {
  return { access_token: "access-1", refresh_token: "refresh-1", expires_at: NOW + 500_000 };
}

export function makeClient(
  routes: Record<string, Handler | Handler[]>,
  tokens: TokenSet | null = validTokens(),
  division: number | null = DIVISION,
) {
  const api = fakeApi(routes);
  const store = new MemoryTokenStore(tokens);
  const sleeps: number[] = [];
  const client = new ExactOnlineClient({
    clientId: "client-id",
    clientSecret: "client-secret",
    redirectUri: "https://mcp.example.com/exact/callback",
    baseUrl: BASE,
    division: division ?? undefined,
    store,
    fetch: api.fetch,
    now: () => NOW,
    sleep: async (ms) => {
      sleeps.push(ms);
    },
  });
  return { client, store, calls: api.calls, sleeps };
}

/** OData v2 date literal as Exact returns it in JSON */
export function odate(iso: string): string {
  return `/Date(${Date.parse(iso)})/`;
}

/** One OData v2 collection answer: { d: { results, __next } }, paged the way Exact does (60 rows, __next link). */
export function paged<T>(rows: T[], pageSize = 60): Handler {
  return ({ query, url }) => {
    const skip = Number(query.$skiptoken ?? 0);
    const slice = rows.slice(skip, skip + pageSize);
    const d: any = { results: slice.map((r) => ({ __metadata: { uri: "x", type: "Exact.Web.Api.Models" }, ...r })) };
    if (skip + pageSize < rows.length) {
      const u = new URL(url);
      u.searchParams.set("$skiptoken", String(skip + pageSize));
      d.__next = u.toString();
    }
    return { d };
  };
}

export const ME = {
  d: {
    results: [
      {
        __metadata: { uri: "x" },
        UserID: "11111111-1111-4111-8111-111111111111",
        FullName: "Ann Peeters",
        Email: "ann@example.be",
        LanguageCode: "nl-BE",
        CurrentDivision: DIVISION,
        DivisionCustomerName: "Voorbeeld BV",
        DivisionCustomerVatNumber: "BE0123456789",
      },
    ],
  },
};
