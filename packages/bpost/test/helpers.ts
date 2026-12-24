import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createServer } from "../src/tools.js";
import { BpostClient, BpostConfig, configFromEnv } from "../src/client.js";

export const FIXTURES = join(import.meta.dirname, "fixtures");
export const ACCOUNT_ID = "123456"; // synthetic

export function fixture(name: string): string {
  return readFileSync(join(FIXTURES, name), "utf8");
}

export interface Recorded {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: string | undefined;
}

export interface Route {
  /** Matched against "METHOD url". */
  match: RegExp;
  status?: number;
  fixture?: string;
  body?: string;
  headers?: Record<string, string>;
}

/** Fake fetch: the first route whose pattern matches "METHOD url" answers. No match fails the test loudly. */
export function mockFetch(routes: Route[]) {
  const requests: Recorded[] = [];
  const impl = (async (url: string, init: RequestInit = {}) => {
    const method = init.method ?? "GET";
    requests.push({ url, method, headers: (init.headers ?? {}) as Record<string, string>, body: init.body as string | undefined });
    const route = routes.find((r) => r.match.test(`${method} ${url}`));
    if (!route) throw new Error(`mockFetch: no route for ${method} ${url}`);
    const body = route.fixture ? fixture(route.fixture) : route.body ?? "";
    const status = route.status ?? 200;
    return new Response(status === 204 || (status === 201 && !body) ? null : body, { status, headers: route.headers });
  }) as unknown as typeof fetch;
  return { impl, requests };
}

export function makeBpost(fetchImpl: typeof fetch, extra: Partial<BpostConfig> = {}) {
  return new BpostClient({
    ...configFromEnv({}),
    accountId: ACCOUNT_ID,
    passphrase: "test-passphrase",
    trackingPassword: "test-tracking-password",
    geolocatorApiKey: "test-geo-key",
    addressApiKey: "test-address-key",
    cacheSeconds: 0,
    timeoutMs: 5000,
    fetchImpl,
    ...extra,
  });
}

export async function connect(bpost: BpostClient) {
  const server = createServer(bpost);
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
  return { isError: Boolean(res.isError), data, content: res.content as any[] };
}

export function basic(user: string, pass: string) {
  return `Basic ${Buffer.from(`${user}:${pass}`).toString("base64")}`;
}
