import { afterAll, beforeAll, describe, expect, it } from "vitest";
import crypto from "node:crypto";
import type { Server } from "node:http";
import {
  buildAuthorizationHeader,
  buildStringToSign,
  configFromEnv,
  resolveBaseUrl,
  urlEncodeForSignature,
} from "../src/client.js";
import { createApp, isAuthorized } from "../src/http.js";
import { READ_TOOL_NAMES } from "../src/tools.js";
import { API_KEY, API_SECRET, RESPONSES, callJson, connect, makeCombell, mockFetch, pagedRoute } from "./helpers.js";

describe("config", () => {
  it("defaults to api.combell.com and accepts only an https origin", () => {
    expect(resolveBaseUrl({})).toBe("https://api.combell.com");
    expect(resolveBaseUrl({ COMBELL_BASE_URL: "https://example.test/" })).toBe("https://example.test");
    expect(() => resolveBaseUrl({ COMBELL_BASE_URL: "http://api.combell.com" })).toThrow(/https/);
    expect(() => resolveBaseUrl({ COMBELL_BASE_URL: "https://api.combell.com/v2" })).toThrow(/scheme and host only/);
  });

  it("reads env vars", () => {
    const c = configFromEnv({ COMBELL_API_KEY: " k ", COMBELL_API_SECRET: " s ", COMBELL_CACHE_SECONDS: "0" });
    expect(c).toMatchObject({ apiKey: "k", apiSecret: "s", cacheSeconds: 0, allowWrite: false });
    expect(configFromEnv({}).cacheSeconds).toBe(60);
  });
});

describe("HMAC signing (Combell documentation, chapter Authentication)", () => {
  // The illustration in the documentation shows this exact input string for
  // GET /v2/domains?skip=0&take=10, timestamp 1552551225, nonce Yc8oMxwLKF.
  const DOCUMENTED_INPUT = "a91e15436258495781e247f73172a388get%2Fv2%2Fdomains%3Fskip%3D0%26take%3D101552551225Yc8oMxwLKF";
  const sample = { apiKey: API_KEY, method: "GET", pathAndQuery: "/v2/domains?skip=0&take=10", timestamp: 1552551225, nonce: "Yc8oMxwLKF" };

  it("builds the documented string to sign", () => {
    expect(buildStringToSign(sample)).toBe(DOCUMENTED_INPUT);
  });

  it("builds the header as hmac key:signature:nonce:timestamp with a base64 HMAC-SHA256", () => {
    const header = buildAuthorizationHeader({ ...sample, apiSecret: API_SECRET });
    const expected = crypto.createHmac("sha256", API_SECRET).update(DOCUMENTED_INPUT).digest("base64");
    expect(header).toBe(`hmac ${API_KEY}:${expected}:Yc8oMxwLKF:1552551225`);
  });

  it("lowercases method and path, uppercases percent codes, appends base64(md5(body)) only when there is a body", () => {
    const body = JSON.stringify({ type: "TXT", content: "hello" });
    const s = buildStringToSign({ apiKey: "k", method: "POST", pathAndQuery: "/v2/dns/Example.BE/records", timestamp: 1, nonce: "n", body });
    const md5 = crypto.createHash("md5").update(body).digest("base64");
    expect(s).toBe(`kpost%2Fv2%2Fdns%2Fexample.be%2Frecords1n${md5}`);
    expect(buildStringToSign({ apiKey: "k", method: "DELETE", pathAndQuery: "/v2/x", timestamp: 1, nonce: "n", body: "" })).toBe("kdelete%2Fv2%2Fx1n");
    expect(urlEncodeForSignature("/a b@c+d~e")).toBe("%2Fa+b%40c%2Bd%7Ee");
  });

  it("signs the decoded path while the URL itself is percent-encoded", async () => {
    const fx = mockFetch({ "GET /v2/mailboxes/jan+test@example.be": { body: RESPONSES.mailbox } });
    const combell = makeCombell(fx.impl, { now: () => 1700000000, nonce: () => "abc123" });
    await combell.get("/mailboxes/jan+test@example.be");
    const req = fx.requests[0];
    expect(req.url).toBe("https://api.combell.com/v2/mailboxes/jan%2Btest%40example.be");
    const input = `${API_KEY}get%2Fv2%2Fmailboxes%2Fjan%2Btest%40example.be1700000000abc123`;
    const sig = crypto.createHmac("sha256", API_SECRET).update(input).digest("base64");
    expect(req.headers.Authorization).toBe(`hmac ${API_KEY}:${sig}:abc123:1700000000`);
    expect(req.headers["Content-Type"]).toBeUndefined();
  });

  it("uses a fresh nonce for every request", async () => {
    const fx = mockFetch({ "GET /v2/servicepacks": { body: RESPONSES.servicepacks } });
    const combell = makeCombell(fx.impl);
    await combell.get("/servicepacks");
    await combell.get("/servicepacks");
    const nonces = fx.requests.map((r) => r.headers.Authorization.split(":")[2]);
    expect(nonces[0]).not.toBe(nonces[1]);
    expect(nonces[0]).toMatch(/^[0-9a-f]{24}$/);
  });
});

