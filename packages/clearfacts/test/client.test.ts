import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { ClearfactsClient, FileTokenStore, MemoryTokenStore, NotAuthenticatedError, READ_SCOPES } from "../src/client.js";
import { fakeApi, gqlError, makeClient, makeOidcClient, NOW, PAT, reply } from "./fake.js";

const ACCOUNTANT = "query accountant { accountant { name } }";

describe("ClearfactsClient with a personal access token", () => {
  it("posts JSON to the single GraphQL endpoint with the bearer token", async () => {
    const { client, calls } = makeClient({ accountant: () => ({ accountant: { name: "Acme Company" } }) });
    expect(await client.query(ACCOUNTANT)).toEqual({ accountant: { name: "Acme Company" } });
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe("https://api.clearfacts.be/graphql");
    expect(calls[0].method).toBe("POST");
    expect(calls[0].auth).toBe(`Bearer ${PAT}`);
    expect(calls[0].contentType).toBe("application/json");
  });

  it("turns a GraphQL error (HTTP 200) into an error with the vendor message and status", async () => {
    const { client } = makeClient({ accountant: () => gqlError("User is not authenticated.", "authentication", "accountant") });
    await expect(client.query(ACCOUNTANT)).rejects.toThrow(/accountant failed \(200\): User is not authenticated\. \(at accountant\)/);
  });

  it("does not try to refresh a personal access token", async () => {
    const { client, calls } = makeClient({ accountant: () => gqlError("User is not authenticated.", "authentication", "accountant") });
    await expect(client.query(ACCOUNTANT)).rejects.toThrow(/missing, expired, revoked/);
    expect(calls).toHaveLength(1);
  });

  it("surfaces HTTP errors with status and message", async () => {
    const { client } = makeClient({ accountant: () => reply(403, { message: "Forbidden" }) });
    await expect(client.query(ACCOUNTANT)).rejects.toThrow("ClearFacts accountant failed (403): Forbidden");
  });

  it("retries queries on 5xx with backoff, then succeeds", async () => {
    const { client, sleeps } = makeClient({
      accountant: [() => reply(502, { message: "Bad Gateway" }), () => reply(503), () => ({ accountant: { name: "Acme Company" } })],
    });
    expect((await client.query(ACCOUNTANT)).accountant.name).toBe("Acme Company");
    expect(sleeps).toEqual([1000, 2000]);
  });

  it("never retries a mutation", async () => {
    const { client, calls, sleeps } = makeClient({ uploadFile: () => reply(502, { message: "Bad Gateway" }) });
    await expect(client.mutate("mutation uploadFile { uploadFile(filename: \"a.pdf\") { uuid } }")).rejects.toThrow(/\(502\)/);
    expect(calls).toHaveLength(1);
    expect(sleeps).toEqual([]);
  });

  it("sends a file as multipart form-data with query, variables and file", async () => {
    const { client, calls } = makeClient({ uploadFile: () => ({ uploadFile: { uuid: "B74D7E7D-2408-4517-AA31-BB76018E844D" } }) });
    await client.mutate("mutation uploadFile($filename: String!) { uploadFile(filename: $filename) { uuid } }", { filename: "a.pdf" }, {
      name: "a.pdf",
      contentType: "application/pdf",
      data: new TextEncoder().encode("%PDF-synthetic"),
    });
    expect(calls[0].contentType).toBe("multipart/form-data");
    expect(calls[0].variables).toEqual({ filename: "a.pdf" });
    expect(calls[0].file).toEqual({ name: "a.pdf", type: "application/pdf", size: 14, text: "%PDF-synthetic" });
  });

  it("reads the userinfo endpoint on the login domain", async () => {
    const { client, calls } = makeClient({ userinfo: () => ({ sub: "user@domain.com", username: "user@domain.com", email: "user@domain.com" }) });
    expect((await client.userinfo()).email).toBe("user@domain.com");
    expect(calls[0].url).toBe("https://login.clearfacts.be/oauth2-server/userinfo");
    expect(calls[0].method).toBe("GET");
  });
});

