import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { FileTokenStore, NotAuthenticatedError } from "../src/client.js";
import { NOW, makeClient, paged, reply } from "./fake.js";

describe("OfficientClient", () => {
  it("sends GET with the bearer token to api.officient.io/1.0", async () => {
    const { client, calls } = makeClient({ "GET /account": () => ({ data: { company_id: 60002, company_name: "YourCompanyName", subdomain: "yoursubdomain" } }) });
    const res = await client.get("/account");
    expect(res.data.company_id).toBe(60002);
    expect(calls[0].url).toBe("https://api.officient.io/1.0/account");
    expect(calls[0].method).toBe("GET");
    expect(calls[0].auth).toBe("Bearer access-1");
    expect(calls[0].headers["X-Officient-Client-Type"]).toBe("mcp");
  });

  it("uses a static access token without touching the token store", async () => {
    const { client, calls } = makeClient({ "GET /account": () => ({ data: {} }) }, null, { staticToken: "temp-token" });
    await client.get("/account");
    expect(calls[0].auth).toBe("Bearer temp-token");
  });

  it("explains an expired static token instead of trying to refresh", async () => {
    const { client, calls } = makeClient({ "GET /account": () => reply(401, { error: "invalid_token", error_description: "expired" }) }, null, { staticToken: "temp-token" });
    await expect(client.get("/account")).rejects.toThrow(/OFFICIENT_ACCESS_TOKEN.*401/);
    expect(calls).toHaveLength(1);
  });

  it("refreshes an expired token with a JSON body at /1.0/token and keeps a reusable refresh token", async () => {
    const { client, store, calls } = makeClient(
      {
        // documented sample response of POST /1.0/token, without a new refresh token
        "POST /token": () => ({ access_token: "access-2", expires_in: 3600, token_type: "Bearer", scope: "admin" }),
        "GET /account": () => ({ data: {} }),
      },
      { access_token: "old", refresh_token: "refresh-1", expires_at: NOW - 1 },
    );
    await client.get("/account");
    expect(calls[0].url).toBe("https://api.officient.io/1.0/token");
    expect(calls[0].headers["Content-Type"]).toBe("application/json");
    expect(calls[0].body).toEqual({ client_id: "client-id", client_secret: "client-secret", grant_type: "refresh_token", refresh_token: "refresh-1" });
    expect(calls[1].auth).toBe("Bearer access-2");
    expect(store.tokens?.refresh_token).toBe("refresh-1");
    expect(store.tokens?.expires_at).toBe(NOW + 3300 * 1000);
  });

  it("exchanges an authorization code and stores both tokens", async () => {
    const { client, store, calls } = makeClient({ "POST /token": () => ({ access_token: "a", refresh_token: "r", expires_in: 3600 }) }, null);
    await client.exchangeCode("the-code");
    expect(calls[0].body).toMatchObject({ grant_type: "authorization_code", code: "the-code" });
    expect(store.tokens).toMatchObject({ access_token: "a", refresh_token: "r" });
    expect(client.authorizeUrl("xyz")).toBe("https://app.officient.io/authorize?client_id=client-id&state=xyz");
  });

  it("refreshes only once when calls race on an expired token", async () => {
    let n = 0;
    const { client } = makeClient(
      { "POST /token": () => ({ access_token: `access-${++n + 1}`, refresh_token: "refresh-1", expires_in: 3600 }), "GET /account": () => ({ data: {} }) },
      { access_token: "old", refresh_token: "refresh-1", expires_at: NOW - 1 },
    );
    await Promise.all([client.get("/account"), client.get("/account"), client.get("/account")]);
    expect(n).toBe(1);
  });

  it("refreshes once on a 401 and retries", async () => {
    const { client, calls } = makeClient({
      "POST /token": () => ({ access_token: "access-2", refresh_token: "refresh-2", expires_in: 3600 }),
      "GET /account": [() => reply(401, { error: "invalid_token", error_description: "The access token provided has expired" }), () => ({ data: { company_id: 1 } })],
    });
    expect((await client.get("/account")).data.company_id).toBe(1);
    expect(calls.map((c) => c.path)).toEqual(["/account", "/token", "/account"]);
  });

  it("reports a rejected refresh token as 'log in again'", async () => {
    const { client } = makeClient({ "POST /token": () => reply(400, {}) }, { access_token: "old", refresh_token: "bad", expires_at: NOW - 1 });
    await expect(client.get("/account")).rejects.toBeInstanceOf(NotAuthenticatedError);
  });

  it("without any token says how to connect", async () => {
    const { client } = makeClient({}, null);
    await expect(client.get("/account")).rejects.toThrow(/OFFICIENT_ACCESS_TOKEN.*npm run auth/);
  });

  it("waits one 5 s window on an empty 429 and retries", async () => {
    const { client, sleeps } = makeClient({ "GET /teams/list": [() => reply(429), () => ({ data: [] })] });
    await client.get("/teams/list");
    expect(sleeps).toEqual([5000]);
  });

  it("gives up on 429 with a clear error after the retries", async () => {
    const { client } = makeClient({ "GET /teams/list": () => reply(429) });
    await expect(client.get("/teams/list")).rejects.toThrow(/429.*30 calls per 5 seconds/);
  });

  it("throttles itself to 25 calls per 5 seconds", async () => {
    const { client, sleeps, calls } = makeClient({ "GET /teams/list": () => ({ data: [] }) });
    await Promise.all(Array.from({ length: 60 }, () => client.get("/teams/list")));
    expect(calls).toHaveLength(60);
    // 60 calls need two pauses of one window each
    expect(sleeps).toEqual([5000, 5000]);
  });

  it("retries a 5xx on GET but never repeats a write after a 5xx", async () => {
    const get = makeClient({ "GET /teams/list": [() => reply(502, { status_code: 502, reason_phrase: "Bad gateway" }), () => ({ data: [] })] });
    await get.client.get("/teams/list");
    expect(get.calls).toHaveLength(2);
    const post = makeClient({ "POST /contracts/signature/request": () => reply(500, { status_code: 500, reason_phrase: "Server error" }) });
    await expect(post.client.request("POST", "/contracts/signature/request", { body: { contract_id: 1 } })).rejects.toThrow("(500): Server error");
    expect(post.calls).toHaveLength(1);
  });

  it("surfaces the reason_phrase and the HTTP status of an error", async () => {
    const { client } = makeClient({ "GET /contracts/9/detail": () => reply(400, { status_code: 400, reason_phrase: "Contract not found or you have no access" }) });
    await expect(client.get("/contracts/9/detail")).rejects.toThrow("Officient GET /contracts/9/detail failed (400): Contract not found or you have no access");
  });

  it("surfaces OAuth style errors (missing scope)", async () => {
    const { client } = makeClient({ "GET /wages/1/current": () => reply(403, { error: "insufficient_scope", error_description: "The request requires higher privileges" }) });
    await expect(client.get("/wages/1/current")).rejects.toThrow("(403): insufficient_scope: The request requires higher privileges");
  });

  it("paginates from page 0, 30 per page, until a short page", async () => {
    const rows = Array.from({ length: 70 }, (_, i) => ({ id: i }));
    const { client, calls } = makeClient({ "GET /assets/list": paged(rows) });
    const all = await client.list("/assets/list", { person_id: 5 }, 1000);
    expect(all.items).toHaveLength(70);
    expect(all.truncated).toBe(false);
    expect(calls.map((c) => c.query)).toEqual([
      { person_id: "5", page: "0" },
      { person_id: "5", page: "1" },
      { person_id: "5", page: "2" },
    ]);
    const some = await client.list("/assets/list", {}, 40);
    expect(some.items).toHaveLength(40);
    expect(some.truncated).toBe(true);
  });

  it("stops at total_record_count without an extra request", async () => {
    const rows = Array.from({ length: 60 }, (_, i) => ({ id: i }));
    const { client, calls } = makeClient({ "GET /people/list": paged(rows, true) });
    const all = await client.list("/people/list");
    expect(all).toMatchObject({ truncated: false, total: 60 });
    expect(all.items).toHaveLength(60);
    expect(calls).toHaveLength(2);
  });
});

describe("FileTokenStore", () => {
  it("writes the token file atomically with mode 0600 and locks", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "officient-tokens-"));
    const store = new FileTokenStore(dir);
    expect(await store.load()).toBeNull();
    await store.withLock(() => store.save({ access_token: "a", refresh_token: "r", expires_at: 1 }));
    expect((await store.load())?.refresh_token).toBe("r");
    expect(fs.statSync(store.file).mode & 0o777).toBe(0o600);
    expect(fs.readdirSync(dir)).toEqual(["officient-tokens.json"]);
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("uses a seeded refresh token only when no file exists", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "officient-tokens-"));
    const store = new FileTokenStore(dir, "seed");
    expect((await store.load())?.refresh_token).toBe("seed");
    await store.save({ access_token: "a", refresh_token: "kept", expires_at: 1 });
    expect((await store.load())?.refresh_token).toBe("kept");
    fs.rmSync(dir, { recursive: true, force: true });
  });
});
