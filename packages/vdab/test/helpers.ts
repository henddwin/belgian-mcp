import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createServer } from "../src/tools.js";
import { DEFAULT_COMPETENT_BASE_URL, DEFAULT_EVENTS_BASE_URL, VdabClient, VdabConfig } from "../src/client.js";

export const FIXTURES = join(import.meta.dirname, "fixtures");
export const TEST_KEY = "test-client-id-0000";

export function fixture(name: string): string {
  return readFileSync(join(FIXTURES, `${name}.json`), "utf8");
}

export interface Recorded {
  url: string;
  method: string;
  headers: Record<string, string>;
}

export type Route = { status?: number; fixture: string };

/**
 * Fake fetch. `routes` maps a regular expression on the URL path to a fixture.
 * Unmatched requests answer 599 so a test notices an unexpected call.
 */
export function mockFetch(routes: [RegExp, Route | string][]) {
  const requests: Recorded[] = [];
  const impl = (async (url: string, init: RequestInit) => {
    requests.push({ url, method: String(init.method), headers: init.headers as Record<string, string> });
    const path = new URL(url).pathname;
    for (const [re, r] of routes) {
      if (re.test(path)) {
        const route = typeof r === "string" ? { fixture: r } : r;
        return new Response(fixture(route.fixture), { status: route.status ?? 200, headers: { "Content-Type": "application/hal+json" } });
      }
    }
    return new Response("no route in test", { status: 599 });
  }) as unknown as typeof fetch;
  return { impl, requests };
}

export function makeVdab(fetchImpl: typeof fetch, extra: Partial<VdabConfig> = {}) {
  return new VdabClient({
    apiKey: TEST_KEY,
    competentBaseUrl: DEFAULT_COMPETENT_BASE_URL,
    eventsBaseUrl: DEFAULT_EVENTS_BASE_URL,
    cacheSeconds: 0,
    timeoutMs: 5000,
    fetchImpl,
    ...extra,
  });
}

export async function connect(vdab: VdabClient) {
  const server = createServer(vdab);
  const [a, b] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "test", version: "1.0.0" });
  await Promise.all([server.connect(a), client.connect(b)]);
  return client;
}

export async function callJson(client: Client, name: string, args: Record<string, unknown> = {}) {
  const res: any = await client.callTool({ name, arguments: args });
  const text = res.content?.[0]?.text ?? "{}";
  return { isError: Boolean(res.isError), data: JSON.parse(text), text };
}

const OPS = JSON.parse(readFileSync(join(FIXTURES, "openapi-operations.json"), "utf8"));

/** Every request must hit a documented path template with only documented query parameters. */
export function assertDocumented(requests: Recorded[], expect: (v: unknown, msg?: string) => any) {
  for (const r of requests) {
    const u = new URL(r.url);
    const api = u.href.startsWith(OPS.competent_server) ? "competent" : u.href.startsWith(OPS.events_server) ? "events" : null;
    expect(api, `unknown host in ${r.url}`).not.toBeNull();
    const base = new URL(OPS[`${api}_server`]).pathname;
    const rel = u.pathname.slice(base.length);
    const match = Object.entries(OPS[api!] as Record<string, string[]>).find(([op]) => {
      const [method, tpl] = op.split(" ");
      if (method !== r.method) return false;
      const re = new RegExp("^" + tpl.replace(/\{[^}]+\}/g, "[^/]+") + "$");
      return re.test(rel);
    });
    expect(match, `${r.method} ${rel} is not in the OpenAPI file`).toBeDefined();
    for (const k of new Set(u.searchParams.keys())) expect(match![1], `${rel} has no query parameter ${k}`).toContain(k);
  }
}
