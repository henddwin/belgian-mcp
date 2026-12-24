import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createServer } from "../src/tools.js";
import { CompanywebClient, CompanywebConfig, DEFAULT_BASE_URL } from "../src/client.js";

export const FIXTURES = join(import.meta.dirname, "fixtures");

// Synthetic credentials. Never real values.
export const TEST_CONFIG = {
  login: "test-login",
  password: "test-password",
  serviceIntegrator: "test-integrator",
  integratorSecret: "test-secret",
};

export function fixture(name: string): string {
  return readFileSync(join(FIXTURES, `${name}.xml`), "utf8");
}

export interface Recorded {
  url: string;
  operation: string;
  soapAction: string;
  body: string;
}

/**
 * Fake fetch that answers from fixtures based on the SOAPAction header.
 * `overrides[operation]` may name another fixture, or give { name, status }.
 */
export function mockFetch(overrides: Record<string, string | { name: string; status: number }> = {}) {
  const requests: Recorded[] = [];
  const impl = (async (url: string, init: RequestInit) => {
    const soapAction = String((init.headers as Record<string, string>).SOAPAction).replace(/"/g, "");
    const operation = soapAction.split("/").pop()!;
    const body = String(init.body);
    requests.push({ url, operation, soapAction, body });
    const o = overrides[operation];
    const name = typeof o === "object" ? o.name : o ?? operation;
    const xml = fixture(name);
    const status = typeof o === "object" ? o.status : xml.includes("<soap:Fault>") ? 500 : 200;
    return new Response(xml, { status, headers: { "Content-Type": "text/xml; charset=utf-8" } });
  }) as unknown as typeof fetch;
  return { impl, requests };
}

export function makeClient(fetchImpl: typeof fetch, extra: Partial<CompanywebConfig> = {}) {
  return new CompanywebClient({
    ...TEST_CONFIG,
    language: "EN",
    baseUrl: DEFAULT_BASE_URL,
    allowWrite: false,
    cacheSeconds: 0,
    timeoutMs: 5000,
    fetchImpl,
    now: () => new Date("2026-12-24T10:00:00Z"),
    ...extra,
  });
}

export async function connect(cw: CompanywebClient) {
  const server = createServer(cw);
  const [a, b] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "test", version: "1.0.0" });
  await Promise.all([server.connect(a), client.connect(b)]);
  return client;
}

export async function callJson(client: Client, name: string, args: Record<string, unknown> = {}) {
  const res: any = await client.callTool({ name, arguments: args });
  const text = res.content?.[0]?.text ?? "{}";
  return { isError: Boolean(res.isError), text, data: JSON.parse(text) };
}

/** Child element names of <request> in the order they were sent (top level only). */
export function sentElementOrder(body: string): string[] {
  const inner = body.split("<request>")[1]?.split("</request>")[0] ?? "";
  const names: string[] = [];
  let depth = 0;
  for (const m of inner.matchAll(/<(\/?)(\w+)>/g)) {
    if (m[1] === "/") depth--;
    else {
      if (depth === 0) names.push(m[2]);
      depth++;
    }
  }
  return names;
}

export function sentValue(body: string, tag: string): string | undefined {
  return body.match(new RegExp(`<${tag}>([^<]*)</${tag}>`))?.[1];
}
