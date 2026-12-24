import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createServer } from "../src/tools.js";
import { FluviusClient, FluviusConfig } from "../src/client.js";

export const FIXTURES = join(import.meta.dirname, "fixtures");
export const BASE = "https://opendata.fluvius.be/api/explore/v2.1";

const recorded: Record<string, { status: number; body: unknown }> = JSON.parse(
  readFileSync(join(FIXTURES, "recorded.json"), "utf8"),
).responses;

export const OPENAPI: { server: string; operations: Record<string, string[]>; examples: Record<string, unknown> } = JSON.parse(
  readFileSync(join(FIXTURES, "openapi-operations.json"), "utf8"),
);

export interface Recorded {
  url: string;
  headers: Record<string, string>;
}

/**
 * Fake fetch that answers from the recorded responses, keyed by exact URL.
 * `overrides` can map a URL substring to a status + body. An unknown URL is a test failure.
 */
export function mockFetch(overrides: { match: string; status: number; body: unknown }[] = []) {
  const requests: Recorded[] = [];
  const impl = (async (url: string, init: RequestInit) => {
    requests.push({ url, headers: { ...(init.headers as Record<string, string>) } });
    const o = overrides.find((x) => url.includes(x.match));
    const hit = o ?? recorded[url];
    if (!hit) throw new Error(`No fixture for ${url}`);
    return new Response(JSON.stringify(hit.body), { status: hit.status, headers: { "Content-Type": "application/json; charset=utf-8" } });
  }) as unknown as typeof fetch;
  return { impl, requests };
}

export function makeFluvius(fetchImpl: typeof fetch, extra: Partial<FluviusConfig> = {}) {
  return new FluviusClient({ baseUrl: BASE, cacheSeconds: 0, timeoutMs: 5000, fetchImpl, ...extra });
}

export async function connect(fluvius: FluviusClient) {
  const server = createServer(fluvius);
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

/** Every request must hit a documented GET path with documented query parameter names. */
export function assertOpenApiConform(requests: Recorded[], expect: any) {
  for (const r of requests) {
    const u = new URL(r.url);
    expect(u.origin + u.pathname.slice(0, "/api/explore/v2.1".length)).toBe(OPENAPI.server);
    const rel = u.pathname.slice("/api/explore/v2.1".length);
    const template = Object.keys(OPENAPI.operations).find((t) =>
      new RegExp("^" + t.replace(/\{[^}]+\}/g, "[^/]+") + "$").test(rel),
    );
    expect(template, `undocumented path ${rel}`).toBeDefined();
    for (const k of u.searchParams.keys()) expect(OPENAPI.operations[template!], `${template} has no parameter ${k}`).toContain(k);
  }
}
