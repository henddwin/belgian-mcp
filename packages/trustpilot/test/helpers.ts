// Offline test helpers. No test may reach the network: every request goes through mockFetch.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createServer } from "../src/tools.js";
import { TrustpilotClient, type TrustpilotConfig } from "../src/client.js";

export const FIXTURES = join(import.meta.dirname, "fixtures");
// Obviously fake credentials.
export const API_KEY = "test-api-key-not-real";
export const API_SECRET = "test-api-secret-not-real";
export const BU = "507f191e810c19729de860ea";

export function fixture(name: string): string {
  return readFileSync(join(FIXTURES, `${name}.json`), "utf8");
}

export interface Recorded {
  method: string;
  url: string;
  path: string;
  query: URLSearchParams;
  headers: Record<string, string>;
  body: string;
}

export interface Reply {
  status?: number;
  fixture?: string;
  body?: string;
  headers?: Record<string, string>;
}

/** "METHOD /path" -> fixture name, or a function returning a Reply (n = how often this route was hit). */
export type Routes = Record<string, string | ((req: Recorded, n: number) => Reply)>;

/** Fake fetch that answers from fixtures and records every request. An unknown route answers 404. */
export function mockFetch(routes: Routes = {}) {
  const requests: Recorded[] = [];
  const counts: Record<string, number> = {};
  const impl = (async (input: string, init: RequestInit = {}) => {
    const u = new URL(input);
    const method = String(init.method ?? "GET");
    const rec: Recorded = {
      method,
      url: input,
      path: u.pathname,
      query: u.searchParams,
      headers: (init.headers ?? {}) as Record<string, string>,
      body: init.body ? String(init.body) : "",
    };
    requests.push(rec);
    const key = `${method} ${u.pathname}`;
    counts[key] = (counts[key] ?? 0) + 1;
    const route = routes[key];
    const reply: Reply =
      route === undefined
        ? { status: 404, body: JSON.stringify({ error: { code: "test_no_route", message: `no fixture for ${key}` } }) }
        : typeof route === "function"
          ? route(rec, counts[key])
          : { fixture: route };
    const body = reply.fixture ? fixture(reply.fixture) : (reply.body ?? "");
    const status = reply.status ?? 200;
    return new Response(status === 204 ? null : body, { status, headers: { "Content-Type": "application/json", ...(reply.headers ?? {}) } });
  }) as unknown as typeof fetch;
  return { impl, requests, calls: () => requests.map((r) => `${r.method} ${r.path}`) };
}

export function makeClient(fetchImpl: typeof fetch, extra: Partial<TrustpilotConfig> = {}) {
  return new TrustpilotClient({
    apiKey: API_KEY,
    apiSecret: API_SECRET,
    businessUnitId: BU,
    businessUserId: "",
    allowWrite: false,
    timeoutMs: 5000,
    fetchImpl,
    ...extra,
  });
}

export async function connect(client: TrustpilotClient) {
  const server = createServer(client);
  const [a, b] = InMemoryTransport.createLinkedPair();
  const mcp = new Client({ name: "test", version: "1.0.0" });
  await Promise.all([server.connect(a), mcp.connect(b)]);
  return mcp;
}

export async function callJson(mcp: Client, name: string, args: Record<string, unknown> = {}) {
  const res: any = await mcp.callTool({ name, arguments: args });
  const text = res.content?.[0]?.text ?? "{}";
  let data: any;
  try {
    data = JSON.parse(text);
  } catch {
    data = { raw: text };
  }
  return { isError: Boolean(res.isError), data, text };
}
