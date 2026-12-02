import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { FileTokenStore, NotAuthenticatedError } from "../src/client.js";
import { NOW, makeClient, paged, reply } from "./fake.js";

describe("TeamleaderClient", () => {
  it("posts JSON with the bearer token to api.focus.teamleader.eu/<method>", async () => {
    const { client, calls } = makeClient({ "users.me": () => ({ data: { id: "u1" } }) });
    const res = await client.call("users.me");
    expect(res.data.id).toBe("u1");
    expect(calls[0].url).toBe("https://api.focus.teamleader.eu/users.me");
    expect(calls[0].method).toBe("POST");
    expect(calls[0].auth).toBe("Bearer access-1");
  });

  it("refreshes an expired token and stores the rotated refresh token", async () => {
    const { client, store, calls } = makeClient(
      {
        "oauth:access_token": () => ({ access_token: "access-2", refresh_token: "refresh-2", expires_in: 3600, token_type: "Bearer" }),
        "users.me": () => ({ data: { id: "u1" } }),
      },
      { access_token: "old", refresh_token: "refresh-1", expires_at: NOW - 1 },
    );
    await client.call("users.me");
    expect(calls[0].url).toBe("https://focus.teamleader.eu/oauth2/access_token");
    expect(calls[0].body).toMatchObject({ grant_type: "refresh_token", refresh_token: "refresh-1", client_id: "client-id" });
    expect(calls[1].auth).toBe("Bearer access-2");
    expect(store.tokens?.refresh_token).toBe("refresh-2");
    expect(store.tokens?.expires_at).toBe(NOW + 3300 * 1000);
  });

  it("refreshes only once when two calls race on an expired token", async () => {
    let n = 0;
    const { client } = makeClient(
      {
        "oauth:access_token": () => ({ access_token: `access-${++n + 1}`, refresh_token: `refresh-${n + 1}`, expires_in: 3600 }),
        "users.me": () => ({ data: {} }),
      },
      { access_token: "old", refresh_token: "refresh-1", expires_at: NOW - 1 },
    );
    await Promise.all([client.call("users.me"), client.call("users.me"), client.call("users.me")]);
    expect(n).toBe(1);
  });

  it("refreshes once on a 401 and retries", async () => {
    const { client, calls } = makeClient({
      "oauth:access_token": () => ({ access_token: "access-2", refresh_token: "refresh-2", expires_in: 3600 }),
      "users.me": [() => reply(401, { errors: [{ title: "expired" }] }), () => ({ data: { id: "u1" } })],
    });
    const res = await client.call("users.me");
    expect(res.data.id).toBe("u1");
    expect(calls.map((c) => c.url.split("/").pop())).toEqual(["users.me", "access_token", "users.me"]);
  });

  it("reports a rejected refresh token as 'run auth again'", async () => {
    const { client } = makeClient(
      { "oauth:access_token": () => reply(400, { error: "invalid_grant" }) },
      { access_token: "old", refresh_token: "used", expires_at: NOW - 1 },
    );
    await expect(client.call("users.me")).rejects.toBeInstanceOf(NotAuthenticatedError);
  });

  it("without tokens asks to run auth", async () => {
    const { client } = makeClient({}, null);
    await expect(client.call("users.me")).rejects.toThrow(/npm run auth/);
  });

  it("waits until x-ratelimit-reset on 429 and retries", async () => {
    const reset = new Date(NOW + 2000).toISOString();
    const { client, sleeps } = makeClient({
      "deals.list": [() => reply(429, { errors: [{ title: "Too Many Requests" }] }, { "x-ratelimit-reset": reset }), () => ({ data: [] })],
    });
    await client.call("deals.list");
    expect(sleeps).toEqual([2250]);
  });

  it("surfaces Teamleader error titles", async () => {
    const { client } = makeClient({ "companies.add": () => reply(400, { errors: [{ title: "Company name must not be empty" }] }) });
    await expect(client.call("companies.add", {})).rejects.toThrow("Company name must not be empty");
  });

  it("returns undefined for 204 responses", async () => {
    const { client } = makeClient({ "deals.move": () => undefined });
    expect(await client.call("deals.move", { id: "d", phase_id: "p" })).toBeUndefined();
  });

  it("paginates 100 per page until a short page", async () => {
    const rows = Array.from({ length: 250 }, (_, i) => ({ id: `c${i}` }));
    const { client, calls } = makeClient({ "contacts.list": paged(rows) });
    const all = await client.list("contacts.list", {}, 1000);
    expect(all.items).toHaveLength(250);
    expect(all.truncated).toBe(false);
    expect(calls.map((c) => c.body.page)).toEqual([
      { size: 100, number: 1 },
      { size: 100, number: 2 },
      { size: 100, number: 3 },
    ]);
    const some = await client.list("contacts.list", {}, 150);
    expect(some.items).toHaveLength(150);
    expect(some.truncated).toBe(true);
  });
});

describe("FileTokenStore", () => {
  it("writes the token file atomically with mode 0600 and locks", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tl-tokens-"));
    const store = new FileTokenStore(dir);
    expect(await store.load()).toBeNull();
    await store.withLock(() => store.save({ access_token: "a", refresh_token: "r", expires_at: 1 }));
    expect((await store.load())?.refresh_token).toBe("r");
    expect(fs.statSync(store.file).mode & 0o777).toBe(0o600);
    expect(fs.readdirSync(dir)).toEqual(["teamleader-tokens.json"]);
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("uses a seeded refresh token only when no file exists", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tl-tokens-"));
    const store = new FileTokenStore(dir, "seed");
    expect((await store.load())?.refresh_token).toBe("seed");
    await store.save({ access_token: "a", refresh_token: "rotated", expires_at: 1 });
    expect((await store.load())?.refresh_token).toBe("rotated");
    fs.rmSync(dir, { recursive: true, force: true });
  });
});
