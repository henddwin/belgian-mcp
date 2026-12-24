import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createServer } from "../src/tools.js";
import { BancontactClient, BancontactConfig } from "../src/client.js";

export const FIXTURES = join(import.meta.dirname, "fixtures");
export const API_KEY = "test-api-key-not-real";
export const PAYMENT_ID = "5f91483d78a74914bc6f0001"; // synthetic, 24 characters
export const REFUND_ID = "61f1204b4d07487d6ac57842"; // sample from the vendor's remittance guide
export const PAYOUT_ID = "683241784f1c9078aa33d499"; // sample from the vendor's remittance guide
export const PROFILE_ID = "5c18cbd1296e9a26d3278518"; // sample from the vendor's QR guides
export const MERCHANT_ID = "62da9e5e8f5e0426fa2cf1b7"; // sample from the vendor's remittance guide

export function fixture(name: string): any {
  return JSON.parse(readFileSync(join(FIXTURES, `${name}.json`), "utf8"));
}

export interface Recorded {
  method: string;
  url: URL;
  path: string;
  headers: Record<string, string>;
  bodyText: string | undefined;
  body: any;
}

export interface Reply {
  status?: number;
  json?: unknown;
  headers?: Record<string, string>;
}
export type Route = [method: string, path: RegExp, reply: Reply | ((req: Recorded, n: number) => Reply)];

/** A page of the search response built from payments, in the AbstractListResponse shape. */
export function searchPage(details: any[], page = 0, totalPages = 1, totalElements = details.length) {
  return { size: details.length, totalPages, totalElements, number: page, details };
}

export function payment(overrides: Record<string, unknown> = {}) {
  return { ...fixture("payment-succeeded"), ...overrides };
}

const DEFAULT_ROUTES: Route[] = [
  ["POST", /^\/v3\/payments\/search$/, { json: searchPage([fixture("payment-succeeded")]) }],
  ["POST", /^\/v3\/payments\/pos$/, { status: 201, json: fixture("payment-created") }],
  ["POST", /^\/v3\/payments$/, { status: 201, json: fixture("payment-created") }],
  ["GET", /^\/v3\/payments\/[^/]+\/debtor\/refundIban$/, { json: { iban: "BE12 3456 7890 1234" } }],
  ["POST", /^\/v3\/payments\/[^/]+\/acknowledge$/, { status: 202 }],
  ["POST", /^\/v3\/payments\/[^/]+\/refunds$/, { status: 201, json: fixture("refund") }],
  ["GET", /^\/v3\/payments\/[^/]+\/refunds\/[^/]+$/, { json: { ...fixture("refund"), status: "REFUNDED" } }],
  ["GET", /^\/v3\/payments\/[^/]+$/, { json: fixture("payment-succeeded") }],
  ["DELETE", /^\/v3\/payments\/[^/]+$/, { status: 204 }],
  ["GET", /^\/v3\/reconciliation\/payouts$/, { json: fixture("payouts") }],
  ["GET", /^\/v3\/reconciliation\/payments$/, { json: fixture("payout-payments") }],
  ["GET", /^\/v3\/reconciliation\/refunds$/, { json: fixture("payout-refunds") }],
];

/** Fake fetch. `routes` are tried before the defaults; an unmatched request fails the test loudly. */
export function mockFetch(routes: Route[] = []) {
  const requests: Recorded[] = [];
  const counts = new Map<Route, number>();
  const impl = (async (input: string, init: RequestInit = {}) => {
    const url = new URL(input);
    const method = String(init.method ?? "GET");
    const bodyText = typeof init.body === "string" ? init.body : undefined;
    const req: Recorded = {
      method,
      url,
      path: url.pathname,
      headers: (init.headers ?? {}) as Record<string, string>,
      bodyText,
      body: bodyText ? JSON.parse(bodyText) : undefined,
    };
    requests.push(req);
    const route = [...routes, ...DEFAULT_ROUTES].find(([m, re]) => m === method && re.test(url.pathname));
    if (!route) throw new Error(`mockFetch: no route for ${method} ${url.pathname}`);
    const n = (counts.get(route) ?? 0) + 1;
    counts.set(route, n);
    const reply = typeof route[2] === "function" ? route[2](req, n) : route[2];
    const status = reply.status ?? 200;
    const body = reply.json === undefined ? null : JSON.stringify(reply.json);
    return new Response(body, { status, headers: { "Content-Type": "application/json", ...(reply.headers ?? {}) } });
  }) as unknown as typeof fetch;
  return { impl, requests };
}

export function makeClient(fetchImpl: typeof fetch, extra: Partial<BancontactConfig> = {}) {
  return new BancontactClient({
    apiKey: API_KEY,
    environment: "prod",
    baseUrl: "https://merchant.api.bancontact.net",
    allowWrite: false,
    timeoutMs: 5000,
    fetchImpl,
    ...extra,
  });
}

export async function connect(bancontact: BancontactClient) {
  const server = createServer(bancontact);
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
