import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createServer } from "../src/tools.js";
import { CombellClient, CombellConfig } from "../src/client.js";

export const FIXTURES = join(import.meta.dirname, "fixtures");
export const RESPONSES = JSON.parse(readFileSync(join(FIXTURES, "responses.json"), "utf8"));
export const OPENAPI: {
  operations: Record<string, { query: string[]; body: string | null; responses: number[] }>;
  schemas: Record<string, string[]>;
} = JSON.parse(readFileSync(join(FIXTURES, "openapi-operations.json"), "utf8"));

/** Sample key from the illustration in Combell's authentication chapter; the secret is made up. */
export const API_KEY = "a91e15436258495781e247f73172a388";
export const API_SECRET = "synthetic-secret-not-a-real-one";

export interface Recorded {
  method: string;
  url: string;
  path: string;
  query: Record<string, string>;
  headers: Record<string, string>;
  body: any;
  rawBody: string | undefined;
  operation: string;
}

export interface Reply {
  status?: number;
  body?: unknown;
  headers?: Record<string, string>;
}
type Route = Reply | ((req: Recorded, n: number) => Reply);

/** Find the documented operation ("GET /v2/dns/{domainName}/records") a request belongs to. */
export function matchOperation(method: string, path: string): string | null {
  const segs = path.split("/");
  for (const key of Object.keys(OPENAPI.operations)) {
    const [m, template] = key.split(" ");
    if (m !== method) continue;
    const t = template.split("/");
    if (t.length !== segs.length) continue;
    if (t.every((part, i) => (part.startsWith("{") ? segs[i].length > 0 : part === segs[i]))) {
      // Prefer literal matches (e.g. /domains/registrations) over parameter matches.
      const literal = Object.keys(OPENAPI.operations).find((k) => k === `${method} ${path}`);
      return literal ?? key;
    }
  }
  return null;
}

/**
 * Fake fetch. Routes are keyed by "METHOD /v2/path" (decoded path, no query).
 * Every request must match an operation in Combell's OpenAPI file, use only its
 * documented query parameters and, for bodies, only fields of the documented schema.
 */
export function mockFetch(routes: Record<string, Route> = {}) {
  const requests: Recorded[] = [];
  const counts: Record<string, number> = {};
  const impl = (async (input: string, init: RequestInit) => {
    const url = new URL(input);
    const method = String(init.method);
    const path = decodeURIComponent(url.pathname);
    const operation = matchOperation(method, path);
    if (!operation) throw new Error(`Test: ${method} ${path} is not an operation in Combell's OpenAPI file`);
    const op = OPENAPI.operations[operation];
    const query = Object.fromEntries(url.searchParams.entries());
    for (const q of Object.keys(query)) {
      if (!op.query.includes(q)) throw new Error(`Test: query parameter "${q}" is not documented for ${operation}`);
    }
    const rawBody = init.body === undefined || init.body === null ? undefined : String(init.body);
    const body = rawBody ? JSON.parse(rawBody) : undefined;
    if (body !== undefined) {
      if (!op.body) throw new Error(`Test: ${operation} takes no request body`);
      for (const k of Object.keys(body)) {
        if (!OPENAPI.schemas[op.body].includes(k)) throw new Error(`Test: body field "${k}" is not in schema ${op.body}`);
      }
    }
    const rec: Recorded = { method, url: input, path, query, headers: init.headers as Record<string, string>, body, rawBody, operation };
    requests.push(rec);
    const key = `${method} ${path}`;
    counts[key] = (counts[key] ?? 0) + 1;
    const route = routes[key];
    if (!route) throw new Error(`Test: no route for ${key}`);
    const reply = typeof route === "function" ? route(rec, counts[key]) : route;
    const status = reply.status ?? 200;
    if (status < 400 && !op.responses.includes(status)) throw new Error(`Test: status ${status} is not documented for ${operation}`);
    const hasBody = reply.body !== undefined && status !== 204;
    return new Response(hasBody ? JSON.stringify(reply.body) : null, {
      status,
      headers: { ...(hasBody ? { "Content-Type": "application/json" } : {}), ...(reply.headers ?? {}) },
    });
  }) as unknown as typeof fetch;
  return { impl, requests };
}

/** A paged collection answer that honours skip and take and sets the documented X-Paging headers. */
export function pagedRoute(all: unknown[], maxPage = 100): Route {
  return (req) => {
    const skip = Number(req.query.skip ?? 0);
    const take = Math.min(Number(req.query.take ?? 25), maxPage);
    const page = all.slice(skip, skip + take);
    return {
      body: page,
      headers: { "X-Paging-Skipped": String(skip), "X-Paging-Take": String(page.length), "X-Paging-TotalResults": String(all.length) },
    };
  };
}

export function makeCombell(fetchImpl: typeof fetch, extra: Partial<CombellConfig> = {}) {
  return new CombellClient({
    apiKey: API_KEY,
    apiSecret: API_SECRET,
    baseUrl: "https://api.combell.com",
    allowWrite: false,
    cacheSeconds: 0,
    timeoutMs: 5000,
    fetchImpl,
    ...extra,
  });
}

export async function connect(combell: CombellClient) {
  const server = createServer(combell);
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
