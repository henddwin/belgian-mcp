import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { FileTokenStore, LightspeedClient, MemoryTokenStore, NotAuthenticatedError, queryString } from "../src/client.js";
import { NOW, makeClient, reply } from "./fake.js";

const tokenResponse = (n: number) => ({
  access_token: `access-${n}`,
  refresh_token: `refresh-${n}`,
  expires_in: 1500,
  refresh_expires_in: 0,
  token_type: "Bearer",
  scope: "financial-api items offline_access email profile",
});

describe("LightspeedClient", () => {
  it("sends GET with the bearer token to api.lsk.lightspeed.app", async () => {
    const { client, calls } = makeClient({ "GET /f/data/businesses": () => ({ _embedded: { businessList: [] } }) });
    await client.get("/f/data/businesses");
    expect(calls[0].url).toBe("https://api.lsk.lightspeed.app/f/data/businesses");
    expect(calls[0].method).toBe("GET");
    expect(calls[0].auth).toBe("Bearer access-1");
  });

  it("uses the trial hosts when the environment is trial", async () => {
    const seen: string[] = [];
    const client = new LightspeedClient({
      clientId: "c",
      clientSecret: "s",
      environment: "trial",
      store: new MemoryTokenStore({ access_token: "a", refresh_token: "r", expires_at: Date.now() + 600_000 }),
      fetch: (async (u: string) => {
        seen.push(String(u));
        return new Response("{}", { status: 200 });
      }) as unknown as typeof fetch,
    });
    await client.get("/f/data/businesses");
    expect(seen[0]).toBe("https://api.trial.lsk.lightspeed.app/f/data/businesses");
    expect(client.authorizeUrl("st", "https://localhost")).toMatch(/^https:\/\/auth\.lsk-demo\.app\/realms\/k-series\/protocol\/openid-connect\/auth\?/);
  });

  it("builds the authorization URL with scopes separated by %20", () => {
    const { client } = makeClient({});
    const url = new URL(client.authorizeUrl("state-1"));
    expect(url.origin + url.pathname).toBe("https://auth.lsk-prod.app/realms/k-series/protocol/openid-connect/auth");
    expect(url.searchParams.get("response_type")).toBe("code");
    expect(url.searchParams.get("client_id")).toBe("client-id");
    expect(url.searchParams.get("redirect_uri")).toBe("https://localhost");
    expect(url.searchParams.get("scope")).toBe("financial-api items offline_access");
    expect(url.searchParams.get("state")).toBe("state-1");
    expect(client.authorizeUrl("state-1")).toContain("scope=financial-api%20items%20offline_access");
  });

  it("exchanges the code with Basic client credentials and a form body", async () => {
    const { client, calls, store } = makeClient({ "oauth:token": () => tokenResponse(1) }, null);
    await client.exchangeCode("the-code");
    expect(calls[0].url).toBe("https://auth.lsk-prod.app/realms/k-series/protocol/openid-connect/token");
    expect(calls[0].auth).toBe(`Basic ${Buffer.from("client-id:client-secret").toString("base64")}`);
    expect(calls[0].contentType).toBe("application/x-www-form-urlencoded");
    expect(calls[0].body).toEqual({ grant_type: "authorization_code", code: "the-code", redirect_uri: "https://localhost" });
    expect(store.tokens?.refresh_token).toBe("refresh-1");
    expect(await client.grantedScopes()).toContain("financial-api");
  });

  it("refreshes an expired token and stores the rotated refresh token", async () => {
    const { client, store, calls } = makeClient(
      { "oauth:token": () => tokenResponse(2), "GET /f/data/businesses": () => ({}) },
      { access_token: "old", refresh_token: "refresh-1", expires_at: NOW - 1 },
    );
    await client.get("/f/data/businesses");
    expect(calls[0].body).toEqual({ grant_type: "refresh_token", refresh_token: "refresh-1" });
    expect(calls[1].auth).toBe("Bearer access-2");
    expect(store.tokens?.refresh_token).toBe("refresh-2");
    expect(store.tokens?.expires_at).toBe(NOW + 1380 * 1000);
  });

  it("refreshes only once when calls race on an expired token", async () => {
    let n = 0;
    const { client } = makeClient(
      { "oauth:token": () => tokenResponse(++n + 1), "GET /f/data/businesses": () => ({}) },
      { access_token: "old", refresh_token: "refresh-1", expires_at: NOW - 1 },
    );
    await Promise.all([client.get("/f/data/businesses"), client.get("/f/data/businesses"), client.get("/f/data/businesses")]);
    expect(n).toBe(1);
  });

  it("refreshes once on a 401 and retries", async () => {
    const { client, calls } = makeClient({
      "oauth:token": () => tokenResponse(2),
      "GET /f/data/businesses": [() => reply(401, { error: "invalid_token" }), () => ({ ok: true })],
    });
    expect(await client.get("/f/data/businesses")).toEqual({ ok: true });
    expect(calls.map((c) => c.path.split("/").pop())).toEqual(["businesses", "token", "businesses"]);
  });

  it("reports a rejected refresh token as 'run auth again'", async () => {
    const { client } = makeClient(
      { "oauth:token": () => reply(400, { error: "invalid_grant", error_description: "Token is not active" }) },
      { access_token: "old", refresh_token: "used", expires_at: NOW - 1 },
    );
    await expect(client.get("/f/data/businesses")).rejects.toBeInstanceOf(NotAuthenticatedError);
    await expect(client.get("/f/data/businesses")).rejects.toThrow(/npm run auth/);
  });

  it("says so when there are no tokens at all", async () => {
    const { client } = makeClient({}, null);
    await expect(client.get("/f/data/businesses")).rejects.toThrow(/Not connected to Lightspeed/);
  });

  it("retries 429 with Retry-After and 5xx on GET, then succeeds", async () => {
    const { client, sleeps } = makeClient({
      "GET /f/data/businesses": [() => reply(429, {}, { "Retry-After": "3" }), () => reply(503, {}), () => ({ ok: true })],
    });
    expect(await client.get("/f/data/businesses")).toEqual({ ok: true });
    expect(sleeps).toEqual([3000, 2000]);
  });

  it("does not repeat a write after a 5xx", async () => {
    const { client, calls } = makeClient({ "POST /items/v1/items": () => reply(500, { message: "boom" }) });
    await expect(client.request("POST", "/items/v1/items", { body: { name: "x" } })).rejects.toThrow(/\(500\): boom/);
    expect(calls).toHaveLength(1);
  });

  it("returns the status and the vendor's message on an error", async () => {
    const { client } = makeClient({
      "GET /f/v2/business-location/1/sales": () => reply(400, { error: "Invalid date format: 12/12/2023" }),
      "PUT /items/v1/items/5": () =>
        reply(400, { status: "400", message: "Constraint violation", apiSubExceptions: [{ field: "sku", rejectedValue: "", message: "must not be blank" }] }),
      "GET /staff/v1/businessLocations/1/shift": () => reply(403, "Forbidden"),
    });
    await expect(client.get("/f/v2/business-location/1/sales")).rejects.toThrow("Lightspeed GET /f/v2/business-location/1/sales failed (400): Invalid date format: 12/12/2023");
    await expect(client.request("PUT", "/items/v1/items/5", { body: {} })).rejects.toThrow(/\(400\): Constraint violation; sku must not be blank/);
    await expect(client.get("/staff/v1/businessLocations/1/shift")).rejects.toThrow(/\(403\): Forbidden.*scope/);
  });

  it("serialises array query values as repeated parameters and skips empty ones", () => {
    expect(queryString({ status: ["CAPTURED", "REFUNDED"], offset: 0, to: undefined, name: "" })).toBe("?status=CAPTURED&status=REFUNDED&offset=0");
  });
});

describe("FileTokenStore", () => {
  it("writes the token file atomically with mode 0600, one file per environment", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ls-mcp-"));
    try {
      const store = new FileTokenStore(dir, undefined, "trial");
      expect(await store.load()).toBeNull();
      await store.save({ access_token: "a", refresh_token: "r", expires_at: 1 });
      expect(path.basename(store.file)).toBe("lightspeed-trial-tokens.json");
      expect(fs.statSync(store.file).mode & 0o777).toBe(0o600);
      expect((await store.load())?.refresh_token).toBe("r");
      expect(await new FileTokenStore(dir, undefined, "production").load()).toBeNull();
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("seeds from a refresh token when no file exists", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ls-mcp-"));
    try {
      expect(await new FileTokenStore(dir, "seed").load()).toEqual({ access_token: "", refresh_token: "seed", expires_at: 0 });
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
