import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createServer } from "../src/tools.js";
import { BolClient, BolConfig } from "../src/client.js";

export const FIXTURES = join(import.meta.dirname, "fixtures");
export const OFFER_ID = "6ff736b5-cdd0-4150-8c67-78269ee986f5"; // example id from bol's Offers API v11 definition
export const CLIENT_ID = "synthetic-client-id";
export const CLIENT_SECRET = "synthetic-client-secret-never-real";

export function fixture(name: string): any {
  return JSON.parse(readFileSync(join(FIXTURES, `${name}.json`), "utf8"));
}

export interface Recorded {
  method: string;
  url: URL;
  path: string;
  headers: Record<string, string>;
  body: string | undefined;
}

export interface Reply {
  status?: number;
  body?: unknown;
  headers?: Record<string, string>;
}

/** Which fixture answers which API path (after the host). First match wins. */
const ROUTES: Array<[RegExp, string]> = [
  [/^\/retailer\/retailers\/[^/]+$/, "retailer"],
  [/^\/retailer\/orders$/, "orders"],
  [/^\/retailer\/orders\/cancellation$/, "process-status"],
  [/^\/retailer\/orders\/[^/]+$/, "order"],
  [/^\/retailer\/shipments$/, "shipments"],
  [/^\/retailer\/shipments\/[^/]+$/, "shipment"],
  [/^\/retailer\/returns$/, "returns"],
  [/^\/retailer\/returns\/[^/]+$/, "return"],
  [/^\/retailer\/offers$/, "offers"],
  [/^\/retailer\/offers\/[^/]+\/not-for-sale-reasons$/, "not-for-sale-reasons"],
  [/^\/retailer\/offers\/[^/]+$/, "offer"],
  [/^\/retailer\/inventory$/, "inventory"],
  [/^\/retailer\/replenishments$/, "replenishments"],
  [/^\/retailer\/invoices$/, "synthetic-invoices"],
  [/^\/retailer\/invoices\/[^/]+$/, "synthetic-invoices"],
  [/^\/retailer\/invoices\/[^/]+\/specification$/, "synthetic-invoices"],
  [/^\/retailer\/insights\/performance\/indicator$/, "performance-indicator"],
  [/^\/retailer\/insights\/offer$/, "offer-insights"],
  [/^\/retailer\/insights\/sales-forecast$/, "sales-forecast"],
  [/^\/retailer\/insights\/search-terms$/, "search-terms"],
  [/^\/retailer\/commission\/[^/]+$/, "commission"],
  [/^\/retailer\/products\/[^/]+\/offers$/, "competing-offers"],
  [/^\/retailer\/products\/[^/]+\/ratings$/, "product-ratings"],
  [/^\/shared\/process-status\/[^/]+$/, "process-status"],
];

/**
 * Fake fetch: answers the token endpoint and the API from fixtures and records every request.
 * `override(req, n)` may return a Reply for a request (n = how many API requests came before it).
 */
export function mockFetch(override?: (req: Recorded, n: number) => Reply | undefined) {
  const requests: Recorded[] = [];
  const tokenRequests: Recorded[] = [];
  const impl = (async (input: string, init: RequestInit = {}) => {
    const url = new URL(input);
    const rec: Recorded = {
      method: init.method ?? "GET",
      url,
      path: url.pathname,
      headers: (init.headers ?? {}) as Record<string, string>,
      body: init.body === undefined || init.body === null ? undefined : String(init.body),
    };
    const json = (r: Reply) =>
      new Response(r.body === undefined ? null : JSON.stringify(r.body), {
        status: r.status ?? 200,
        headers: { "Content-Type": "application/json", ...(r.headers ?? {}) },
      });
    if (url.host === "login.bol.com") {
      tokenRequests.push(rec);
      const token = fixture("token");
      return json({ body: { ...token, access_token: `synthetic-access-token-${tokenRequests.length}` } });
    }
    const n = requests.length;
    requests.push(rec);
    const o = override?.(rec, n);
    if (o) return json(o);
    if (rec.method === "PATCH") return new Response(null, { status: 204 });
    const route = ROUTES.find(([re]) => re.test(url.pathname));
    if (!route) return json({ status: 404, body: { title: "Not Found", status: 404, detail: `No fixture for ${url.pathname}` } });
    // POST and PUT on the v10 API answer 202 with a process status.
    return json({
      status: rec.method === "GET" ? 200 : 202,
      body: fixture(rec.method === "GET" ? route[1] : "process-status"),
      headers: { "x-ratelimit-limit": "25", "X-RateLimit-Remaining": "24", "X-RateLimit-Reset": "38" },
    });
  }) as unknown as typeof fetch;
  return { impl, requests, tokenRequests };
}

export function makeBol(fetchImpl: typeof fetch, extra: Partial<BolConfig> = {}) {
  return new BolClient({
    clientId: CLIENT_ID,
    clientSecret: CLIENT_SECRET,
    apiBase: "https://api.bol.com",
    tokenUrl: "https://login.bol.com/token",
    demo: false,
    allowWrite: false,
    timeoutMs: 5000,
    fetchImpl,
    ...extra,
  });
}

export async function connect(bol: BolClient) {
  const server = createServer(bol);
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
