// Offline fake of the Lightspeed K-Series API. Fixtures are synthetic, shaped after the documented samples in the
// official OpenAPI reference at https://api-portal.lsk.lightspeed.app/api-reference
import { ENDPOINTS, LightspeedClient, MemoryTokenStore, type TokenSet } from "../src/client.js";

export interface Req {
  query: URLSearchParams;
  body: any;
}
export type Handler = (req: Req) => unknown;
export interface Recorded {
  url: string;
  method: string;
  path: string;
  query: URLSearchParams;
  body: any;
  auth?: string;
  contentType?: string;
}

export function reply(status: number, body?: unknown, headers: Record<string, string> = {}) {
  return { __reply: true, status, body, headers };
}

/** Routes are keyed "METHOD /path" for the API and "oauth:token" for the token endpoint. */
export function fakeApi(routes: Record<string, Handler | Handler[]>) {
  const calls: Recorded[] = [];
  const counters: Record<string, number> = {};
  const f = (async (input: string | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    const method = init?.method ?? "GET";
    const raw = init?.body === undefined ? "" : String(init.body);
    let body: any = undefined;
    if (raw) {
      try {
        body = JSON.parse(raw);
      } catch {
        body = Object.fromEntries(new URLSearchParams(raw));
      }
    }
    const headers = (init?.headers ?? {}) as Record<string, string>;
    const isAuth = url.origin + url.pathname === `${ENDPOINTS.production.auth}/token`;
    const key = isAuth ? "oauth:token" : `${method} ${url.pathname}`;
    calls.push({ url: String(input), method, path: url.pathname, query: url.searchParams, body, auth: headers.Authorization, contentType: headers["Content-Type"] });
    const route = routes[key];
    if (!route) return new Response(JSON.stringify({ error: `no fake for ${key}` }), { status: 404 });
    const n = (counters[key] = (counters[key] ?? 0) + 1);
    const h = Array.isArray(route) ? route[Math.min(n - 1, route.length - 1)] : route;
    const out: any = h({ query: url.searchParams, body });
    if (out && out.__reply) {
      return new Response(out.body === undefined ? null : typeof out.body === "string" ? out.body : JSON.stringify(out.body), {
        status: out.status,
        headers: out.headers,
      });
    }
    if (out === undefined) return new Response(null, { status: 204 });
    return new Response(JSON.stringify(out), { status: 200, headers: { "Content-Type": "application/json" } });
  }) as typeof fetch;
  return { fetch: f, calls };
}

export const NOW = Date.parse("2026-12-02T10:00:00Z");

export function validTokens(): TokenSet {
  return { access_token: "access-1", refresh_token: "refresh-1", expires_at: NOW + 1_000_000, scope: "financial-api items offline_access" };
}

export function makeClient(
  routes: Record<string, Handler | Handler[]>,
  tokens: TokenSet | null = validTokens(),
  extra: { defaultBusinessLocationId?: string } = {},
) {
  const api = fakeApi(routes);
  const store = new MemoryTokenStore(tokens);
  const sleeps: number[] = [];
  const client = new LightspeedClient({
    clientId: "client-id",
    clientSecret: "client-secret",
    redirectUri: "https://localhost",
    environment: "production",
    store,
    fetch: api.fetch,
    now: () => NOW,
    sleep: async (ms) => {
      sleeps.push(ms);
    },
    ...extra,
  });
  return { client, store, calls: api.calls, sleeps };
}

// ---------- synthetic fixtures ----------

export const LOC = "141948669132802";

export const businessesFixture = {
  _embedded: {
    businessList: [
      {
        businessName: "Brasserie Voorbeeld",
        businessId: 454335871,
        currencyCode: "EUR",
        businessLocations: [{ blName: "Brasserie Voorbeeld Gent", blID: Number(LOC), country: "BE", timezone: "Europe/Brussels" }],
      },
    ],
  },
};

export function line(o: Record<string, unknown>) {
  return {
    id: "S1.1",
    quantity: "1.000",
    currency: "EUR",
    totalDiscountAmount: "0.00",
    serviceCharge: "0.00",
    ...o,
  };
}

const food = { accountingGroupId: 11, name: "Food", code: "700" };
const drinks = { accountingGroupId: 12, name: "Drinks", code: "701" };

/** Business day 2026-12-01: two sales and one refund. The VAT codes and rates are made up for the test. */
export const daySales = [
  {
    accountFiscId: "A100.1",
    receiptId: "R100.1",
    type: "SALE",
    cancelled: false,
    timeOfOpening: "2026-12-01T18:02:11.000Z",
    timeClosed: "2026-12-01T19:40:03.000Z",
    tableName: "Zaal, Tafel 4",
    ownerName: "Ann",
    nbCovers: 2,
    dineIn: true,
    salesLines: [
      line({ id: "S100.1", sku: "10", name: "Stoofvlees", quantity: "2.000", totalNetAmountWithTax: "44.80", totalNetAmountWithoutTax: "40.00", taxAmount: "4.80", taxCode: "BE12", taxRatePercentage: "12.00", accountingGroup: food }),
      line({ id: "S100.2", sku: "20", name: "Tripel", quantity: "2.000", totalNetAmountWithTax: "12.10", totalNetAmountWithoutTax: "10.00", taxAmount: "2.10", taxCode: "BE21", taxRatePercentage: "21.00", accountingGroup: drinks }),
    ],
    payments: [{ code: "BANCONTACT", description: "Bancontact", netAmountWithTax: "56.90", tip: "3.00", currency: "EUR", fiscId: "T100.1" }],
  },
  {
    accountFiscId: "A100.2",
    receiptId: "R100.2",
    type: "SALE",
    cancelled: false,
    timeOfOpening: "2026-12-01T20:15:00.000Z",
    timeClosed: "2026-12-01T20:55:00.000Z",
    tableName: "Zaal, Tafel 7",
    ownerName: "Bram",
    nbCovers: 1,
    dineIn: true,
    salesLines: [
      line({ id: "S100.3", sku: "10", name: "Stoofvlees", totalNetAmountWithTax: "22.40", totalNetAmountWithoutTax: "20.00", taxAmount: "2.40", taxCode: "BE12", taxRatePercentage: "12.00", accountingGroup: food }),
      line({ id: "S100.4", sku: "30", name: "Spa rood", totalNetAmountWithTax: "3.18", totalNetAmountWithoutTax: "3.00", taxAmount: "0.18", taxCode: "BE6", taxRatePercentage: "6.00", accountingGroup: drinks }),
    ],
    payments: [{ code: "CASH", description: "Cash", netAmountWithTax: "25.60", tip: "0.00", roundingAmount: "0.02", currency: "EUR", fiscId: "T100.2" }],
  },
  {
    accountFiscId: "A100.3",
    receiptId: "R100.3",
    type: "REFUND",
    cancelled: false,
    timeOfOpening: "2026-12-01T21:00:00.000Z",
    timeClosed: "2026-12-01T21:01:00.000Z",
    ownerName: "Ann",
    source: { initialAccountId: "A100.1", previousAccountId: "A100.1" },
    salesLines: [
      line({ id: "S100.5", sku: "20", name: "Tripel", quantity: "-1.000", totalNetAmountWithTax: "-6.05", totalNetAmountWithoutTax: "-5.00", taxAmount: "-1.05", taxCode: "BE21", taxRatePercentage: "21.00", accountingGroup: drinks }),
    ],
    payments: [{ code: "BANCONTACT", description: "Bancontact", netAmountWithTax: "-6.05", tip: "0.00", currency: "EUR", fiscId: "T100.3" }],
  },
];
