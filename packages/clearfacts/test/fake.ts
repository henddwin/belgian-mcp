// Offline fake of the ClearFacts API. Fixtures are synthetic, shaped after the documented samples
// at https://developer.clearfacts.be/ (Acme Company, 0123123123 and friends).
import { ClearfactsClient, MemoryTokenStore, type TokenSet } from "../src/client.js";

export type Handler = (variables: any, call: Recorded) => unknown;
export interface Recorded {
  url: string;
  method: string;
  /** GraphQL operation name, "oauth:token", "oauth:refresh" or "userinfo" */
  key: string;
  query?: string;
  variables?: any;
  /** form fields of a token request */
  form?: Record<string, string>;
  file?: { name: string; type: string; size: number; text: string };
  contentType?: string;
  auth?: string;
}

export function reply(status: number, body?: unknown, headers: Record<string, string> = {}) {
  return { __reply: true, status, body, headers };
}

/** A GraphQL error response as the live API sends it: HTTP 200, errors array, null data. */
export function gqlError(message: string, category = "graphql", field?: string) {
  return reply(200, { errors: [{ message, path: field ? [field] : undefined, extensions: { category } }], data: field ? { [field]: null } : undefined });
}

export function fakeApi(routes: Record<string, Handler | Handler[]>) {
  const calls: Recorded[] = [];
  const counters: Record<string, number> = {};
  const f = (async (input: string | URL, init?: RequestInit) => {
    const url = String(input);
    const headers = (init?.headers ?? {}) as Record<string, string>;
    const rec: Recorded = { url, method: init?.method ?? "GET", key: "", auth: headers.Authorization, contentType: headers["Content-Type"] };
    if (url === "https://api.clearfacts.be/graphql") {
      if (init?.body instanceof FormData) {
        rec.query = String(init.body.get("query"));
        rec.variables = JSON.parse(String(init.body.get("variables")));
        const file = init.body.get("file") as File;
        rec.file = { name: file.name, type: file.type, size: file.size, text: await file.text() };
        rec.contentType = "multipart/form-data";
      } else {
        const body = JSON.parse(String(init?.body));
        rec.query = body.query;
        rec.variables = body.variables;
      }
      rec.key = /(query|mutation)\s+(\w+)/.exec(rec.query ?? "")?.[2] ?? "unknown";
    } else if (url.endsWith("/oauth2-server/userinfo")) {
      rec.key = "userinfo";
    } else if (url.endsWith("/oauth2-server/token")) {
      rec.form = Object.fromEntries(new URLSearchParams(String(init?.body ?? "")));
      rec.key = rec.form.grant_type === "refresh_token" ? "oauth:refresh" : "oauth:token";
    }
    calls.push(rec);
    const route = routes[rec.key];
    if (!route) return new Response(JSON.stringify({ message: `no fake for ${rec.key} (${url})` }), { status: 404 });
    const n = (counters[rec.key] = (counters[rec.key] ?? 0) + 1);
    const h = Array.isArray(route) ? route[Math.min(n - 1, route.length - 1)] : route;
    const out: any = h(rec.variables ?? rec.form, rec);
    if (out && out.__reply) {
      return new Response(out.body === undefined ? null : JSON.stringify(out.body), { status: out.status, headers: out.headers });
    }
    const body = rec.key === "userinfo" || rec.key.startsWith("oauth:") ? out : { data: out };
    return new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });
  }) as typeof fetch;
  return { fetch: f, calls };
}

export const NOW = Date.parse("2026-12-15T10:00:00Z");
/** Synthetic personal access token: 80 characters, like the documented format. */
export const PAT = "t".repeat(80);

export function validTokens(): TokenSet {
  return { access_token: "access-1", refresh_token: "refresh-1", expires_at: NOW + 3_000_000 };
}

/** Client with a personal access token (the common setup). */
export function makeClient(routes: Record<string, Handler | Handler[]>) {
  const api = fakeApi(routes);
  const sleeps: number[] = [];
  const client = new ClearfactsClient({
    accessToken: PAT,
    store: new MemoryTokenStore(null),
    fetch: api.fetch,
    now: () => NOW,
    sleep: async (ms) => {
      sleeps.push(ms);
    },
  });
  return { client, calls: api.calls, sleeps };
}

/** Client in OpenID Connect mode (rotating refresh tokens). */
export function makeOidcClient(routes: Record<string, Handler | Handler[]>, tokens: TokenSet | null = validTokens()) {
  const api = fakeApi(routes);
  const store = new MemoryTokenStore(tokens);
  const client = new ClearfactsClient({
    clientId: "client-id",
    clientSecret: "client-secret",
    redirectUri: "http://localhost:8765/callback",
    store,
    fetch: api.fetch,
    now: () => NOW,
    sleep: async () => undefined,
  });
  return { client, store, calls: api.calls };
}
