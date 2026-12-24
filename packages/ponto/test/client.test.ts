import { describe, expect, it } from "vitest";
import { NotConfiguredError, PontoClient, errorDetail } from "../src/client.js";
import { ACC1, BASE, account, id, makeClient, paged, reply, tx } from "./fake.js";

describe("PontoClient", () => {
  it("gets a token with client credentials (Basic auth) and calls the API with it", async () => {
    const { client, calls } = makeClient({ "GET /accounts": () => ({ data: [account(ACC1)] }) });
    const res = await client.get("/accounts");
    expect(res.data[0].id).toBe(ACC1);
    expect(calls[0].url).toBe(`${BASE}/oauth2/token`);
    expect(calls[0].method).toBe("POST");
    expect(calls[0].auth).toBe(`Basic ${Buffer.from("client-id:client-secret").toString("base64")}`);
    expect(calls[0].contentType).toBe("application/x-www-form-urlencoded");
    expect(calls[0].body).toEqual({ grant_type: "client_credentials" });
    expect(calls[1].url).toBe(`${BASE}/accounts`);
    expect(calls[1].auth).toBe("Bearer token-1");
  });

  it("reuses the token until it is about to expire, then requests a new one", async () => {
    const { client, calls, advance } = makeClient({ "GET /accounts": () => ({ data: [] }) });
    await client.get("/accounts");
    await client.get("/accounts");
    expect(calls.filter((c) => c.path === "/oauth2/token")).toHaveLength(1);
    advance(1740 * 1000); // expires_in 1799 s minus the 60 s margin
    await client.get("/accounts");
    expect(calls.filter((c) => c.path === "/oauth2/token")).toHaveLength(2);
    expect(calls.at(-1)?.auth).toBe("Bearer token-2");
  });

  it("requests the token once when calls race", async () => {
    const { client, calls } = makeClient({ "GET /accounts": () => ({ data: [] }) });
    await Promise.all([client.get("/accounts"), client.get("/accounts"), client.get("/accounts")]);
    expect(calls.filter((c) => c.path === "/oauth2/token")).toHaveLength(1);
  });

  it("gets a new token once on a 401 and retries", async () => {
    const { client, calls } = makeClient({
      "GET /accounts": [() => reply(401, { errors: [{ code: "invalidAccessToken", detail: "expired" }] }), () => ({ data: [] })],
    });
    await client.get("/accounts");
    expect(calls.map((c) => c.path)).toEqual(["/oauth2/token", "/accounts", "/oauth2/token", "/accounts"]);
    expect(calls[3].auth).toBe("Bearer token-2");
  });

  it("reports rejected credentials with the HTTP status and Ponto's message", async () => {
    const { client } = makeClient({
      "POST /oauth2/token": () => reply(401, { errors: [{ code: "invalidCredentials", detail: "Your credentials are invalid." }] }),
    });
    await expect(client.get("/accounts")).rejects.toThrow("Ponto token request failed (401): invalidCredentials: Your credentials are invalid.");
  });

  it("refuses to call without credentials", async () => {
    const client = new PontoClient({ clientId: "", clientSecret: "", fetch: (async () => new Response("{}")) as typeof fetch });
    await expect(client.get("/accounts")).rejects.toBeInstanceOf(NotConfiguredError);
  });

  it("returns API errors with status, code and detail", async () => {
    const { client } = makeClient({
      [`GET /accounts/${ACC1}`]: () => reply(404, { errors: [{ code: "resourceNotFound", detail: "The requested resource was not found." }] }),
    });
    await expect(client.get(`/accounts/${ACC1}`)).rejects.toMatchObject({
      status: 404,
      message: `Ponto GET /accounts/${ACC1} failed (404): resourceNotFound: The requested resource was not found.`,
    });
  });

  it("waits and retries on 429 and on 5xx for GET", async () => {
    const { client, sleeps } = makeClient({
      "GET /accounts": [() => reply(429, undefined, { "Retry-After": "3" }), () => reply(503), () => ({ data: [] })],
    });
    await client.get("/accounts");
    expect(sleeps).toEqual([3000, 2000]);
  });

  it("never sends a POST twice after a server error", async () => {
    let n = 0;
    const { client, calls } = makeClient({
      [`POST /accounts/${ACC1}/payments`]: () => {
        n++;
        return reply(500, { errors: [{ code: "internalServerError", detail: "boom" }] });
      },
    });
    await expect(client.request("POST", `/accounts/${ACC1}/payments`, { body: { data: {} } })).rejects.toThrow(/failed \(500\): internalServerError: boom/);
    expect(n).toBe(1);
    expect(calls.at(-1)?.contentType).toBe("application/json");
  });

  it("pages with page[limit] and the page[after] cursor from links.next", async () => {
    const rows = Array.from({ length: 250 }, (_, i) => tx(i, ACC1, "2026-11-01", 1));
    const path = `/accounts/${ACC1}/transactions`;
    const { client, calls } = makeClient({ [`GET ${path}`]: paged(path, rows) });
    const all = await client.list(path, 1000);
    expect(all.items).toHaveLength(250);
    expect(all.truncated).toBe(false);
    const pages = calls.filter((c) => c.path === path);
    expect(pages.map((c) => c.query["page[limit]"])).toEqual(["100", "100", "100"]);
    expect(pages.map((c) => c.query["page[after]"])).toEqual([undefined, id(1099), id(1199)]);

    const some = await client.list(path, 120);
    expect(some.items).toHaveLength(120);
    expect(some.truncated).toBe(true);
  });

  it("formats error bodies", () => {
    expect(errorDetail('{"errors":[{"code":"a","detail":"b"},{"code":"c"}]}')).toBe("a: b; c");
    expect(errorDetail('{"error":"invalid_client","error_description":"nope"}')).toBe("invalid_client: nope");
    expect(errorDetail("")).toBe("(empty response body)");
  });
});
