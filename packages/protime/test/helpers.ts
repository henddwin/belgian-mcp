// Offline test helpers. No test may reach the network: every request goes through mockFetch.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createServer } from "../src/tools.js";
import { ProtimeClient, type ProtimeConfig } from "../src/client.js";

export const FIXTURES = join(import.meta.dirname, "fixtures");
export const TENANT = "acme";
export const API_ORIGIN = "https://acme.myprotime.eu";
export const TOKEN_URL = "https://authentication.myprotime.eu/tenants/acme/connect/token";
export const CLIENT_ID = "test-client-id";
export const CLIENT_SECRET = "test-client-secret-not-real";
export const ACCESS_TOKEN = "eyJ...Uc";
export const P = "/connector/protimeapi/api/v1";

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
        ? { status: 404, body: JSON.stringify({ error: { code: "NotFound", message: `no fixture for ${key}` } }) }
        : typeof route === "function"
          ? route(rec, counts[key])
          : { fixture: route };
    const body = reply.fixture ? fixture(reply.fixture) : (reply.body ?? "");
    const status = reply.status ?? 200;
    return new Response(status === 204 ? null : body, { status, headers: { "Content-Type": "application/json", ...(reply.headers ?? {}) } });
  }) as unknown as typeof fetch;
  return { impl, requests, calls: () => requests.map((r) => `${r.method} ${r.path}`) };
}

export function makeClient(fetchImpl: typeof fetch, extra: Partial<ProtimeConfig> = {}) {
  return new ProtimeClient({
    tenant: TENANT,
    clientId: CLIENT_ID,
    clientSecret: CLIENT_SECRET,
    scope: "connector-protimeapi-all.read",
    environment: "production",
    allowWrite: false,
    timeoutMs: 5000,
    fetchImpl,
    ...extra,
  });
}

/** Routes plus the token endpoint, which every API call needs first. */
export function withToken(routes: Routes): Routes {
  return { "POST /tenants/acme/connect/token": "token", ...routes };
}

export async function connect(client: ProtimeClient) {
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
