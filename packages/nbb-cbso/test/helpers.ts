import { readFileSync } from "node:fs";
import { join } from "node:path";
import zlib from "node:zlib";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createServer } from "../src/tools.js";
import { CbsoClient, CbsoConfig } from "../src/client.js";

export const FIXTURES = join(import.meta.dirname, "fixtures");
export const TEST_KEY = "test-subscription-key-not-real";
export const TEST_EXTRACTS_KEY = "test-extracts-key-not-real";

export function fixture(name: string): string {
  return readFileSync(join(FIXTURES, name), "utf8");
}

export interface Recorded {
  url: URL;
  headers: Record<string, string>;
  method: string;
}

type Answer = { status?: number; body: string | Buffer; contentType?: string; headers?: Record<string, string> };

/** Fake fetch: `routes` maps "<pathname>" (optionally "<pathname> <accept>") to an answer. */
export function mockFetch(routes: Record<string, Answer | ((u: URL) => Answer)>) {
  const requests: Recorded[] = [];
  const impl = (async (url: string, init: RequestInit) => {
    const u = new URL(url);
    const headers = init.headers as Record<string, string>;
    requests.push({ url: u, headers, method: String(init.method ?? "GET") });
    const route = routes[`${u.pathname} ${headers.Accept}`] ?? routes[u.pathname];
    if (!route) {
      return new Response(JSON.stringify({ statusCode: 404, message: "Resource not found" }), { status: 404, headers: { "Content-Type": "application/json" } });
    }
    const a = typeof route === "function" ? route(u) : route;
    return new Response(a.body as BodyInit, {
      status: a.status ?? 200,
      headers: { "Content-Type": a.contentType ?? "application/json", ...(a.headers ?? {}) },
    });
  }) as unknown as typeof fetch;
  return { impl, requests };
}

export function makeCbso(fetchImpl: typeof fetch, extra: Partial<CbsoConfig> = {}) {
  return new CbsoClient({
    subscriptionKey: TEST_KEY,
    extractsKey: TEST_EXTRACTS_KEY,
    baseUrl: "https://ws.cbso.nbb.be",
    cacheSeconds: 0,
    timeoutMs: 5000,
    fetchImpl,
    ...extra,
  });
}

export async function connect(cbso: CbsoClient) {
  const server = createServer(cbso);
  const [a, b] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "test", version: "1.0.0" });
  await Promise.all([server.connect(a), client.connect(b)]);
  return client;
}

export async function callJson(client: Client, name: string, args: Record<string, unknown> = {}) {
  const res: any = await client.callTool({ name, arguments: args });
  const text = res.content?.[0]?.text ?? "{}";
  return { isError: Boolean(res.isError), data: JSON.parse(text), raw: res };
}

/** Minimal zip writer (deflate), to build daily-extract answers offline. */
export function makeZip(files: { name: string; data: string | Buffer }[]): Buffer {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const f of files) {
    const raw = Buffer.isBuffer(f.data) ? f.data : Buffer.from(f.data, "utf8");
    const comp = zlib.deflateRawSync(raw);
    const name = Buffer.from(f.name, "utf8");
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(8, 8);
    local.writeUInt32LE(comp.length, 18);
    local.writeUInt32LE(raw.length, 22);
    local.writeUInt16LE(name.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(8, 10);
    central.writeUInt32LE(comp.length, 20);
    central.writeUInt32LE(raw.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt32LE(offset, 42);
    locals.push(local, name, comp);
    centrals.push(central, name);
    offset += 30 + name.length + comp.length;
  }
  const cd = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(cd.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cd, end]);
}
