// Offline fake of the Banqup API. Fixtures in test/fixtures are the sample responses published in Banqup's
// OpenAPI specifications (https://docs.btx.banqup.com/docs/api-explorer-LD/start); the rest is synthetic.
import fs from "node:fs";
import { BanqupClient } from "../src/client.js";

export const HOST = "api.btx.eu.banqup.com";
export const SPACE = "00000001-0000-0000-0000-000000000000";

export interface Recorded {
  url: string;
  path: string;
  query: URLSearchParams;
  method: string;
  body: any;
  auth?: string;
  contentType?: string;
}
export type Handler = (call: Recorded) => unknown;

export function reply(status: number, body?: unknown, headers: Record<string, string> = {}) {
  return { __reply: true, status, body, headers };
}

export function fixture(name: string): any {
  return JSON.parse(fs.readFileSync(new URL(`./fixtures/${name}.json`, import.meta.url), "utf8"));
}

/** A token shaped like a JWT whose `exp` claim is `expSeconds`. */
export function jwt(expSeconds: number, tag = "t"): string {
  const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");
  return `${b64({ alg: "none" })}.${b64({ exp: expSeconds, tag })}.sig`;
}

export const NOW = Date.parse("2026-12-15T10:00:00Z");
export const TOKEN_PATH = "/oauth2/client_credential/gettoken";

/** Routes are keyed by "METHOD /path" (without query string). A list of handlers is used in order. */
export function fakeApi(routes: Record<string, Handler | Handler[]>) {
  const calls: Recorded[] = [];
  const counters: Record<string, number> = {};
  let tokens = 0;
  const f = (async (input: string | URL, init?: RequestInit) => {
    const u = new URL(String(input));
    const raw = init?.body === undefined ? "" : String(init.body);
    let body: any = raw || undefined;
    if (raw) {
      try {
        body = JSON.parse(raw);
      } catch {
        body = Object.fromEntries(new URLSearchParams(raw));
      }
    }
    const headers = (init?.headers ?? {}) as Record<string, string>;
    const method = init?.method ?? "GET";
    const call: Recorded = { url: u.toString(), path: u.pathname, query: u.searchParams, method, body, auth: headers.Authorization, contentType: headers["Content-Type"] };
    calls.push(call);
    const key = `${method} ${u.pathname}`;
    let route = routes[key];
    if (!route && u.pathname === TOKEN_PATH) {
      // default token endpoint: a fresh JWT valid for 5 minutes
      route = () => ({ access_token: jwt(NOW / 1000 + 300, `tok-${++tokens}`), token_type: "Bearer" });
    }
    if (!route) {
      return new Response(JSON.stringify({ status: 404, error: "NOT_FOUND", title: "Not Found", detail: `no fake for ${key}` }), { status: 404 });
    }
    const n = (counters[key] = (counters[key] ?? 0) + 1);
    const h = Array.isArray(route) ? route[Math.min(n - 1, route.length - 1)] : route;
    const out: any = h(call);
    if (out && out.__reply) {
      const b = out.body;
      const payload = b === undefined ? null : Buffer.isBuffer(b) ? new Uint8Array(b) : typeof b === "string" ? b : JSON.stringify(b);
      return new Response(payload, { status: out.status, headers: out.headers });
    }
    if (out === undefined) return new Response(null, { status: 204 });
    return new Response(JSON.stringify(out), { status: 200, headers: { "Content-Type": "application/json" } });
  }) as typeof fetch;
  return { fetch: f, calls };
}

export function makeClient(routes: Record<string, Handler | Handler[]>, opts: { spaceId?: string | null; host?: string } = {}) {
  const api = fakeApi(routes);
  const sleeps: number[] = [];
  const client = new BanqupClient({
    clientId: "client-id",
    clientSecret: "client-secret",
    host: opts.host,
    spaceId: opts.spaceId === null ? undefined : (opts.spaceId ?? SPACE),
    fetch: api.fetch,
    now: () => NOW,
    sleep: async (ms) => {
      sleeps.push(ms);
    },
  });
  /** calls without the token requests */
  const apiCalls = () => api.calls.filter((c) => c.path !== TOKEN_PATH);
  return { client, calls: api.calls, apiCalls, sleeps };
}

/** Page a fixed array the way Banqup does: zero-based `page`, `pageSize`, optional totalElements. */
export function paged<T>(key: string, rows: T[], filterFn: (row: T, call: Recorded) => boolean = () => true): Handler {
  return (call) => {
    const pageSize = Number(call.query.get("pageSize") ?? 20);
    const page = Number(call.query.get("page") ?? 0);
    const matching = rows.filter((r) => filterFn(r, call));
    return { [key]: matching.slice(page * pageSize, (page + 1) * pageSize), totalElements: matching.length, currentPage: page, pageSize };
  };
}
