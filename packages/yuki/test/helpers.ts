import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createServer } from "../src/tools.js";
import { YukiClient, YukiConfig } from "../src/client.js";

export const FIXTURES = join(import.meta.dirname, "fixtures");
export const ADMIN_ID = "38a97d9b-xxxx-xxxxx-xxxx-b9d5793723ee"; // masked ID from the documented sample in Administrations.xml
export const DOMAIN_ID = "e9570a5f-9339-452b-b621-144dd8574468";

export function fixture(name: string): string {
  return readFileSync(join(FIXTURES, `${name}.xml`), "utf8");
}

export interface Recorded {
  url: string;
  method: string;
  soapAction: string;
  body: string;
}

/**
 * Fake fetch that answers from fixtures based on the SOAPAction header.
 * `overrides[method]` may return a fixture name (or a function of the body).
 */
export function mockFetch(overrides: Record<string, string | ((body: string, n: number) => string)> = {}) {
  const requests: Recorded[] = [];
  const counts: Record<string, number> = {};
  const impl = (async (url: string, init: RequestInit) => {
    const soapAction = String((init.headers as Record<string, string>).SOAPAction).replace(/"/g, "");
    const method = soapAction.split("/").pop()!;
    const body = String(init.body);
    requests.push({ url, method, soapAction, body });
    counts[method] = (counts[method] ?? 0) + 1;
    const o = overrides[method];
    const name = typeof o === "function" ? o(body, counts[method]) : o ?? method;
    const xml = fixture(name);
    const status = xml.includes("<soap:Fault>") ? 500 : 200;
    return new Response(xml, { status, headers: { "Content-Type": "text/xml; charset=utf-8" } });
  }) as unknown as typeof fetch;
  return { impl, requests };
}

export function makeYuki(fetchImpl: typeof fetch, extra: Partial<YukiConfig> = {}) {
  return new YukiClient({
    accessKey: "test-access-key",
    administrationId: ADMIN_ID,
    baseUrl: "https://api.yukiworks.be/ws/",
    cacheSeconds: 0,
    timeoutMs: 5000,
    fetchImpl,
    ...extra,
  });
}

export async function connect(yuki: YukiClient) {
  const server = createServer(yuki);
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

/** Extract <tag>value</tag> pairs from the SOAP body (method element children). */
export function sentParams(body: string, method: string): Record<string, string> {
  const inner = body.split(`<${method} `)[1]?.split(`</${method}>`)[0] ?? "";
  const out: Record<string, string> = {};
  for (const m of inner.matchAll(/<(\w+)>([^<]*)<\/\1>/g)) out[m[1]] = m[2];
  return out;
}
