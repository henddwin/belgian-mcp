import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { FileTokenStore, NotAuthenticatedError, fromODataDate, normalise, odata } from "../src/client.js";
import { checkRedirectUri, codeFrom } from "../src/auth.js";
import { BASE, DIVISION, ME, NOW, makeClient, paged, reply } from "./fake.js";

const tokenAnswer = (n: number) => ({ access_token: `access-${n}`, refresh_token: `refresh-${n}`, expires_in: "600", token_type: "bearer" });

describe("ExactOnlineClient", () => {
  it("sends GET with the bearer token to /api/v1/{division}/<resource> and keeps $ in OData keys", async () => {
    const { client, calls } = makeClient({ [`${DIVISION}/crm/Accounts`]: paged([{ ID: "a", Name: "Bakkerij Janssens" }]) });
    const { items, truncated } = await client.list("crm/Accounts", { $select: "ID,Name", $filter: "Name eq 'O''Neil & Co'" });
    expect(items).toEqual([{ ID: "a", Name: "Bakkerij Janssens" }]);
    expect(truncated).toBe(false);
    expect(calls[0].method).toBe("GET");
    expect(calls[0].auth).toBe("Bearer access-1");
    expect(calls[0].url).toBe(`${BASE}/api/v1/${DIVISION}/crm/Accounts?$select=ID%2CName&$filter=Name%20eq%20'O''Neil%20%26%20Co'`);
    expect(calls[0].query.$filter).toBe("Name eq 'O''Neil & Co'");
  });

  it("takes the division from /current/Me when none is configured, and asks only once", async () => {
    const { client, calls } = makeClient({ "current/Me": () => ME, [`${DIVISION}/vat/VATCodes`]: paged([]) }, undefined, null);
    await client.list("vat/VATCodes");
    await client.list("vat/VATCodes");
    expect(calls.map((c) => c.path)).toEqual(["current/Me", `${DIVISION}/vat/VATCodes`, `${DIVISION}/vat/VATCodes`]);
    await client.list("vat/VATCodes", {}, 60, 777).catch(() => undefined);
    expect(calls.at(-1)?.path).toBe("777/vat/VATCodes");
  });

  it("follows __next until max and reports truncation", async () => {
    const rows = Array.from({ length: 150 }, (_, i) => ({ Code: String(i) }));
    const a = makeClient({ [`${DIVISION}/financial/GLAccounts`]: paged(rows) });
    const all = await a.client.list("financial/GLAccounts", {}, 1000);
    expect(all.items).toHaveLength(150);
    expect(all.truncated).toBe(false);
    expect(a.calls).toHaveLength(3);

    const b = makeClient({ [`${DIVISION}/financial/GLAccounts`]: paged(rows) });
    const some = await b.client.list("financial/GLAccounts", {}, 100);
    expect(some.items).toHaveLength(100);
    expect(some.truncated).toBe(true);
    expect(b.calls).toHaveLength(2);
  });

  it("refuses a __next link that points to another host", async () => {
    const { client } = makeClient({
      [`${DIVISION}/crm/Accounts`]: () => ({ d: { results: [{ ID: "a" }], __next: "https://evil.example/api/v1/1/crm/Accounts" } }),
    });
    await expect(client.list("crm/Accounts", {}, 500)).rejects.toThrow(/Refusing to call a URL outside/);
  });

  it("refreshes an expired token at /api/oauth2/token and stores the rotated refresh token", async () => {
    const { client, store, calls } = makeClient(
      { "oauth:token": () => tokenAnswer(2), "current/Me": () => ME },
      { access_token: "old", refresh_token: "refresh-1", expires_at: NOW - 1 },
    );
    await client.me();
    expect(calls[0].url).toBe(`${BASE}/api/oauth2/token`);
    expect(calls[0].method).toBe("POST");
    expect(calls[0].body).toMatchObject({ grant_type: "refresh_token", refresh_token: "refresh-1", client_id: "client-id", client_secret: "client-secret" });
    expect(calls[1].auth).toBe("Bearer access-2");
    expect(store.tokens?.refresh_token).toBe("refresh-2");
    // 600 s lifetime, refreshed 30 s before the end (Exact refuses a new token within 570 s)
    expect(store.tokens?.expires_at).toBe(NOW + 570 * 1000);
    expect(store.tokens?.obtained_at).toBe(NOW);
  });

  it("does not ask for a new token after a 401 when the current one is younger than 570 s", async () => {
    const { client, calls } = makeClient(
      { "current/Me": () => reply(401, { error: { code: "", message: { lang: "", value: "Unauthorized" } } }) },
      { access_token: "access-1", refresh_token: "refresh-1", expires_at: NOW + 500_000, obtained_at: NOW - 70_000 },
    );
    const err = await client.me().catch((e) => e);
    expect(err.status).toBe(401);
    expect(err.message).toMatch(/570 seconds/);
    expect(calls.map((c) => c.path)).toEqual(["current/Me"]);
  });

  it("explains Exact's 'access_token not expired' answer instead of asking to log in again", async () => {
    const { client } = makeClient(
      { "oauth:token": () => reply(401, { error: "invalid_request", error_description: "Rate limit exceeded: access_token not expired" }) },
      { access_token: "old", refresh_token: "refresh-1", expires_at: NOW - 1 },
    );
    const err = await client.me().catch((e) => e);
    expect(err).not.toBeInstanceOf(NotAuthenticatedError);
    expect(err.message).toMatch(/refused a new access token \(401\).*570 seconds/);
  });

  it("follows a __next link written relative to the server URL ('../api/v1/...')", async () => {
    const { client, calls } = makeClient({
      [`${DIVISION}/crm/Accounts`]: [
        () => ({ d: { results: [{ ID: "a" }], __next: `../api/v1/${DIVISION}/crm/Accounts?$skiptoken=guid'00000000-0000-0000-0000-000000000001'` } }),
        () => ({ d: { results: [{ ID: "b" }] } }),
      ],
    });
    const { items } = await client.list("crm/Accounts", {}, 500);
    expect(items.map((r) => r.ID)).toEqual(["a", "b"]);
    expect(calls[1].url.startsWith(`${BASE}/api/v1/${DIVISION}/crm/Accounts?`)).toBe(true);
  });

  it("refreshes only once when several calls race on an expired token", async () => {
    let n = 0;
    const { client } = makeClient(
      { "oauth:token": () => tokenAnswer(++n + 1), "current/Me": () => ME },
      { access_token: "old", refresh_token: "refresh-1", expires_at: NOW - 1 },
    );
    await Promise.all([client.me(), client.me(), client.me()]);
    expect(n).toBe(1);
  });

  it("refreshes once on a 401 and retries", async () => {
    const { client, calls } = makeClient({
      "oauth:token": () => tokenAnswer(2),
      "current/Me": [() => reply(401, { error: { code: "", message: { lang: "", value: "Unauthorized - Authentication required" } } }), () => ME],
    });
    const me = await client.me();
    expect(me.FullName).toBe("Ann Peeters");
    expect(calls.map((c) => c.path)).toEqual(["current/Me", "oauth:token", "current/Me"]);
  });

  it("reports a rejected refresh token as 'run auth again'", async () => {
    const { client } = makeClient(
      { "oauth:token": () => reply(400, { error: "invalid_grant", error_description: "Old refresh token used" }) },
      { access_token: "old", refresh_token: "used", expires_at: NOW - 1 },
    );
    const err = await client.me().catch((e) => e);
    expect(err).toBeInstanceOf(NotAuthenticatedError);
    expect(err.message).toMatch(/invalid_grant: Old refresh token used/);
    expect(err.message).toMatch(/npm run auth/);
  });

  it("says so when there are no tokens at all", async () => {
    const { client } = makeClient({}, null);
    await expect(client.me()).rejects.toBeInstanceOf(NotAuthenticatedError);
  });

  it("waits until the next clock minute on a minutely 429 and retries", async () => {
    const { client, sleeps } = makeClient({
      "current/Me": [() => reply(429, undefined, { "X-RateLimit-Minutely-Remaining": "0", "X-RateLimit-Remaining": "4000" }), () => ME],
    });
    await client.me();
    // NOW is 10:00:00.000, so the next window starts in 60 s
    expect(sleeps).toEqual([60_500]);
  });

  it("does not retry when the daily limit is used up", async () => {
    const { client, sleeps, calls } = makeClient({
      "current/Me": () => reply(429, undefined, { "X-RateLimit-Remaining": "0", "X-RateLimit-Limit": "5000" }),
    });
    await expect(client.me()).rejects.toThrow(/429.*daily API limit/);
    expect(sleeps).toEqual([]);
    expect(calls).toHaveLength(1);
  });

  it("gives up on 429 after the retries with a clear error", async () => {
    const { client, calls } = makeClient({ "current/Me": () => reply(429, { error: { message: { value: "Too many requests" } } }) });
    await expect(client.me()).rejects.toThrow(/failed \(429\): rate limit still exceeded after retries\. Too many requests/);
    expect(calls).toHaveLength(4);
  });

  it("retries a GET on 503 but not on 500, and never a POST", async () => {
    const get = makeClient({ "current/Me": [() => reply(503), () => ME] });
    await get.client.me();
    expect(get.sleeps).toEqual([1000]);

    const get500 = makeClient({ "current/Me": () => reply(500, { error: { code: "", message: { lang: "", value: "Validation failed" } } }) });
    await expect(get500.client.me()).rejects.toThrow(/failed \(500\): Validation failed/);
    expect(get500.calls).toHaveLength(1);

    const post = makeClient({ [`${DIVISION}/crm/Accounts`]: () => reply(500, { error: { code: "", message: { lang: "", value: "Internal error" } } }) });
    await expect(post.client.create("crm/Accounts", { Name: "X" })).rejects.toThrow(/POST \/api\/v1\/123456\/crm\/Accounts failed \(500\): Internal error/);
    expect(post.calls).toHaveLength(1);
  });

  it("surfaces the HTTP status and Exact's message on an error", async () => {
    const { client } = makeClient({
      [`${DIVISION}/crm/Accounts`]: () => reply(403, { error: { code: "", message: { lang: "", value: "Forbidden - Access to this resource is denied" } } }),
    });
    const err = await client.list("crm/Accounts").catch((e) => e);
    expect(err.status).toBe(403);
    expect(err.message).toBe("Exact Online GET /api/v1/123456/crm/Accounts failed (403): Forbidden - Access to this resource is denied");
  });

  it("builds the authorize URL and exchanges a code", async () => {
    const { client, store, calls } = makeClient({ "oauth:token": () => tokenAnswer(9) }, null);
    const url = new URL(client.authorizeUrl("state-1"));
    expect(url.origin + url.pathname).toBe(`${BASE}/api/oauth2/auth`);
    expect(Object.fromEntries(url.searchParams)).toEqual({
      client_id: "client-id",
      response_type: "code",
      state: "state-1",
      redirect_uri: "https://mcp.example.com/exact/callback",
    });
    await client.exchangeCode("the-code");
    expect(calls[0].body).toMatchObject({ grant_type: "authorization_code", code: "the-code", redirect_uri: "https://mcp.example.com/exact/callback" });
    expect(store.tokens?.access_token).toBe("access-9");
  });
});

