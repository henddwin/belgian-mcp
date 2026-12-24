import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createServer } from "../src/tools.js";
import { TwikeyClient, TwikeyConfig } from "../src/client.js";

export const FIXTURES = join(import.meta.dirname, "fixtures");
export const API_URL = "https://api.beta.twikey.com";
export const API_KEY = "test-api-key-not-real";
export const SESSION = "11111111-2222-3333-4444-555555555555";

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

/** "METHOD /creditor/path" -> fixture name, or a function returning a Reply (n = how often this route was hit). */
export type Routes = Record<string, string | ((req: Recorded, n: number) => Reply)>;

/**
 * Fake fetch. POST /creditor is the login and answers with the session token in the Authorization header,
 * as the Twikey reference describes. Every other route answers from a fixture.
 */
export function mockFetch(routes: Routes = {}, opts: { login?: (n: number) => Reply } = {}) {
  const requests: Recorded[] = [];
  const counts: Record<string, number> = {};
  const impl = (async (input: string, init: RequestInit = {}) => {
    const u = new URL(input);
    const path = u.pathname.replace(/^\/api(?=\/creditor)/, "");
    const method = String(init.method ?? "GET");
    const rec: Recorded = {
      method,
      url: input,
      path,
      query: u.searchParams,
      headers: (init.headers ?? {}) as Record<string, string>,
      body: init.body ? String(init.body) : "",
    };
    requests.push(rec);
    const key = `${method} ${path}`;
    counts[key] = (counts[key] ?? 0) + 1;
    let reply: Reply;
    if (key === "POST /creditor") {
      reply = opts.login?.(counts[key]) ?? { headers: { Authorization: SESSION, "X-MERCHANT-ID": "1234" }, body: "{}" };
    } else {
      const route = routes[key];
      if (route === undefined) reply = { status: 404, body: JSON.stringify({ code: "err_test_no_route", message: `no fixture for ${key}` }) };
      else reply = typeof route === "function" ? route(rec, counts[key]) : { fixture: route };
    }
    const body = reply.fixture ? fixture(reply.fixture) : (reply.body ?? "");
    const status = reply.status ?? 200;
    return new Response(status === 204 ? null : body, { status, headers: { "Content-Type": "application/json", ...(reply.headers ?? {}) } });
  }) as unknown as typeof fetch;
  return { impl, requests, calls: () => requests.map((r) => `${r.method} ${r.path}`) };
}

export function makeTwikey(fetchImpl: typeof fetch, extra: Partial<TwikeyConfig> = {}) {
  return new TwikeyClient({ apiKey: API_KEY, apiUrl: API_URL, allowWrite: false, enableFeeds: false, timeoutMs: 5000, fetchImpl, ...extra });
}

export async function connect(twikey: TwikeyClient) {
  const server = createServer(twikey);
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
  return { isError: Boolean(res.isError), data, text };
}

export function form(body: string): Record<string, string> {
  return Object.fromEntries(new URLSearchParams(body));
}
