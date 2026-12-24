import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, expect } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createServer } from "../src/tools.js";
import { OctopusClient, OctopusConfig } from "../src/client.js";

export const FIXTURES = join(import.meta.dirname, "fixtures");
export const BASE_URL = "https://service.inaras.be/octopus-rest-api/v1";
export const DOSSIER_ID = 101; // synthetic

export function fixture(name: string): any {
  return JSON.parse(readFileSync(join(FIXTURES, `${name}.json`), "utf8"));
}

interface SpecOperation {
  method: string;
  path: string;
  query: Record<string, boolean>;
  headers: Record<string, boolean>;
  bodyProperties: string[] | null;
  bodyRequired?: string[];
  maxCallsPerDay: number | null;
}
/** Operations as documented in the vendor's OpenAPI file (see fixtures/README.md). */
export const SPEC: Record<string, SpecOperation> & { _schemas: Record<string, { properties: string[]; required: string[] }> } =
  fixture("openapi-operations");

export interface Recorded {
  operationId: string;
  method: string;
  url: URL;
  headers: Record<string, string>;
  body: any;
}

type Answer = string | { status: number; fixture?: string };
type Override = Answer | ((req: Recorded, n: number) => Answer);

const DEFAULT_STATUS: Record<string, number> = { insertUpdateRelation: 201, insertBuySellBooking: 201 };

function matchOperation(method: string, pathname: string): string | null {
  const rel = pathname.replace(new URL(BASE_URL).pathname, "");
  let best: string | null = null;
  for (const [id, op] of Object.entries(SPEC)) {
    if (id.startsWith("_") || op.method !== method) continue;
    const re = new RegExp("^" + op.path.replace(/\{\w+\}/g, "[^/]+") + "$");
    // Prefer the template with the most literal characters (e.g. /journals over /journals/{journalKey}).
    if (re.test(rel) && (!best || op.path.replace(/\{\w+\}/g, "").length > SPEC[best].path.replace(/\{\w+\}/g, "").length)) best = id;
  }
  return best;
}

const live: { violations: string[] }[] = [];
afterEach(() => {
  for (const fx of live.splice(0)) expect(fx.violations).toEqual([]);
});

/**
 * Fake fetch that answers from fixtures by operationId and checks each request against the OpenAPI operation:
 * known path, only documented query parameters, all required query and header parameters, only documented body fields.
 */
export function mockFetch(overrides: Record<string, Override> = {}) {
  const requests: Recorded[] = [];
  const violations: string[] = [];
  const counts: Record<string, number> = {};
  const impl = (async (input: string, init: RequestInit) => {
    const url = new URL(input);
    const method = String(init.method);
    const headers = init.headers as Record<string, string>;
    const body = init.body ? JSON.parse(String(init.body)) : undefined;
    const operationId = matchOperation(method, url.pathname);
    if (!operationId) {
      violations.push(`${method} ${url.pathname} is not a documented operation`);
      return new Response("<html>404</html>", { status: 404, headers: { "content-type": "text/html" } });
    }
    const op = SPEC[operationId];
    for (const k of url.searchParams.keys()) if (!(k in op.query)) violations.push(`${operationId}: undocumented query parameter ${k}`);
    for (const [k, required] of Object.entries(op.query)) if (required && !url.searchParams.has(k)) violations.push(`${operationId}: missing query parameter ${k}`);
    for (const [k, required] of Object.entries(op.headers)) if (required && !headers[k]) violations.push(`${operationId}: missing header ${k}`);
    if (op.bodyProperties) {
      if (!body) violations.push(`${operationId}: missing request body`);
      for (const k of Object.keys(body ?? {})) if (!op.bodyProperties.includes(k)) violations.push(`${operationId}: undocumented body field ${k}`);
    } else if (body !== undefined) violations.push(`${operationId}: unexpected request body`);

    const req: Recorded = { operationId, method, url, headers, body };
    requests.push(req);
    counts[operationId] = (counts[operationId] ?? 0) + 1;
    const o = overrides[operationId];
    const answer = typeof o === "function" ? o(req, counts[operationId]) : o;
    let status = DEFAULT_STATUS[operationId] ?? 200;
    let name: string | undefined = operationId;
    if (typeof answer === "string") name = answer;
    else if (answer) {
      status = answer.status;
      name = answer.fixture;
    } else if (operationId === "getRelations" && [...url.searchParams.keys()].length > 0) name = "getRelations-search";
    else if (operationId === "insertBuySellBooking") name = undefined;
    else if (operationId === "getApiVersion") return new Response("51.10.31", { status, headers: { "content-type": "text/plain" } });
    if (!name) return new Response(null, { status });
    return new Response(JSON.stringify(fixture(name)), { status, headers: { "content-type": "application/json" } });
  }) as unknown as typeof fetch;
  const fx = { impl, requests, violations, ops: () => requests.map((r) => r.operationId) };
  live.push(fx);
  return fx;
}

export function makeOctopus(fetchImpl: typeof fetch, extra: Partial<OctopusConfig> = {}) {
  return new OctopusClient({
    softwareHouseUuid: "00000000-0000-0000-0000-000000000000",
    user: "test-user",
    password: "test-password",
    dossierId: DOSSIER_ID,
    baseUrl: BASE_URL,
    localeId: 0,
    allowWrite: false,
    cacheSeconds: 0,
    referenceCacheSeconds: 0,
    timeoutMs: 5000,
    fetchImpl,
    ...extra,
  });
}

export async function connect(octopus: OctopusClient) {
  const server = createServer(octopus);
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
    data = { error: text };
  }
  return { isError: Boolean(res.isError), data };
}