describe("ClearfactsClient with OpenID Connect", () => {
  it("builds the authorize URL from the discovery document with the read scopes and offline_access", () => {
    const { client } = makeOidcClient({});
    const u = new URL(client.authorizeUrl("state-1"));
    expect(u.origin + u.pathname).toBe("https://login.clearfacts.be/oauth2-server/authorize");
    expect(u.searchParams.get("response_type")).toBe("code");
    expect(u.searchParams.get("client_id")).toBe("client-id");
    expect(u.searchParams.get("redirect_uri")).toBe("http://localhost:8765/callback");
    expect(u.searchParams.get("scope")).toBe(READ_SCOPES.join(" "));
    expect(u.searchParams.get("scope")).toContain("offline_access");
    expect(u.searchParams.get("scope")).not.toContain("upload_document");
  });

  it("exchanges the code at the login token endpoint with client_secret_post", async () => {
    const { client, store, calls } = makeOidcClient(
      { "oauth:token": () => ({ access_token: "access-new", refresh_token: "refresh-new", expires_in: 3600 }) },
      null,
    );
    await client.exchangeCode("code-1");
    expect(calls[0].url).toBe("https://login.clearfacts.be/oauth2-server/token");
    expect(calls[0].form).toEqual({
      client_id: "client-id",
      client_secret: "client-secret",
      grant_type: "authorization_code",
      code: "code-1",
      redirect_uri: "http://localhost:8765/callback",
    });
    expect(store.tokens).toEqual({ access_token: "access-new", refresh_token: "refresh-new", expires_at: NOW + 3300 * 1000 });
  });

  it("refuses a token response without a refresh token", async () => {
    const { client, store } = makeOidcClient({ "oauth:token": () => ({ access_token: "access-new" }) }, null);
    await expect(client.exchangeCode("code-1")).rejects.toThrow(/offline_access/);
    expect(store.tokens).toBeNull();
  });

  it("refreshes an expired token at the documented URL and stores the rotated refresh token", async () => {
    const { client, store, calls } = makeOidcClient(
      {
        "oauth:refresh": () => ({ access_token: "access-2", refresh_token: "refresh-2", expires_in: 3600 }),
        accountant: () => ({ accountant: { name: "Acme Company" } }),
      },
      { access_token: "old", refresh_token: "refresh-1", expires_at: NOW - 1 },
    );
    await client.query(ACCOUNTANT);
    // the docs: refresh on the login domain, never on api.clearfacts.be
    expect(calls[0].url).toBe("https://login.clearfacts.be/oauth2-server/token");
    expect(calls[0].form).toEqual({ client_id: "client-id", client_secret: "client-secret", grant_type: "refresh_token", refresh_token: "refresh-1" });
    expect(calls[1].auth).toBe("Bearer access-2");
    expect(store.tokens?.refresh_token).toBe("refresh-2");
  });

  it("refreshes once when ClearFacts answers 'not authenticated' and repeats the call", async () => {
    const { client, calls } = makeOidcClient({
      "oauth:refresh": () => ({ access_token: "access-2", refresh_token: "refresh-2", expires_in: 3600 }),
      accountant: [() => gqlError("User is not authenticated.", "authentication", "accountant"), () => ({ accountant: { name: "Acme Company" } })],
    });
    expect((await client.query(ACCOUNTANT)).accountant.name).toBe("Acme Company");
    expect(calls.map((c) => c.key)).toEqual(["accountant", "oauth:refresh", "accountant"]);
  });

  it("treats the documented expired-token message (HTTP 200, no category) as an auth failure and refreshes", async () => {
    const expired = () =>
      reply(200, { errors: [{ message: "The resource owner or authorization server denied the request. Access token is expired" }] });
    const { client, calls, store } = makeOidcClient({
      "oauth:refresh": () => ({ access_token: "access-2", refresh_token: "refresh-2", expires_in: 3600 }),
      accountant: [expired, () => ({ accountant: { name: "Acme Company" } })],
    });
    expect((await client.query(ACCOUNTANT)).accountant.name).toBe("Acme Company");
    expect(calls.map((c) => c.key)).toEqual(["accountant", "oauth:refresh", "accountant"]);
    expect(calls[2].auth).toBe("Bearer access-2");
    expect(store.tokens?.refresh_token).toBe("refresh-2");
  });

  it("refreshes on the accountant's own login domain when CLEARFACTS_LOGIN_URL points there", async () => {
    const api = fakeApi({ "oauth:refresh": () => ({ access_token: "a2", refresh_token: "r2", expires_in: 3600 }), accountant: () => ({ accountant: { name: "Acme Company" } }) });
    const client = new ClearfactsClient({
      clientId: "client-id",
      clientSecret: "client-secret",
      loginBase: "https://acme.clearfacts.be/",
      store: new MemoryTokenStore({ access_token: "old", refresh_token: "r1", expires_at: NOW - 1 }),
      fetch: api.fetch,
      now: () => NOW,
    });
    await client.query(ACCOUNTANT);
    expect(api.calls[0].url).toBe("https://acme.clearfacts.be/oauth2-server/token");
  });

  it("asks to log in again when a revoked refresh token is reused (documented 401 invalid_request)", async () => {
    const { client } = makeOidcClient(
      { "oauth:refresh": () => reply(401, { error: "invalid_request", hint: "Token has been revoked" }) },
      { access_token: "old", refresh_token: "revoked", expires_at: NOW - 1 },
    );
    await expect(client.query(ACCOUNTANT)).rejects.toThrow(/refresh token rejected \(401\)/);
  });

  it("refreshes only once when concurrent calls find an expired token", async () => {
    const { client, calls } = makeOidcClient(
      {
        "oauth:refresh": () => ({ access_token: "access-2", refresh_token: "refresh-2", expires_in: 3600 }),
        accountant: () => ({ accountant: { name: "Acme Company" } }),
      },
      { access_token: "old", refresh_token: "refresh-1", expires_at: NOW - 1 },
    );
    await Promise.all([client.query(ACCOUNTANT), client.query(ACCOUNTANT), client.query(ACCOUNTANT)]);
    expect(calls.filter((c) => c.key === "oauth:refresh")).toHaveLength(1);
  });

  it("asks to log in again when the refresh token is rejected", async () => {
    const { client } = makeOidcClient(
      { "oauth:refresh": () => reply(400, { error: "invalid_grant" }) },
      { access_token: "old", refresh_token: "used", expires_at: NOW - 1 },
    );
    await expect(client.query(ACCOUNTANT)).rejects.toBeInstanceOf(NotAuthenticatedError);
  });

  it("without tokens asks for a personal access token or a login", async () => {
    const { client } = makeOidcClient({}, null);
    await expect(client.query(ACCOUNTANT)).rejects.toThrow(/CLEARFACTS_ACCESS_TOKEN.*npm run auth/);
  });
});

describe("FileTokenStore", () => {
  it("writes the token file atomically with mode 0600 and locks", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cf-tokens-"));
    const store = new FileTokenStore(dir);
    expect(await store.load()).toBeNull();
    await store.withLock(() => store.save({ access_token: "a", refresh_token: "r", expires_at: 1 }));
    expect((await store.load())?.refresh_token).toBe("r");
    expect(fs.statSync(store.file).mode & 0o777).toBe(0o600);
    expect(fs.readdirSync(dir)).toEqual(["clearfacts-tokens.json"]);
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("uses a seeded refresh token only when no file exists", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cf-tokens-"));
    const store = new FileTokenStore(dir, "seed");
    expect((await store.load())?.refresh_token).toBe("seed");
    await store.save({ access_token: "a", refresh_token: "rotated", expires_at: 1 });
    expect((await store.load())?.refresh_token).toBe("rotated");
    fs.rmSync(dir, { recursive: true, force: true });
  });
});
