import { describe, it, expect } from "vitest";
import crypto from "node:crypto";
import { RedisTokenStore, decrypt, encrypt, putState, redisConfigFromEnv, takeState, type RedisConfig } from "../src/tokens.js";
import { findClient, hashKey, parseClients } from "../src/clients.js";

/** Minimal in-memory stand-in for the Upstash REST API: GET, SET (NX, PX, EX), GETDEL and the release script. */
function fakeUpstash() {
  const db = new Map<string, string>();
  const calls: unknown[][] = [];
  const f = (async (_url: string, init: { body: string }) => {
    const args = JSON.parse(init.body) as string[];
    calls.push(args);
    const [cmd, key] = args;
    let result: unknown = null;
    if (cmd === "GET") result = db.get(key) ?? null;
    else if (cmd === "GETDEL") {
      result = db.get(key) ?? null;
      db.delete(key);
    } else if (cmd === "SET") {
      if (args.includes("NX") && db.has(key)) result = null;
      else {
        db.set(key, args[2]);
        result = "OK";
      }
    } else if (cmd === "EVAL") {
      const [, , , lockKey, owner] = args;
      result = db.get(lockKey) === owner ? (db.delete(lockKey), 1) : 0;
    }
    return new Response(JSON.stringify({ result }), { status: 200 });
  }) as unknown as typeof fetch;
  return { db, calls, fetch: f };
}

const cfg: RedisConfig = { url: "https://example.upstash.io", token: "t", key: crypto.randomBytes(32) };

describe("token encryption", () => {
  it("round-trips and binds the record key", () => {
    const sealed = encrypt(cfg.key, { refresh_token: "r1" }, "tokens:a:teamleader");
    expect(sealed).not.toContain("r1");
    expect(decrypt(cfg.key, sealed, "tokens:a:teamleader")).toEqual({ refresh_token: "r1" });
    expect(() => decrypt(cfg.key, sealed, "tokens:b:teamleader")).toThrow();
  });

  it("requires a 32-byte key when the database is configured", () => {
    expect(redisConfigFromEnv({})).toBeUndefined();
    expect(() => redisConfigFromEnv({ KV_REST_API_URL: "u", KV_REST_API_TOKEN: "t", TOKEN_ENCRYPTION_KEY: "short" })).toThrow(/64 hex/);
    expect(redisConfigFromEnv({ KV_REST_API_URL: "u/", KV_REST_API_TOKEN: "t", TOKEN_ENCRYPTION_KEY: "ab".repeat(32) })?.url).toBe("u");
  });
});

describe("RedisTokenStore", () => {
  it("stores encrypted values per client and provider", async () => {
    const up = fakeUpstash();
    const a = new RedisTokenStore(cfg, "greenway", "teamleader", { fetch: up.fetch });
    const b = new RedisTokenStore(cfg, "other", "teamleader", { fetch: up.fetch });
    await a.write({ refresh_token: "r1" });
    expect(await a.read()).toEqual({ refresh_token: "r1" });
    expect(await b.read()).toBeNull();
    expect([...up.db.values()].join()).not.toContain("r1");
  });

  it("serialises refreshes: a second holder waits until the first releases", async () => {
    const up = fakeUpstash();
    const store = new RedisTokenStore(cfg, "greenway", "teamleader", {
      fetch: up.fetch,
      sleep: () => new Promise((r) => setTimeout(r, 1)),
    });
    const order: string[] = [];
    let release!: () => void;
    const first = store.withLock(async () => {
      order.push("first-start");
      await new Promise<void>((r) => (release = r));
      order.push("first-end");
    });
    while (!order.includes("first-start")) await new Promise((r) => setTimeout(r, 1));
    const second = store.withLock(async () => void order.push("second"));
    await new Promise((r) => setTimeout(r, 10));
    expect(order).toEqual(["first-start"]);
    release();
    await Promise.all([first, second]);
    expect(order).toEqual(["first-start", "first-end", "second"]);
    expect(up.db.has("tokens:greenway:teamleader:lock")).toBe(false);
  });

  it("gives up with a clear error when the lock never frees", async () => {
    const up = fakeUpstash();
    up.db.set("tokens:greenway:teamleader:lock", "someone-else");
    const store = new RedisTokenStore(cfg, "greenway", "teamleader", { fetch: up.fetch, sleep: async () => {}, waitMs: 600 });
    await expect(store.withLock(async () => "never")).rejects.toThrow(/try again/);
  });

  it("surfaces database errors with the status", async () => {
    const f = (async () => new Response(JSON.stringify({ error: "WRONGPASS" }), { status: 401 })) as unknown as typeof fetch;
    await expect(new RedisTokenStore(cfg, "g", "t", { fetch: f }).read()).rejects.toThrow(/401: WRONGPASS/);
  });
});

describe("login state", () => {
  it("is single-use", async () => {
    const up = fakeUpstash();
    await putState(cfg, "s1", { client: "greenway", slug: "teamleader" }, up.fetch);
    expect(await takeState(cfg, "s1", up.fetch)).toEqual({ client: "greenway", slug: "teamleader" });
    expect(await takeState(cfg, "s1", up.fetch)).toBeNull();
  });
});

describe("client config", () => {
  const raw = JSON.stringify([{ name: "greenway", key_sha256: hashKey("k".repeat(40)), providers: {} }]);

  it("finds a client by key hash and refuses short keys", () => {
    expect(findClient("k".repeat(40), raw)?.name).toBe("greenway");
    expect(findClient("k".repeat(39) + "j", raw)).toBeUndefined();
    expect(findClient("short", raw)).toBeUndefined();
  });

  it("rejects malformed entries", () => {
    expect(() => parseClients(JSON.stringify([{ name: "Bad Name", key_sha256: "x", providers: {} }]))).toThrow();
  });
});
