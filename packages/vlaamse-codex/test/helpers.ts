import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createServer } from "../src/tools.js";
import { CodexClient, CodexConfig, DEFAULT_BASE_URL } from "../src/client.js";

export const FIXTURES = join(import.meta.dirname, "fixtures");

export function fixtureText(name: string): string {
  return readFileSync(join(FIXTURES, `${name}.json`), "utf8");
}

interface Operation {
  method: string;
  path: string;
  query: string[];
  body: boolean;
}
const SPEC = JSON.parse(fixtureText("swagger-operations")) as { operations: Operation[]; searchInputProperties: string[] };
export const SEARCH_INPUT_FIELDS = SPEC.searchInputProperties;

/** The Swagger operation a concrete request matches, or undefined. Path parameters match one segment. */
export function matchOperation(method: string, pathname: string): Operation | undefined {
  const candidates = SPEC.operations.filter((o) => {
    if (o.method !== method) return false;
    const re = new RegExp("^" + o.path.replace(/\{[^}]+\}/g, "[^/]+") + "$", "i");
    return re.test(pathname);
  });
  // Prefer the operation with the fewest path parameters (literal segments win, e.g. /Zoeken over /{id}).
  return candidates.sort((a, b) => (a.path.match(/\{/g)?.length ?? 0) - (b.path.match(/\{/g)?.length ?? 0))[0];
}

export interface Recorded {
  method: string;
  url: URL;
  body: any;
}

type Answer = string | { status: number; fixture?: string; raw?: string };

/**
 * Fake fetch. `routes` maps "METHOD /path" (exact pathname) to a fixture name or a status answer.
 * Every request must match a documented Swagger operation and use only documented query parameters.
 */
export function mockFetch(routes: Record<string, Answer | ((u: URL) => Answer)>) {
  const requests: Recorded[] = [];
  const impl = (async (url: string, init: RequestInit) => {
    const u = new URL(url);
    const method = init.method ?? "GET";
    const op = matchOperation(method, u.pathname);
    if (!op) throw new Error(`Undocumented operation: ${method} ${u.pathname}`);
    for (const k of u.searchParams.keys()) {
      if (!op.query.includes(k)) throw new Error(`Undocumented query parameter ${k} on ${op.method} ${op.path}`);
    }
    const body = init.body ? JSON.parse(String(init.body)) : undefined;
    if (body && !Array.isArray(body)) {
      for (const k of Object.keys(body)) if (!SEARCH_INPUT_FIELDS.includes(k)) throw new Error(`Undocumented body field ${k}`);
    }
    requests.push({ method, url: u, body });
    const r = routes[`${method} ${u.pathname}`];
    if (r === undefined) throw new Error(`No mock for ${method} ${u.pathname}`);
    const a = typeof r === "function" ? r(u) : r;
    if (typeof a === "string") return new Response(fixtureText(a), { status: 200, headers: { "Content-Type": "application/json" } });
    const text = a.fixture ? fixtureText(a.fixture) : (a.raw ?? "");
    return new Response(text, { status: a.status, headers: { "Content-Type": "application/json" } });
  }) as unknown as typeof fetch;
  return { impl, requests };
}

export function makeCodex(fetchImpl: typeof fetch, extra: Partial<CodexConfig> = {}) {
  return new CodexClient({ baseUrl: DEFAULT_BASE_URL, cacheSeconds: 0, timeoutMs: 5000, fetchImpl, ...extra });
}

export async function connect(codex: CodexClient) {
  const server = createServer(codex);
  const [a, b] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "test", version: "1.0.0" });
  await Promise.all([server.connect(a), client.connect(b)]);
  return client;
}

export async function callJson(client: Client, name: string, args: Record<string, unknown> = {}) {
  const res: any = await client.callTool({ name, arguments: args });
  const text = res.content?.[0]?.text ?? "{}";
  let data: any;
  try {
    data = JSON.parse(text);
  } catch {
    data = { raw: text };
  }
  return { isError: Boolean(res.isError), data };
}
