import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createServer } from "../src/tools.js";
import { TedClient, TedConfig } from "../src/client.js";

export const FIXTURES = join(import.meta.dirname, "fixtures");

export function fixture(name: string): string {
  return readFileSync(join(FIXTURES, `${name}.json`), "utf8");
}

export interface Recorded {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: any;
}

/** Fake fetch: answers each request with `respond(body, n)` -> [status, fixture name]. */
export function mockFetch(respond: (body: any, n: number) => [number, string] = () => [200, "search-competition"]) {
  const requests: Recorded[] = [];
  const impl = (async (url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body));
    requests.push({ url, method: String(init.method), headers: init.headers as Record<string, string>, body });
    const [status, name] = respond(body, requests.length);
    return new Response(fixture(name), { status, headers: { "Content-Type": "application/json" } });
  }) as unknown as typeof fetch;
  return { impl, requests };
}

export function makeTed(fetchImpl: typeof fetch, extra: Partial<TedConfig> = {}) {
  return new TedClient({ baseUrl: "https://api.ted.europa.eu", cacheSeconds: 0, timeoutMs: 5000, fetchImpl, ...extra });
}

export async function connect(ted: TedClient) {
  const server = createServer(ted);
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
