import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createServer } from "../src/tools.js";
import { DeLijnClient, DeLijnConfig, DEFAULT_CORE_BASE_URL, DEFAULT_SEARCH_BASE_URL } from "../src/client.js";

export const FIXTURES = join(import.meta.dirname, "fixtures");
const load = (name: string) => JSON.parse(readFileSync(join(FIXTURES, name), "utf8"));

/** Response samples from De Lijn's published OpenAPI definitions, keyed by path template. */
export const CORE: Record<string, any> = load("documented-core.json");
export const SEARCH: Record<string, any> = load("documented-search.json");
/** Paths and query parameter names from the same OpenAPI definitions (data.delijn.be, fetched 2026-12-24). */
export const OPENAPI: { core: { server: string; paths: Record<string, string[]> }; search: { server: string; paths: Record<string, string[]> } } =
  load("openapi-operations.json");

export const TEST_KEY = "test-subscription-key";

function templateToRegex(t: string): RegExp {
  return new RegExp("^" + t.replace(/\{[^}]+\}/g, "[^/]+") + "$");
}

/** Find the OpenAPI path template a concrete path belongs to. Literal segments beat placeholders. */
export function matchTemplate(api: "core" | "search", path: string): string | undefined {
  const candidates = Object.keys(OPENAPI[api].paths).filter((t) => templateToRegex(t).test(path));
  const holes = (t: string) => t.match(/\{/g)?.length ?? 0;
  candidates.sort((a, b) => holes(a) - holes(b));
  return candidates[0];
}

export interface Recorded {
  api: "core" | "search";
  url: URL;
  template: string | undefined;
  headers: Record<string, string>;
}

/**
 * Fake fetch that answers from the documented samples.
 * `overrides[template]` replaces the body (object) or returns a full Response (function).
 */
export function mockFetch(overrides: Record<string, unknown | ((url: URL) => Response | unknown)> = {}) {
  const requests: Recorded[] = [];
  const impl = (async (input: string, init: RequestInit) => {
    const url = new URL(input);
    const api = url.href.startsWith(DEFAULT_SEARCH_BASE_URL) ? "search" : "core";
    const base = api === "search" ? DEFAULT_SEARCH_BASE_URL : DEFAULT_CORE_BASE_URL;
    const path = decodeURIComponent(url.href.slice(base.length).split("?")[0]);
    const template = matchTemplate(api, path);
    requests.push({ api, url, template, headers: init.headers as Record<string, string> });
    if (!template) return new Response(JSON.stringify({ statusCode: 404, message: "Resource not found" }), { status: 404 });
    const o = overrides[template];
    const v = typeof o === "function" ? (o as (u: URL) => unknown)(url) : o;
    if (v instanceof Response) return v;
    const body = v ?? (api === "search" ? SEARCH : CORE)[template];
    return new Response(JSON.stringify(body ?? {}), { status: 200, headers: { "Content-Type": "application/json" } });
  }) as unknown as typeof fetch;
  return { impl, requests };
}

export function makeDeLijn(fetchImpl: typeof fetch, extra: Partial<DeLijnConfig> = {}) {
  return new DeLijnClient({
    subscriptionKey: TEST_KEY,
    coreBaseUrl: DEFAULT_CORE_BASE_URL,
    searchBaseUrl: DEFAULT_SEARCH_BASE_URL,
    cacheSeconds: 0,
    timeoutMs: 5000,
    fetchImpl,
    ...extra,
  });
}

export async function connect(delijn: DeLijnClient) {
  const server = createServer(delijn);
  const [a, b] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "test", version: "1.0.0" });
  await Promise.all([server.connect(a), client.connect(b)]);
  return client;
}

export async function callJson(client: Client, name: string, args: Record<string, unknown> = {}) {
  const res: any = await client.callTool({ name, arguments: args });
  const text = res.content?.[0]?.text ?? "{}";
  return { isError: Boolean(res.isError), data: JSON.parse(text) };
}
