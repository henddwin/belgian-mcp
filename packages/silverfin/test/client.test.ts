import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { FileTokenStore, MemoryTokenStore, NotAuthenticatedError, READ_SCOPES, SilverfinClient } from "../src/client.js";
import { FIRM, NOW, fakeApi, makeClient, paged, reply, validTokens } from "./fake.js";

const expired = { access_token: "old", refresh_token: "refresh-1", expires_at: NOW - 1, firm_id: FIRM };

describe("SilverfinClient", () => {
  it("GETs /api/v4/f/<firm_id>/... with the bearer token and skips empty query values", async () => {
    const { client, calls } = makeClient({ "GET /companies": () => [{ id: 1 }] });
    const res = await client.get("/companies", { query: "bakkerij", vat_number: undefined, include_archived: false });
    expect(res[0].id).toBe(1);
    expect(calls[0].url).toBe("https://live.getsilverfin.com/api/v4/f/1001/companies?query=bakkerij&include_archived=false");
    expect(calls[0].method).toBe("GET");
    expect(calls[0].auth).toBe("Bearer access-1");
    expect(calls[0].headers.Accept).toBe("application/json");
  });

  it("builds the authorize URL with scopes, and pre-selects the firm when one is configured", () => {
    const { client } = makeClient({});
    const u = new URL(client.authorizeUrl("st4te"));
    expect(u.origin + u.pathname).toBe("https://connect.getsilverfin.com/oauth/authorize");
    expect(u.searchParams.get("response_type")).toBe("code");
    expect(u.searchParams.get("client_id")).toBe("client-id");
    expect(u.searchParams.get("redirect_uri")).toBe("http://localhost:8765/callback");
    expect(u.searchParams.get("scope")).toBe(READ_SCOPES.join(" "));
    expect(u.searchParams.get("state")).toBe("st4te");
  });

  it("exchanges the code on the firm-specific token endpoint and stores the firm id", async () => {
    const { client, store, calls } = makeClient(
      { "POST oauth:token": () => ({ access_token: "access-1", refresh_token: "refresh-1", expires_in: 7200, token_type: "Bearer" }) },
      null,
    );
    await client.exchangeCode("the-code", "2002");
    expect(calls[0].url.startsWith("https://connect.getsilverfin.com/f/2002/oauth/token?")).toBe(true);
    expect(calls[0].method).toBe("POST");
    expect(calls[0].query).toMatchObject({
      grant_type: "authorization_code",
      code: "the-code",
      client_id: "client-id",
      client_secret: "client-secret",
      redirect_uri: "http://localhost:8765/callback",
    });
    expect(store.tokens).toEqual({ access_token: "access-1", refresh_token: "refresh-1", expires_at: NOW + 6900 * 1000, firm_id: "2002" });
    await expect(client.exchangeCode("the-code", "")).rejects.toThrow(/authorized_firm_id/);
  });

  it("refreshes an expired token and stores the rotated refresh token", async () => {
    const { client, store, calls } = makeClient(
      {
        "POST oauth:token": () => ({ access_token: "access-2", refresh_token: "refresh-2" }),
        "GET /user": () => ({ id: 7 }),
      },
      expired,
    );
    await client.get("/user");
    expect(calls[0].path).toBe("oauth:token");
    expect(calls[0].query).toMatchObject({ grant_type: "refresh_token", refresh_token: "refresh-1" });
    expect(calls[1].auth).toBe("Bearer access-2");
    expect(store.tokens?.refresh_token).toBe("refresh-2");
    // no expires_in in the response: the documented 2 hours, minus a 5 minute margin
    expect(store.tokens?.expires_at).toBe(NOW + 6900 * 1000);
  });

  it("refreshes only once when several calls race on an expired token", async () => {
    let n = 0;
    const { client } = makeClient(
      {
        "POST oauth:token": () => ({ access_token: `access-${++n + 1}`, refresh_token: `refresh-${n + 1}`, expires_in: 7200 }),
        "GET /user": () => ({}),
      },
      expired,
    );
    await Promise.all([client.get("/user"), client.get("/user"), client.get("/user")]);
    expect(n).toBe(1);
  });

  it("refreshes once on a 401 and retries", async () => {
    const { client, calls } = makeClient({
      "POST oauth:token": () => ({ access_token: "access-2", refresh_token: "refresh-2", expires_in: 7200 }),
      "GET /user": [() => reply(401, { error: "The access token expired" }), () => ({ id: 7 })],
    });
    expect((await client.get("/user")).id).toBe(7);
    expect(calls.map((c) => c.path)).toEqual(["/user", "oauth:token", "/user"]);
  });

  it("reports a rejected refresh token as 'run auth again'", async () => {
    const { client } = makeClient({ "POST oauth:token": () => reply(400, { error: "invalid_grant" }) }, expired);
    const err = await client.get("/user").catch((e) => e);
    expect(err).toBeInstanceOf(NotAuthenticatedError);
    expect(err.message).toContain("invalid_grant");
  });

  it("without tokens asks to run auth", async () => {
    const { client } = makeClient({}, null);
    await expect(client.get("/user")).rejects.toThrow(/npm run auth/);
  });

  it("retries a 429 (another call for the company in progress) with backoff", async () => {
    const { client, sleeps } = makeClient({
      "GET /companies/5/periods": [() => reply(429, { error: "Too many requests" }), () => reply(429, { error: "Too many requests" }), () => []],
    });
    expect(await client.get("/companies/5/periods")).toEqual([]);
    expect(sleeps).toEqual([1000, 2000]);
  });

  it("gives up on a lasting 429 with the status and Silverfin's message", async () => {
    const { client } = makeClient({ "GET /companies/5/periods": () => reply(429, { error: "Too many requests" }) });
    await expect(client.get("/companies/5/periods")).rejects.toThrow("Silverfin GET /companies/5/periods failed (429): Too many requests");
  });

  it("runs calls for the same company one at a time, and other companies in parallel", async () => {
    let inFlight5 = 0;
    let maxInFlight5 = 0;
    let maxOverall = 0;
    let inFlight = 0;
    const slow = (isFive: boolean) => async () => {
      inFlight++;
      if (isFive) inFlight5++;
      maxInFlight5 = Math.max(maxInFlight5, inFlight5);
      maxOverall = Math.max(maxOverall, inFlight);
      await new Promise((r) => setTimeout(r, 5));
      inFlight--;
      if (isFive) inFlight5--;
      return [];
    };
    const { client } = makeClient({
      "GET /companies/5/periods": slow(true),
      "GET /companies/5/accounts": slow(true),
      "GET /companies/6/periods": slow(false),
    });
    await Promise.all([client.get("/companies/5/periods"), client.get("/companies/5/accounts"), client.get("/companies/5/periods"), client.get("/companies/6/periods")]);
    expect(maxInFlight5).toBe(1);
    expect(maxOverall).toBe(2);
  });

  it("surfaces the HTTP status and Silverfin's error message", async () => {
    const { client } = makeClient({ "GET /companies/9": () => reply(403, { error: "Insufficient scope" }) });
    const err = await client.get("/companies/9").catch((e) => e);
    expect(err.message).toBe("Silverfin GET /companies/9 failed (403): Insufficient scope");
    expect(err.status).toBe(403);
  });

  it("posts multipart form fields and does not repeat a write after a server error", async () => {
    const { client, calls } = makeClient({ "POST /companies/5/remarks/8/done": () => reply(500, { error: "boom" }) });
    await expect(client.post("/companies/5/remarks/8/done", [["done", "true"]])).rejects.toThrow("(500): boom");
    expect(calls).toHaveLength(1);
    expect(calls[0].form).toEqual([["done", "true"]]);
  });

  it("paginates with page and per_page until a short page", async () => {
    const rows = Array.from({ length: 450 }, (_, i) => ({ id: i }));
    const { client, calls } = makeClient({ "GET /companies": paged(rows) });
    const all = await client.list("/companies", {}, 1000);
    expect(all.items).toHaveLength(450);
    expect(all.truncated).toBe(false);
    expect(calls.map((c) => [c.query.page, c.query.per_page])).toEqual([
      ["1", "200"],
      ["2", "200"],
      ["3", "200"],
    ]);
    const some = await client.list("/companies", {}, 300);
    expect(some.items).toHaveLength(300);
    expect(some.truncated).toBe(true);
  });

  it("sends Accept-Language only when a language is configured", async () => {
    const base = makeClient({ "GET /user": () => ({}) });
    await base.client.get("/user");
    expect(base.calls[0].headers["Accept-Language"]).toBeUndefined();
    const api = fakeApi({ "GET /user": () => ({}) });
    const nl = new SilverfinClient({ clientId: "c", clientSecret: "s", redirectUri: "http://localhost:8765/callback", store: new MemoryTokenStore(validTokens()), fetch: api.fetch, now: () => NOW, language: "nl", firmId: "2002" });
    await nl.get("/user");
    expect(api.calls[0].headers["Accept-Language"]).toBe("nl");
    expect(nl.authorizeUrl("s").startsWith("https://connect.getsilverfin.com/f/2002/oauth/authorize?")).toBe(true);
  });

  it("sends authorize and token requests to a configured OAuth host (live or an SSO subdomain), the API stays on live", async () => {
    const api = fakeApi({
      "POST oauth:token": () => ({ access_token: "access-9", refresh_token: "refresh-9", expires_in: 7200 }),
      "GET /user": () => ({ id: 1 }),
    });
    const sso = new SilverfinClient({
      clientId: "c",
      clientSecret: "s",
      redirectUri: "http://localhost:8765/callback",
      store: new MemoryTokenStore({ ...validTokens(), expires_at: NOW - 1 }),
      fetch: api.fetch,
      now: () => NOW,
      authUrl: "https://examplefirm.getsilverfin.com/",
    });
    expect(sso.authorizeUrl("s").startsWith("https://examplefirm.getsilverfin.com/oauth/authorize?")).toBe(true);
    await sso.get("/user");
    expect(api.calls[0].url.startsWith(`https://examplefirm.getsilverfin.com/f/${FIRM}/oauth/token?`)).toBe(true);
    expect(api.calls[1].url).toBe(`https://live.getsilverfin.com/api/v4/f/${FIRM}/user`);
  });
});

describe("FileTokenStore", () => {
  it("writes the token file atomically with mode 0600 and locks", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sf-tokens-"));
    const store = new FileTokenStore(dir);
    expect(await store.load()).toBeNull();
    await store.withLock(() => store.save({ access_token: "a", refresh_token: "r", expires_at: 1, firm_id: FIRM }));
    expect((await store.load())?.refresh_token).toBe("r");
    expect(fs.statSync(store.file).mode & 0o777).toBe(0o600);
    expect(fs.readdirSync(dir)).toEqual(["silverfin-tokens.json"]);
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("uses a seeded refresh token and firm id only when no file exists", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sf-tokens-"));
    const store = new FileTokenStore(dir, { refreshToken: "seed", firmId: FIRM });
    expect(await store.load()).toMatchObject({ refresh_token: "seed", firm_id: FIRM, expires_at: 0 });
    await store.save({ access_token: "a", refresh_token: "rotated", expires_at: 1, firm_id: FIRM });
    expect((await store.load())?.refresh_token).toBe("rotated");
    fs.rmSync(dir, { recursive: true, force: true });
  });
});
