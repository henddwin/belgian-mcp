// VANDAM clients: one private URL per client, /c/<client-key>/mcp, with that client's credentials.
// Stored in the VANDAM_CLIENTS environment variable (a Vercel "sensitive" variable), as JSON:
//   [{ "name": "greenway", "key_sha256": "<sha256 hex of the client key>", "providers": { "yuki": { "YUKI_ACCESS_KEY": "…" } } }]
// Only the hash of the client key is stored, so the variable alone does not give access to the URL.
import crypto from "node:crypto";
import type { Env } from "./contract.js";

export interface ClientConfig {
  name: string;
  key_sha256: string;
  providers: Record<string, Env>;
}

export const MIN_CLIENT_KEY_LENGTH = 32;

export function hashKey(key: string): string {
  return crypto.createHash("sha256").update(key).digest("hex");
}

export function parseClients(raw: string | undefined): ClientConfig[] {
  if (!raw) return [];
  const list = JSON.parse(raw) as ClientConfig[];
  if (!Array.isArray(list)) throw new Error("VANDAM_CLIENTS must be a JSON array");
  for (const c of list) {
    if (!/^[a-z0-9-]{2,40}$/.test(c.name ?? "") || !/^[0-9a-f]{64}$/.test(c.key_sha256) || typeof c.providers !== "object") {
      throw new Error(`VANDAM_CLIENTS entry "${c.name ?? "?"}" needs name (a-z, 0-9, dashes), key_sha256 (64 hex) and providers`);
    }
  }
  return list;
}

let cached: { raw: string | undefined; list: ClientConfig[] } | undefined;

export function findClient(key: string, raw: string | undefined = process.env.VANDAM_CLIENTS): ClientConfig | undefined {
  if (!key || key.length < MIN_CLIENT_KEY_LENGTH) return undefined;
  if (!cached || cached.raw !== raw) cached = { raw, list: parseClients(raw) };
  const h = Buffer.from(hashKey(key), "hex");
  return cached.list.find((c) => crypto.timingSafeEqual(h, Buffer.from(c.key_sha256, "hex")));
}

export function findClientByName(name: string, raw: string | undefined = process.env.VANDAM_CLIENTS): ClientConfig | undefined {
  if (!cached || cached.raw !== raw) cached = { raw, list: parseClients(raw) };
  return cached.list.find((c) => c.name === name);
}
