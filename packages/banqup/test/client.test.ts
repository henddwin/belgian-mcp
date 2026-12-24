import { describe, expect, it } from "vitest";
import { BanqupClient, describeError, jwtExpiry } from "../src/client.js";
import { HOST, NOW, SPACE, TOKEN_PATH, fakeApi, fixture, jwt, makeClient, paged, reply } from "./fake.js";

describe("authentication (client credentials)", () => {
  it("posts form-encoded credentials to /oauth2/client_credential/gettoken and reuses the token", async () => {
    const { client, calls } = makeClient({ "GET /workspace/space/v2/spaces": () => fixture("spaces") });
    await client.get("/workspace/space/v2/spaces");
    await client.get("/workspace/space/v2/spaces");
    const tokenCalls = calls.filter((c) => c.path === TOKEN_PATH);
    expect(tokenCalls).toHaveLength(1);
    expect(tokenCalls[0].url).toBe(`https://${HOST}${TOKEN_PATH}`);
    expect(tokenCalls[0].method).toBe("POST");
    expect(tokenCalls[0].contentType).toBe("application/x-www-form-urlencoded");
    expect(tokenCalls[0].body).toEqual({ grant_type: "client_credentials", client_id: "client-id", client_secret: "client-secret" });
    expect(calls[1].auth).toMatch(/^Bearer ey/);
    expect(calls[2].auth).toBe(calls[1].auth);
  });

  it("asks for a new token once the JWT is about to expire", async () => {
    let now = NOW;
    const api = fakeApi({ "GET /x": () => ({}) });
    const client = new BanqupClient({ clientId: "a", clientSecret: "b", fetch: api.fetch, now: () => now });
    await client.get("/x");
    now += 4 * 60_000; // inside the 5 minute lifetime
    await client.get("/x");
    expect(api.calls.filter((c) => c.path === TOKEN_PATH)).toHaveLength(1);
    now += 45_000; // 15 seconds before expiry: inside the 30 second renewal margin
    await client.get("/x");
    expect(api.calls.filter((c) => c.path === TOKEN_PATH)).toHaveLength(2);
  });

  it("uses expires_in when the token is not a JWT", async () => {
    let now = NOW;
    const api = fakeApi({
      [`POST ${TOKEN_PATH}`]: () => ({ access_token: "opaque", token_type: "Bearer", expires_in: 3600 }),
      "GET /x": () => ({}),
    });
    const client = new BanqupClient({ clientId: "a", clientSecret: "b", fetch: api.fetch, now: () => now });
    await client.get("/x");
    now += 50 * 60_000;
    await client.get("/x");
    expect(api.calls.filter((c) => c.path === TOKEN_PATH)).toHaveLength(1);
  });

  it("refreshes the token once after a 401 and repeats the call", async () => {
    const { client, calls } = makeClient({
      "GET /x": [() => reply(401, { status: 401, error: "UNAUTHENTICATED", title: "Authentication Required" }), () => ({ ok: true })],
    });
    expect(await client.get("/x")).toEqual({ ok: true });
    expect(calls.filter((c) => c.path === TOKEN_PATH)).toHaveLength(2);
  });

  it("fails clearly without credentials and when the token request is rejected", async () => {
    const api = fakeApi({});
    await expect(new BanqupClient({ clientId: "", clientSecret: "", fetch: api.fetch }).get("/x")).rejects.toThrow(/BANQUP_CLIENT_ID/);
    const bad = makeClient({ [`POST ${TOKEN_PATH}`]: () => reply(401, { error: "invalid_client", error_description: "Client authentication failed" }) });
    await expect(bad.client.get("/x")).rejects.toThrow(/token request failed \(401\).*invalid_client.*Client authentication failed/);
  });

  it("reads the exp claim of a JWT", () => {
    expect(jwtExpiry(jwt(1_800_000_000))).toBe(1_800_000_000_000);
    expect(jwtExpiry("opaque-token")).toBeUndefined();
  });
});

