import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createServer } from "../src/tools.js";
import { MobilityClient, MobilityConfig } from "../src/client.js";

export const FIXTURES = join(import.meta.dirname, "fixtures");

export function fixture(name: string): string {
  return readFileSync(join(FIXTURES, name), "utf8");
}

export interface Route {
  /** Matched against the full request URL (string = prefix or exact path match). */
  match: (url: URL) => boolean;
  status?: number;
  file?: string;
  body?: string;
}

/** Fake fetch that answers from fixtures by URL and records every request. */
export function mockFetch(routes: Route[]) {
  const requests: URL[] = [];
  const impl = (async (input: string | URL) => {
    const url = new URL(String(input));
    requests.push(url);
    const r = routes.find((x) => x.match(url));
    if (!r) return new Response(JSON.stringify({ title: "Not Found", status: 404 }), { status: 404 });
    const body = r.body ?? fixture(r.file!);
    return new Response(body, { status: r.status ?? 200, headers: { "Content-Type": "application/json" } });
  }) as unknown as typeof fetch;
  return { impl, requests };
}

export const path = (host: string, p: string) => (u: URL) => u.host === host && u.pathname === p;

export function makeClient(fetchImpl: typeof fetch, extra: Partial<MobilityConfig> = {}) {
  return new MobilityClient({ cacheSeconds: 0, timeoutMs: 5000, fetchImpl, ...extra });
}

export async function connect(mc: MobilityClient) {
  const server = createServer(mc);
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
