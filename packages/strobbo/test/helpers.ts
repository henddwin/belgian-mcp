import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createServer } from "../src/tools.js";
import { StrobboClient, StrobboConfig } from "../src/client.js";

export const FIXTURES = join(import.meta.dirname, "fixtures");
export const SAMPLES: Record<string, unknown> = JSON.parse(readFileSync(join(FIXTURES, "synthetic.json"), "utf8"));
export const OPENAPI: {
  operations: Record<string, { query: string[]; required: string[]; path: string[]; body: string[] | null }>;
} = JSON.parse(readFileSync(join(FIXTURES, "openapi-operations.json"), "utf8"));

export const BASE = "https://services.strobbo.com/api";

export interface Recorded {
  method: string;
  url: string;
  path: string;
  operation: string;
  query: URLSearchParams;
  headers: Record<string, string>;
  body: any;
}

/** Match a concrete path to an operation template from the OpenAPI document. */
export function matchOperation(method: string, path: string): string | undefined {
  const candidates = Object.keys(OPENAPI.operations).filter((op) => op.startsWith(`${method} `));
  // Prefer literal templates over ones with placeholders (e.g. /planning/report over /planning/{id}).
  candidates.sort((a, b) => (a.match(/\{/g)?.length ?? 0) - (b.match(/\{/g)?.length ?? 0));
  for (const op of candidates) {
    const template = op.slice(method.length + 1);
    const re = new RegExp("^" + template.replace(/\{\w+\}/g, "[^/]+") + "$");
    if (re.test(path)) return op;
  }
  return undefined;
}

type Reply = { status: number; body?: unknown; raw?: string };

/** Fake fetch answering from synthetic.json by operation; overrides[op] can return any status/body. */
export function mockFetch(overrides: Record<string, Reply | ((r: Recorded) => Reply)> = {}) {
  const requests: Recorded[] = [];
  const impl = (async (url: string, init: RequestInit) => {
    const u = new URL(url);
    const method = String(init.method ?? "GET");
    const path = u.pathname.replace(/^\/api/, "");
    const operation = matchOperation(method, path) ?? `${method} ${path} (UNDOCUMENTED)`;
    const rec: Recorded = {
      method,
      url,
      path,
      operation,
      query: u.searchParams,
      headers: init.headers as Record<string, string>,
      body: init.body ? JSON.parse(String(init.body)) : undefined,
    };
    requests.push(rec);
    const o = overrides[operation];
    const reply: Reply = typeof o === "function" ? o(rec) : o ?? { status: 200, body: SAMPLES[operation] };
    const text = reply.raw ?? (reply.body === undefined || reply.body === null ? "" : JSON.stringify(reply.body));
    return new Response(reply.status === 204 ? null : text, { status: reply.status });
  }) as unknown as typeof fetch;
  return { impl, requests };
}

export function makeClient(fetchImpl: typeof fetch, extra: Partial<StrobboConfig> = {}) {
  return new StrobboClient({
    apiKey: "test-api-key",
    tenantPoolApiKey: "",
    companyExternalIdentifier: "",
    baseUrl: BASE,
    allowWrite: false,
    includeSensitive: false,
    cacheSeconds: 0,
    timeoutMs: 5000,
    fetchImpl,
    ...extra,
  });
}

export async function connect(strobbo: StrobboClient) {
  const server = createServer(strobbo);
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
