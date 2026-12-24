// Token database for VANDAM client links: OAuth token sets in Upstash Redis (Frankfurt), encrypted per record.
// Needed for providers that rotate the refresh token on every use (Teamleader, Exact Online, ...): the new
// token must be saved before the next request, and two requests must never spend the same refresh token.
// Talks to the Upstash REST API with fetch, so the hosted app has no extra dependency.
//   KV_REST_API_URL, KV_REST_API_TOKEN   set by the Vercel Upstash integration
//   TOKEN_ENCRYPTION_KEY                 32 bytes as 64 hex characters (openssl rand -hex 32)
import crypto from "node:crypto";

/** Same shape as HostedTokenStore in contract.ts. Values are opaque JSON. */
export interface HostedTokenStore {
  read(): Promise<unknown | null>;
  write(value: unknown): Promise<void>;
  /** Runs fn while holding an exclusive lock on this record, across all function instances. */
  withLock<T>(fn: () => Promise<T>): Promise<T>;
}

export class TokenDbError extends Error {}

export interface RedisConfig {
  url: string;
  token: string;
  /** 32-byte key for AES-256-GCM */
  key: Buffer;
}

export function redisConfigFromEnv(env: Record<string, string | undefined> = process.env): RedisConfig | undefined {
  const url = env.KV_REST_API_URL || env.UPSTASH_REDIS_REST_URL;
  const token = env.KV_REST_API_TOKEN || env.UPSTASH_REDIS_REST_TOKEN;
  const hex = env.TOKEN_ENCRYPTION_KEY || "";
  if (!url || !token) return undefined;
  if (!/^[0-9a-f]{64}$/i.test(hex)) throw new TokenDbError("TOKEN_ENCRYPTION_KEY must be 64 hex characters (openssl rand -hex 32).");
  return { url: url.replace(/\/$/, ""), token, key: Buffer.from(hex, "hex") };
}

export function encrypt(key: Buffer, value: unknown, aad: string): string {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv("aes-256-gcm", key, iv);
  c.setAAD(Buffer.from(aad));
  const body = Buffer.concat([c.update(JSON.stringify(value), "utf8"), c.final()]);
  return ["v1", iv.toString("base64"), c.getAuthTag().toString("base64"), body.toString("base64")].join(".");
}

export function decrypt(key: Buffer, sealed: string, aad: string): unknown {
  const [v, iv, tag, body] = sealed.split(".");
  if (v !== "v1" || !iv || !tag || !body) throw new TokenDbError("Unreadable token record.");
  const d = crypto.createDecipheriv("aes-256-gcm", key, Buffer.from(iv, "base64"));
  d.setAAD(Buffer.from(aad));
  d.setAuthTag(Buffer.from(tag, "base64"));
  return JSON.parse(Buffer.concat([d.update(Buffer.from(body, "base64")), d.final()]).toString("utf8"));
}

type Fetch = typeof fetch;

export class RedisTokenStore implements HostedTokenStore {
  /** The record key doubles as authenticated data, so a record copied to another client fails to decrypt. */
  readonly recordKey: string;

  constructor(
    private readonly cfg: RedisConfig,
    clientName: string,
    slug: string,
    private readonly opts: { fetch?: Fetch; lockMs?: number; waitMs?: number; sleep?: (ms: number) => Promise<void> } = {},
  ) {
    this.recordKey = `tokens:${clientName}:${slug}`;
  }

  private async command(args: (string | number)[]): Promise<unknown> {
    const res = await (this.opts.fetch ?? fetch)(this.cfg.url, {
      method: "POST",
      headers: { Authorization: `Bearer ${this.cfg.token}`, "Content-Type": "application/json" },
      body: JSON.stringify(args),
    });
    const data = (await res.json().catch(() => ({}))) as { result?: unknown; error?: string };
    if (!res.ok || data.error) throw new TokenDbError(`Token database ${res.status}: ${data.error ?? "request failed"}`);
    return data.result ?? null;
  }

  async read(): Promise<unknown | null> {
    const sealed = await this.command(["GET", this.recordKey]);
    return typeof sealed === "string" ? decrypt(this.cfg.key, sealed, this.recordKey) : null;
  }

  async write(value: unknown): Promise<void> {
    await this.command(["SET", this.recordKey, encrypt(this.cfg.key, value, this.recordKey)]);
  }

  async withLock<T>(fn: () => Promise<T>): Promise<T> {
    const lockKey = `${this.recordKey}:lock`;
    const owner = crypto.randomBytes(16).toString("hex");
    const lockMs = this.opts.lockMs ?? 15_000;
    const deadline = (this.opts.waitMs ?? 20_000) / 200;
    const sleep = this.opts.sleep ?? ((ms: number) => new Promise((r) => setTimeout(r, ms)));
    let got = false;
    for (let i = 0; i < deadline && !got; i++) {
      got = (await this.command(["SET", lockKey, owner, "NX", "PX", lockMs])) === "OK";
      if (!got) await sleep(200);
    }
    if (!got) throw new TokenDbError("Another request is refreshing this account's token; try again in a moment.");
    try {
      return await fn();
    } finally {
      // release only our own lock; it may have expired and been taken by someone else
      await this.command([
        "EVAL",
        "if redis.call('GET', KEYS[1]) == ARGV[1] then return redis.call('DEL', KEYS[1]) else return 0 end",
        1,
        lockKey,
        owner,
      ]).catch(() => {});
    }
  }
}

/** Short-lived OAuth login state for the connect flow, so the callback knows which client and provider it is for. */
export async function putState(cfg: RedisConfig, state: string, value: { client: string; slug: string }, f: Fetch = fetch) {
  const store = new RedisTokenStore(cfg, "_state", state, { fetch: f });
  await (store as unknown as { command(a: (string | number)[]): Promise<unknown> }).command([
    "SET",
    store.recordKey,
    encrypt(cfg.key, value, store.recordKey),
    "EX",
    600,
  ]);
}

export async function takeState(cfg: RedisConfig, state: string, f: Fetch = fetch): Promise<{ client: string; slug: string } | null> {
  const store = new RedisTokenStore(cfg, "_state", state, { fetch: f });
  const sealed = await (store as unknown as { command(a: (string | number)[]): Promise<unknown> }).command(["GETDEL", store.recordKey]);
  return typeof sealed === "string" ? (decrypt(cfg.key, sealed, store.recordKey) as { client: string; slug: string }) : null;
}