describe("CombellClient", () => {
  it("refuses anything but GET when writes are off, before any request", async () => {
    const fx = mockFetch();
    const combell = makeCombell(fx.impl);
    await expect(combell.request("DELETE", "/dns/example.be/records/5001")).rejects.toThrow(/COMBELL_ALLOW_WRITE is not 1/);
    await expect(combell.request("POST", "/domains/registrations", { body: {} })).rejects.toThrow(/COMBELL_ALLOW_WRITE/);
    await expect(combell.request("PUT", "/mailboxes/a@example.be/password", { body: {} })).rejects.toThrow(/COMBELL_ALLOW_WRITE/);
    expect(fx.requests).toHaveLength(0);
  });

  it("rejects values that could change the signed path", async () => {
    const fx = mockFetch();
    const client = await connect(makeCombell(fx.impl));
    for (const bad of ["example.be/../accounts", "example.be?x=1", "exa mple.be", "münchen.be"]) {
      const { isError, data } = await callJson(client, "combell_get_domain", { domainName: bad });
      expect(isError).toBe(true);
      expect(data.error).toMatch(/Invalid domain name/);
    }
    expect(fx.requests).toHaveLength(0);
  });

  it("gives a clear error when not configured, without calling Combell", async () => {
    const fx = mockFetch();
    const client = await connect(makeCombell(fx.impl, { apiSecret: "" }));
    const { isError, data } = await callJson(client, "combell_list_servicepacks");
    expect(isError).toBe(true);
    expect(data.error).toMatch(/set COMBELL_API_KEY and COMBELL_API_SECRET/);
    expect(fx.requests).toHaveLength(0);
  });

  it("caches identical GETs when caching is on", async () => {
    const fx = mockFetch({ "GET /v2/domains": pagedRoute(RESPONSES.domains) });
    const client = await connect(makeCombell(fx.impl, { cacheSeconds: 60 }));
    await callJson(client, "combell_list_domains");
    await callJson(client, "combell_list_domains", { willRenew: false }); // same API call, filtered locally
    expect(fx.requests).toHaveLength(1);
  });

  it("follows skip and take until X-Paging-TotalResults, even when Combell returns fewer than asked", async () => {
    const many = Array.from({ length: 130 }, (_, i) => ({ domain_name: `d${i}.be`, expiration_date: "2028-01-01T00:00:00Z", will_renew: true }));
    const fx = mockFetch({ "GET /v2/domains": pagedRoute(many, 50) });
    const all = await makeCombell(fx.impl).getAll("/domains");
    expect(all).toHaveLength(130);
    expect(fx.requests.map((r) => r.query)).toEqual([
      { skip: "0", take: "100" },
      { skip: "50", take: "100" },
      { skip: "100", take: "100" },
    ]);
  });

  it("fails instead of returning a partial list when a collection is too large", async () => {
    const many = Array.from({ length: 30 }, (_, i) => ({ domain_name: `d${i}.be` }));
    const fx = mockFetch({ "GET /v2/domains": pagedRoute(many, 10) });
    await expect(makeCombell(fx.impl).getAll("/domains", {}, 20)).rejects.toThrow(/More than 20 items/);
  });

  it("reports the HTTP status and Combell's validation errors", async () => {
    const fx = mockFetch({ "GET /v2/dns/example.be/records": { status: 400, body: RESPONSES.badRequest } });
    const client = await connect(makeCombell(fx.impl));
    const { isError, data } = await callJson(client, "combell_list_dns_records", { domainName: "example.be" });
    expect(isError).toBe(true);
    expect(data.error).toMatch(/HTTP 400 for GET \/v2\/dns\/example\.be\/records\?skip=0&take=100: dns_invalid_ttl: The ttl for the record is invalid\./);
  });

  it("explains a non-whitelisted IP address (documented error code)", async () => {
    const fx = mockFetch({
      "GET /v2/servicepacks": { status: 401, body: { error_code: "ip_address_not_whitelisted", error_text: "Your IP address has not been whitelisted." } },
    });
    const client = await connect(makeCombell(fx.impl));
    const { isError, data } = await callJson(client, "combell_list_servicepacks");
    expect(isError).toBe(true);
    expect(data.error).toMatch(/HTTP 401.*ip_address_not_whitelisted.*IP whitelist in the Combell control panel/);
  });

  it("reports a 401 with an empty body", async () => {
    const fx = mockFetch({ "GET /v2/servicepacks": { status: 401 } });
    const client = await connect(makeCombell(fx.impl));
    const { data } = await callJson(client, "combell_list_servicepacks");
    expect(data.error).toMatch(/HTTP 401 for GET \/v2\/servicepacks.*Check COMBELL_API_KEY/);
  });

  it("reports the rate limit with Retry-After and does not retry by itself", async () => {
    const fx = mockFetch({
      "GET /v2/servicepacks": { status: 429, headers: { "Retry-After": "42", "X-RateLimit-Limit": "100", "X-RateLimit-Remaining": "0", "X-RateLimit-Reset": "42" } },
    });
    const combell = makeCombell(fx.impl);
    const client = await connect(combell);
    const { isError, data } = await callJson(client, "combell_list_servicepacks");
    expect(isError).toBe(true);
    expect(data.error).toMatch(/HTTP 429.*retry after 42 seconds/);
    expect(combell.lastRateLimit).toMatchObject({ limit: 100, remaining: 0, resetSeconds: 42 });
    expect(fx.requests).toHaveLength(1);
  });

  it("never puts the key or the secret in tool output", async () => {
    const fx = mockFetch({ "GET /v2/servicepacks": { status: 401 } });
    const client = await connect(makeCombell(fx.impl));
    const bad: any = await client.callTool({ name: "combell_list_servicepacks", arguments: {} });
    expect(JSON.stringify(bad)).not.toContain(API_KEY);
    expect(JSON.stringify(bad)).not.toContain(API_SECRET);
  });
});