describe("OData helpers", () => {
  it("converts /Date()/ values and strips OData bookkeeping", () => {
    expect(fromODataDate("/Date(1767225600000)/")).toBe("2026-01-01");
    expect(fromODataDate(`/Date(${Date.parse("2026-03-05T14:30:00Z")})/`)).toBe("2026-03-05T14:30:00Z");
    expect(fromODataDate("plain")).toBe("plain");
    expect(
      normalise({
        __metadata: { uri: "x" },
        Name: "A",
        Due: "/Date(1767225600000)/",
        BankAccounts: { __deferred: { uri: "y" } },
        Lines: { results: [{ __metadata: {}, N: 1 }] },
      }),
    ).toEqual({ Name: "A", Due: "2026-01-01", Lines: [{ N: 1 }] });
  });

  it("writes OData literals and rejects malformed ids and dates", () => {
    expect(odata.str("O'Neil")).toBe("'O''Neil'");
    expect(odata.guid("11111111-1111-4111-8111-111111111111")).toBe("guid'11111111-1111-4111-8111-111111111111'");
    expect(odata.date("2026-01-31")).toBe("datetime'2026-01-31'");
    expect(() => odata.guid("x' or 1 eq 1")).toThrow(/GUID/);
    expect(() => odata.date("31/01/2026")).toThrow(/YYYY-MM-DD/);
    expect(odata.and("a eq 1", undefined, false, "b eq 2")).toBe("a eq 1 and b eq 2");
    expect(odata.and(undefined)).toBeUndefined();
  });
});

