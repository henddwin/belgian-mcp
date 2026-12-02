import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { DouanoClient, DouanoConfig, FileTokenStore, Tokens } from "../src/client.js";
import { registerTools } from "../src/tools.js";

export const BASE_URL = "https://example.douano.com";

export function fixture(name: string): unknown {
  return JSON.parse(readFileSync(join(import.meta.dirname, "fixtures", `${name}.json`), "utf8"));
}

export interface Recorded {
  method: string;
  url: URL;
  headers: Record<string, string>;
  body: any;
}

/** Fake fetch: `routes` maps "METHOD /path" to a JSON body (or a function returning one). */
export function mockFetch(routes: Record<string, unknown | ((r: Recorded) => unknown)>) {
  const requests: Recorded[] = [];
  const impl = (async (input: string | URL, init: RequestInit = {}) => {
    const url = new URL(String(input));
    const rec: Recorded = {
      method: init.method ?? "GET",
      url,
      headers: (init.headers ?? {}) as Record<string, string>,
      body: init.body ? JSON.parse(String(init.body)) : undefined,
    };
    requests.push(rec);
    const key = `${rec.method} ${url.pathname}`;
    if (!(key in routes)) return new Response(JSON.stringify({ message: "not found" }), { status: 404 });
    const r = routes[key];
    const body = typeof r === "function" ? (r as (x: Recorded) => unknown)(rec) : r;
    return new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });
  }) as unknown as typeof fetch;
  return { impl, requests };
}

export function makeClient(fetchImpl: typeof fetch, extra: Partial<DouanoConfig> = {}, tokens?: Tokens | null) {
  const config: DouanoConfig = {
    baseUrl: BASE_URL,
    clientId: "test-client",
    clientSecret: "test-secret",
    tokenDir: mkdtempSync(join(tmpdir(), "douano-test-")),
    scope: "read write",
    allowWrite: false,
    ...extra,
  };
  if (tokens !== null) {
    new FileTokenStore(config.tokenDir).save(
      tokens ?? { access_token: "access-1", refresh_token: "refresh-1", expires_at: Date.now() + 3_600_000 }
    );
  }
  return new DouanoClient(config, fetchImpl);
}

export async function connect(douano: DouanoClient) {
  const server = new McpServer({ name: "douano", version: "test" });
  registerTools(server, douano);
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
    data = text;
  }
  return { isError: Boolean(res.isError), data };
}
