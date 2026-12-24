// Offline fake of the Ponto API. Fixtures are synthetic, shaped after the documented samples
// at https://documentation.myponto.com/api
import { PontoClient } from "../src/client.js";

export interface Req {
  query: URLSearchParams;
  body: any;
}
export type Handler = (req: Req) => unknown;
export interface Recorded {
  url: string;
  path: string;
  method: string;
  query: Record<string, string>;
  body: any;
  auth?: string;
  contentType?: string;
}

export function reply(status: number, body?: unknown, headers: Record<string, string> = {}) {
  return { __reply: true, status, body, headers };
}

export const BASE = "https://api.myponto.com";
export const NOW = Date.parse("2026-12-02T10:00:00Z");
export const TODAY = "2026-12-02";

/** routes are keyed "METHOD /path"; an array answers call 1, call 2, ... (the last one repeats) */
export function fakeApi(routes: Record<string, Handler | Handler[]>) {
  const calls: Recorded[] = [];
  const counters: Record<string, number> = {};
  let tokens = 0;
  const f = (async (input: string | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    const method = init?.method ?? "GET";
    const raw = String(init?.body ?? "");
    let body: any = raw || undefined;
    if (raw) {
      try {
        body = JSON.parse(raw);
      } catch {
        body = Object.fromEntries(new URLSearchParams(raw));
      }
    }
    const headers = (init?.headers ?? {}) as Record<string, string>;
    calls.push({
      url: String(input),
      path: url.pathname,
      method,
      query: Object.fromEntries(url.searchParams),
      body,
      auth: headers.Authorization,
      contentType: headers["Content-Type"],
    });
    const key = `${method} ${url.pathname}`;
    let route = routes[key];
    if (!route && key === "POST /oauth2/token") {
      route = () => ({ access_token: `token-${++tokens}`, expires_in: 1799, scope: "ai pi", token_type: "bearer" });
    }
    if (!route) {
      return new Response(JSON.stringify({ errors: [{ code: "resourceNotFound", detail: `no fake for ${key}` }] }), { status: 404 });
    }
    const n = (counters[key] = (counters[key] ?? 0) + 1);
    const h = Array.isArray(route) ? route[Math.min(n - 1, route.length - 1)] : route;
    const out: any = h({ query: url.searchParams, body });
    if (out && out.__reply) {
      return new Response(out.body === undefined ? null : JSON.stringify(out.body), { status: out.status, headers: out.headers });
    }
    return new Response(JSON.stringify(out), { status: 200, headers: { "Content-Type": "application/json" } });
  }) as typeof fetch;
  return { fetch: f, calls };
}

export function makeClient(routes: Record<string, Handler | Handler[]>) {
  const api = fakeApi(routes);
  const sleeps: number[] = [];
  let now = NOW;
  const client = new PontoClient({
    clientId: "client-id",
    clientSecret: "client-secret",
    fetch: api.fetch,
    now: () => now,
    sleep: async (ms) => {
      sleeps.push(ms);
    },
  });
  return { client, calls: api.calls, sleeps, advance: (ms: number) => (now += ms) };
}

/** page a fixed array the way Ponto does: page[limit], page[after]=<id of the last row>, links.next */
export function paged(path: string, rows: { id: string }[]): Handler {
  return ({ query }) => {
    const limit = Number(query.get("page[limit]") ?? 10);
    const after = query.get("page[after]");
    const start = after ? rows.findIndex((r) => r.id === after) + 1 : 0;
    const data = rows.slice(start, start + limit);
    const more = start + limit < rows.length;
    const last = data[data.length - 1]?.id;
    return {
      data,
      links: {
        first: `${BASE}${path}?page[limit]=${limit}`,
        ...(more ? { next: `${BASE}${path}?page[after]=${last}&page[limit]=${limit}` } : {}),
      },
      meta: { paging: { limit, ...(more ? { after: last } : {}) } },
    };
  };
}

// ---------- synthetic fixtures ----------

export const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
export const BANK = id(900);
export const ACC1 = id(1);
export const ACC2 = id(2);

export function account(accId: string, over: Record<string, unknown> = {}, meta: Record<string, unknown> = {}) {
  return {
    id: accId,
    type: "account",
    attributes: {
      deprecated: false,
      description: "Zichtrekening",
      reference: accId === ACC1 ? "BE68539007547034" : "BE71096123456769",
      referenceType: "IBAN",
      product: "Current account",
      currency: "EUR",
      subtype: "checking",
      holderName: "Voorbeeld BV",
      currentBalance: 1000,
      availableBalance: 900,
      currentBalanceReferenceDate: "2026-12-02T07:00:00.000Z",
      authorizedAt: "2026-10-01T09:00:00.000Z",
      authorizationExpirationExpectedAt: "2026-12-30T09:00:00.000Z",
      ...over,
    },
    meta: {
      availability: "available",
      synchronizedAt: "2026-12-02T07:00:10.000Z",
      latestSynchronization: {
        id: id(700),
        type: "synchronization",
        attributes: {
          createdAt: "2026-12-02T07:00:00.000Z",
          updatedAt: "2026-12-02T07:00:10.000Z",
          resourceId: accId,
          resourceType: "account",
          status: "success",
          subtype: "accountDetails",
          errors: [],
          customerOnline: false,
        },
      },
      ...meta,
    },
    relationships: {
      financialInstitution: { data: { id: BANK, type: "financialInstitution" }, links: { related: `${BASE}/financial-institutions/${BANK}` } },
      transactions: { links: { related: `${BASE}/accounts/${accId}/transactions`, meta: { type: "transaction" } } },
    },
  };
}

export function bank(over: Record<string, unknown> = {}) {
  return {
    id: BANK,
    type: "financialInstitution",
    attributes: {
      name: "Voorbeeldbank",
      bic: "NBBEBEBB203",
      country: "BE",
      status: "stable",
      deprecated: false,
      paymentsEnabled: true,
      bulkPaymentsEnabled: true,
      futureDatedPaymentsAllowed: true,
      bulkPaymentsProductTypes: ["sepaCreditTransfer"],
      maintenanceType: null,
      maintenanceFrom: null,
      maintenanceTo: null,
      paymentsProductTypes: ["sepaCreditTransfer"],
      timeZone: "Europe/Brussels",
      ...over,
    },
  };
}

export function tx(n: number, accId: string, day: string, amount: number, over: Record<string, unknown> = {}) {
  return {
    id: id(1000 + n),
    type: "transaction",
    attributes: {
      description: "Overschrijving",
      currency: "EUR",
      amount,
      executionDate: `${day}T00:00:00.000Z`,
      valueDate: `${day}T00:00:00.000Z`,
      counterpartName: null,
      counterpartReference: null,
      remittanceInformation: null,
      remittanceInformationType: null,
      additionalInformation: null,
      bankTransactionCode: "PMNT-RCDT-ESCT",
      endToEndId: null,
      mandateId: null,
      creditorId: null,
      fee: null,
      ...over,
    },
    relationships: { account: { data: { id: accId, type: "account" }, links: { related: `${BASE}/accounts/${accId}` } } },
  };
}