describe("FileTokenStore", () => {
  it("writes the token file atomically with mode 0600 and seeds from a refresh token", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "exact-online-test-"));
    try {
      const seeded = new FileTokenStore(dir, "seed-refresh");
      expect(await seeded.load()).toEqual({ access_token: "", refresh_token: "seed-refresh", expires_at: 0 });
      await seeded.save({ access_token: "a", refresh_token: "r", expires_at: 5 });
      expect((await seeded.load())?.refresh_token).toBe("r");
      expect(fs.statSync(seeded.file).mode & 0o777).toBe(0o600);
      expect(fs.readdirSync(dir)).toEqual(["exact-online-tokens.json"]);
      const order: number[] = [];
      await Promise.all([
        seeded.withLock(async () => {
          await new Promise((r) => setTimeout(r, 20));
          order.push(1);
        }),
        seeded.withLock(async () => {
          order.push(2);
        }),
      ]);
      expect(order).toEqual([1, 2]);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("auth helpers", () => {
  it("only accepts a public https redirect URI, as Exact requires", () => {
    expect(checkRedirectUri("https://mcp.example.com/exact/callback").hostname).toBe("mcp.example.com");
    expect(() => checkRedirectUri(undefined)).toThrow(/EXACT_ONLINE_REDIRECT_URI/);
    expect(() => checkRedirectUri("http://localhost:8765/callback")).toThrow(/public https/);
    expect(() => checkRedirectUri("https://localhost/callback")).toThrow(/public https/);
  });

  it("takes the code from the redirect URL and decodes %21", () => {
    expect(codeFrom("https://mcp.example.com/exact/callback?code=XTzM%21IAAAA&state=s")).toBe("XTzM!IAAAA");
    expect(codeFrom("XTzM%21IAAAA")).toBe("XTzM!IAAAA");
    expect(codeFrom("XTzM!IAAAA")).toBe("XTzM!IAAAA");
  });
});