describe("requests", () => {
  it("targets the configured host and rejects a malformed one", async () => {
    const { client, apiCalls } = makeClient({ "GET /x": () => ({}) }, { host: "https://api.uat.btx.eu.banqup.com/" });
    await client.get("/x", { "issueDate[gte]": "2026-01-01", include: ["lines", "connections"], empty: undefined });
    const call = apiCalls()[0];
    expect(call.url.startsWith("https://api.uat.btx.eu.banqup.com/x?")).toBe(true);
    expect(call.query.get("issueDate[gte]")).toBe("2026-01-01");
    expect(call.query.get("include")).toBe("lines,connections");
    expect(call.query.has("empty")).toBe(false);
    expect(() => new BanqupClient({ clientId: "a", clientSecret: "b", host: "evil.example/path?x" })).toThrow(/BANQUP_API_HOST/);
  });

  it("reports the HTTP status and Banqup's problem detail", async () => {
    const { client } = makeClient({
      "GET /x": () =>
        reply(403, { status: 403, error: "PERMISSION_DENIED", requestId: "a78150d2", title: "Forbidden", detail: "Access to the requested resource was denied." }),
    });
    await expect(client.get("/x")).rejects.toThrow(
      /Banqup GET \/x failed \(403\): PERMISSION_DENIED: Forbidden: Access to the requested resource was denied\. \(requestId a78150d2\).*External applications/,
    );
    expect(describeError("<html>gateway</html>")).toBe("<html>gateway</html>");
    expect(describeError("")).toBe("empty response body");
  });

  it("waits and retries on 429", async () => {
    const { client, sleeps } = makeClient({
      "GET /x": [() => reply(429, { status: 429, error: "RESOURCE_EXHAUSTED" }, { "Retry-After": "2" }), () => ({ ok: 1 })],
    });
    expect(await client.get("/x")).toEqual({ ok: 1 });
    expect(sleeps).toEqual([2000]);
  });

  it("returns the 429 with Banqup's message once the retries are used up", async () => {
    const limited = () =>
      reply(429, { status: 429, error: "RESOURCE_EXHAUSTED", title: "Rate Limit Exceeded", detail: "You have exceeded the allowed number of requests." });
    const { client, apiCalls } = makeClient({ "POST /send": limited });
    await expect(client.request("POST", "/send")).rejects.toThrow(/failed \(429\): RESOURCE_EXHAUSTED: Rate Limit Exceeded/);
    // a 429 means the request was not processed, so even an action is tried again (maxRetries + 1 calls)
    expect(apiCalls().length).toBeGreaterThan(1);
  });

  it("retries a GET on 5xx but never repeats an action", async () => {
    const read = makeClient({ "GET /x": [() => reply(503, { error: "UNAVAILABLE" }), () => ({ ok: 1 })] });
    expect(await read.client.get("/x")).toEqual({ ok: 1 });
    const act = makeClient({ "POST /send": () => reply(503, { status: 503, error: "UNAVAILABLE", title: "Service Unavailable" }) });
    await expect(act.client.request("POST", "/send")).rejects.toThrow(/failed \(503\)/);
    expect(act.apiCalls()).toHaveLength(1);
    expect(act.sleeps).toEqual([]);
  });

  it("returns undefined for 202 and 204 without a body", async () => {
    const { client } = makeClient({ "POST /a": () => reply(202), "GET /b": () => undefined });
    expect(await client.request("POST", "/a")).toBeUndefined();
    expect(await client.get("/b")).toBeUndefined();
  });
});

describe("pagination", () => {
  const rows = Array.from({ length: 450 }, (_, i) => ({ id: i }));
  const path = `/documents/core/transaction/v2/spaces/${SPACE}/documents`;

  it("walks zero-based pages of 200 until the end", async () => {
    const { client, apiCalls } = makeClient({ [`GET ${path}`]: paged("documents", rows) });
    const res = await client.list(path, "documents", {}, 1000);
    expect(res.items).toHaveLength(450);
    expect(res.truncated).toBe(false);
    expect(res.total).toBe(450);
    expect(apiCalls().map((c) => [c.query.get("page"), c.query.get("pageSize")])).toEqual([
      ["0", "200"],
      ["1", "200"],
      ["2", "200"],
    ]);
    expect(apiCalls()[0].query.get("includeTotalElements")).toBe("true");
  });

  it("stops at max and says there is more", async () => {
    const { client, apiCalls } = makeClient({ [`GET ${path}`]: paged("documents", rows) });
    const res = await client.list(path, "documents", {}, 50);
    expect(res.items).toHaveLength(50);
    expect(res.truncated).toBe(true);
    expect(res.total).toBe(450);
    expect(apiCalls()).toHaveLength(1);
  });

  it("refuses an answer whose list is not a list", async () => {
    const { client } = makeClient({ [`GET ${path}`]: () => ({ documents: "nope" }) });
    await expect(client.list(path, "documents")).rejects.toThrow(/not a list/);
  });
});
