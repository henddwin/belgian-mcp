import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createServer } from "../src/tools.js";
import { KboData, KboConfig } from "../src/client.js";

/** Synthetic extract in the documented R018.00 format. No real enterprise numbers. */
export const DATA_DIR = join(import.meta.dirname, "fixtures", "data");

export function makeKbo(extra: Partial<KboConfig> = {}) {
  return new KboData({ dataDir: DATA_DIR, language: "nl", ...extra });
}

export async function connect(kbo: KboData) {
  const server = createServer(kbo);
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
