import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createServer } from "../src/tools.js";
import { FlexmailClient, FlexmailConfig } from "../src/client.js";

export const BASE_URL = "https://api.flexmail.eu";
export const INTEREST_ID = "e8f4143f-edd0-4f0a-8ea9-c674c049fe4f"; // sample UUID from Flexmail's documentation
export const OTHER_UUID = "0b3f7a52-1c1d-4e5f-9a6b-2d3c4e5f6a7b"; // synthetic

export function fixture(name: string): unknown {
  return JSON.parse(readFileSync(join(import.meta.dirname, "fixtures", `${name}.json`), "utf8"));
}

export interface Recorded {
  method: string;
  url: URL;
  headers: Record<string, string>;
  body: any;
}

export interface Reply {
  status: number;
  body?: unknown;
  headers?: Record<string, string>;
}
type Route = Reply | ((r: Recorded) => Reply);

/** A 200 answer with a fixture as HAL body. */
export const hal = (name: string): Reply => ({ status: 200, body: fixture(name), headers: { "Content-Type": "application/hal+json" } });
/** An RFC 7807 problem answer, the format Flexmail documents for errors. */
export const problem = (status: number, title: string, detail = "", extra: Record<string, unknown> = {}): Reply => ({
  status,
  body: { title, type: "about:blank", status, detail, ...extra },
  headers: { "Content-Type": "application/problem+json" },
});

/** Fake fetch: `routes` maps "METHOD /path" to a reply. Unknown routes answer 404 in Flexmail's problem format. */
export function mockFetch(routes: Record<string, Route> = {}) {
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
    const route = routes[`${rec.method} ${url.pathname}`];
    const reply = route === undefined ? problem(404, "Not Found") : typeof route === "function" ? route(rec) : route;
    const hasBody = reply.body !== undefined;
    return new Response(hasBody ? JSON.stringify(reply.body) : null, { status: reply.status, headers: reply.headers });
  }) as unknown as typeof fetch;
  return { impl, requests };
}

export function makeFlexmail(fetchImpl: typeof fetch, extra: Partial<FlexmailConfig> = {}) {
  return new FlexmailClient({
    accountId: "12345",
    token: "test-personal-access-token",
    baseUrl: BASE_URL,
    allowWrite: false,
    timeoutMs: 5000,
    fetchImpl,
    ...extra,
  });
}

export async function connect(flexmail: FlexmailClient) {
  const server = createServer(flexmail);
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
    data = { error: text }; // the SDK reports unknown tools and schema errors as plain text
  }
  return { isError: Boolean(res.isError), data };
}
