import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createServer } from "../src/tools.js";
import { BasisregistersClient, BasisregistersConfig } from "../src/client.js";

export const FIXTURES = join(import.meta.dirname, "fixtures");

export function fixture(name: string): string {
  return readFileSync(join(FIXTURES, name.includes(".") ? name : `${name}.json`), "utf8");
}

export interface Recorded {
  url: URL;
  headers: Record<string, string>;
}

export interface Reply {
  status?: number;
  fixture: string;
  contentType?: string;
  headers?: Record<string, string>;
}

/** Fake fetch: `route(url)` picks the fixture. Records every request. */
export function mockFetch(route: (url: URL, n: number) => Reply) {
  const requests: Recorded[] = [];
  const impl = (async (input: string, init: RequestInit) => {
    const url = new URL(input);
    requests.push({ url, headers: { ...(init.headers as Record<string, string>) } });
    const r = route(url, requests.length);
    const status = r.status ?? 200;
    const ct = r.contentType ?? (status >= 400 ? "application/problem+json" : "application/json");
    return new Response(fixture(r.fixture), { status, headers: { "Content-Type": ct, ...(r.headers ?? {}) } });
  }) as unknown as typeof fetch;
  return { impl, requests };
}

export function makeClient(fetchImpl: typeof fetch, extra: Partial<BasisregistersConfig> = {}) {
  return new BasisregistersClient({
    apiKey: "",
    registerBaseUrl: "https://api.basisregisters.vlaanderen.be",
    geoBaseUrl: "https://geo.api.vlaanderen.be",
    timeoutMs: 5000,
    retryDelayMs: 1,
    fetchImpl,
    ...extra,
  });
}

export async function connect(client: BasisregistersClient) {
  const server = createServer(client);
  const [a, b] = InMemoryTransport.createLinkedPair();
  const mcp = new Client({ name: "test", version: "1.0.0" });
  await Promise.all([server.connect(a), mcp.connect(b)]);
  return mcp;
}

export async function callJson(mcp: Client, name: string, args: Record<string, unknown> = {}) {
  const res: any = await mcp.callTool({ name, arguments: args });
  const text = res.content?.[0]?.text ?? "{}";
  return { isError: Boolean(res.isError), data: JSON.parse(text) };
}