describe("HTTP auth", () => {
  const SECRET = "s3cret-s3cret-s3cret-123";
  let server: Server;
  let base: string;

  beforeAll(async () => {
    process.env.MCP_ACCESS_KEY = SECRET;
    process.env.COMBELL_API_KEY = "";
    process.env.COMBELL_API_SECRET = "";
    delete process.env.COMBELL_ALLOW_WRITE;
    delete process.env.COMBELL_BASE_URL;
    server = createApp().listen(0);
    await new Promise((r) => server.once("listening", r));
    const addr = server.address() as { port: number };
    base = `http://127.0.0.1:${addr.port}`;
  });
  afterAll(() => server.close());

  const init = {
    jsonrpc: "2.0",
    id: 1,
    method: "initialize",
    params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "t", version: "1" } },
  };
  const post = (path: string, headers: Record<string, string> = {}) =>
    fetch(base + path, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream", ...headers },
      body: JSON.stringify(init),
    });

  it("isAuthorized fails closed", () => {
    expect(isAuthorized("", undefined, "")).toBe(false);
    expect(isAuthorized("short", undefined, "short")).toBe(false);
    expect(isAuthorized(SECRET, `Bearer ${SECRET}`, undefined)).toBe(true);
    expect(isAuthorized(SECRET, undefined, SECRET)).toBe(true);
    expect(isAuthorized(SECRET, "Bearer nope", "nope")).toBe(false);
  });

  it("rejects requests without the secret", async () => {
    expect((await post("/mcp")).status).toBe(401);
    expect((await post("/mcp/wrong-key-wrong-key")).status).toBe(401);
  });

  it("accepts the secret in the path (claude.ai connector) and as Bearer", async () => {
    const a = await post(`/mcp/${SECRET}`);
    expect(a.status).toBe(200);
    const body = await a.json();
    expect(body.result.serverInfo.name).toBe("belgian-mcp-combell");
    expect((await post("/mcp", { Authorization: `Bearer ${SECRET}` })).status).toBe(200);
  });

  it("lists only the read tools over HTTP by default", async () => {
    const res = await fetch(`${base}/mcp/${SECRET}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/list", params: {} }),
    });
    const body = await res.json();
    expect(body.result.tools.map((t: { name: string }) => t.name).sort()).toEqual([...READ_TOOL_NAMES].sort());
  });

  it("health does not leak secrets", async () => {
    const res = await fetch(`${base}/health`);
    const text = await res.text();
    expect(JSON.parse(text)).toMatchObject({ ok: true, combell_configured: false, write_enabled: false, mcp_access_key_configured: true });
    expect(text).not.toContain(SECRET);
  });

  it("GET /mcp is 405", async () => {
    expect((await fetch(`${base}/mcp/${SECRET}`)).status).toBe(405);
  });
});
