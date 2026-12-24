import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Server } from "node:http";
import { basicAuthHeader, configFromEnv, describeProblem, resolveBaseUrl } from "../src/client.js";
import { createApp, isAuthorized } from "../src/http.js";
import { READ_TOOL_NAMES } from "../src/tools.js";
import { callJson, connect, hal, makeFlexmail, mockFetch, problem } from "./helpers.js";

describe("config", () => {
  it("defaults to api.flexmail.eu and insists on https", () => {
    expect(resolveBaseUrl({})).toBe("https://api.flexmail.eu");
    expect(resolveBaseUrl({ FLEXMAIL_BASE_URL: "https://example.test/api/" })).toBe("https://example.test/api");
    expect(() => resolveBaseUrl({ FLEXMAIL_BASE_URL: "http://example.test" })).toThrow(/https/);
    expect(() => resolveBaseUrl({ FLEXMAIL_BASE_URL: "not a url" })).toThrow(/not a valid URL/);
  });

  it("reads env vars", () => {
    const c = configFromEnv({ FLEXMAIL_ACCOUNT_ID: " 12345 ", FLEXMAIL_PERSONAL_ACCESS_TOKEN: " t ", FLEXMAIL_ALLOW_WRITE: "1" });
    expect(c).toMatchObject({ accountId: "12345", token: "t", allowWrite: true, baseUrl: "https://api.flexmail.eu" });
  });
});

describe("FlexmailClient", () => {
  it("sends HTTP Basic auth with the account id as username and the token as password", async () => {
    const fx = mockFetch({ "GET /": hal("root"), "GET /account-contact-languages": hal("account-contact-languages") });
    const client = await connect(makeFlexmail(fx.impl));
    await callJson(client, "flexmail_get_account");
    const expected = `Basic ${Buffer.from("12345:test-personal-access-token").toString("base64")}`;
    expect(basicAuthHeader("12345", "test-personal-access-token")).toBe(expected);
    for (const r of fx.requests) {
      expect(r.headers.Authorization).toBe(expected);
      expect(r.url.origin).toBe("https://api.flexmail.eu");
      expect(r.method).toBe("GET");
    }
  });

  it("refuses every non-GET request when writing is off, before anything is sent", async () => {
    const fx = mockFetch();
    const flexmail = makeFlexmail(fx.impl);
    await expect(flexmail.request("POST", "/contacts", { body: {} })).rejects.toThrow(/FLEXMAIL_ALLOW_WRITE/);
    await expect(flexmail.request("PATCH", "/contacts/42", { body: {} })).rejects.toThrow(/Refused/);
    await expect(flexmail.request("DELETE", "/webhooks/x")).rejects.toThrow(/Refused/);
    await expect(flexmail.request("PUT", "/contacts/42", { body: {} })).rejects.toThrow(/Refused/);
    expect(fx.requests).toHaveLength(0);
  });

  it("gives a clear error when not configured, without calling Flexmail", async () => {
    const fx = mockFetch();
    const client = await connect(makeFlexmail(fx.impl, { token: "" }));
    const { isError, data } = await callJson(client, "flexmail_list_segments");
    expect(isError).toBe(true);
    expect(data.error).toMatch(/FLEXMAIL_PERSONAL_ACCESS_TOKEN is not set/);
    const noAccount = await connect(makeFlexmail(fx.impl, { accountId: "" }));
    expect((await callJson(noAccount, "flexmail_list_segments")).data.error).toMatch(/FLEXMAIL_ACCOUNT_ID is not set/);
    expect(fx.requests).toHaveLength(0);
  });

  it("reports the HTTP status and Flexmail's own message on 401 (documented problem format)", async () => {
    const fx = mockFetch({ "GET /segments": problem(401, "Unauthorized") });
    const client = await connect(makeFlexmail(fx.impl));
    const { isError, data } = await callJson(client, "flexmail_list_segments");
    expect(isError).toBe(true);
    expect(data.error).toMatch(/HTTP 401: Unauthorized\..*numeric account ID/);
  });

  it("passes on the documented 403 access error and the 429 rate limit", async () => {
    const denied = problem(
      403,
      "Access to this resource is denied",
      "You are either not permitted to access this resource or it is not included in your current plan. Read more about Flexmail's plans on our website",
    );
    const fx = mockFetch({ "GET /segments": denied, "GET /webhooks": { status: 429 } });
    const client = await connect(makeFlexmail(fx.impl));
    const a = await callJson(client, "flexmail_list_segments");
    expect(a.data.error).toMatch(/HTTP 403: Access to this resource is denied\. You are either not permitted/);
    const b = await callJson(client, "flexmail_list_webhooks");
    expect(b.isError).toBe(true);
    expect(b.data.error).toMatch(/HTTP 429.*60 requests per minute/);
  });

  it("includes validation errors and the offending query parameter (documented samples)", () => {
    const validation = {
      title: "Input validation failed",
      type: "https://api.flexmail.eu/documentation/#validation-errors",
      status: 400,
      detail: "Some optional extra details about the error",
      errors: [{ pointer: "#/0/first_name", message: "Invalid type integer, expected string", constraint: "type" }],
    };
    expect(describeProblem(400, "Bad Request", validation, "")).toBe(
      "Flexmail returned HTTP 400: Input validation failed. Some optional extra details about the error. #/0/first_name: Invalid type integer, expected string (type).",
    );
    const param = {
      title: "Invalid query parameter",
      type: "https://api.flexmail.eu/documentation/#query-parameter-error",
      status: 400,
      detail: "Limit must be a positive integer from 1 to 500",
      parameter: "limit",
    };
    expect(describeProblem(400, "Bad Request", param, "")).toMatch(/Limit must be a positive integer from 1 to 500\. query parameter "limit"\./);
    expect(describeProblem(502, "Bad Gateway", null, "<html>upstream down</html>")).toMatch(/HTTP 502: <html>upstream down<\/html>\./);
  });

  it("reports a network failure as an error, not as empty data", async () => {
    const impl = (async () => {
      throw new Error("getaddrinfo ENOTFOUND api.flexmail.eu");
    }) as unknown as typeof fetch;
    const client = await connect(makeFlexmail(impl));
    const { isError, data } = await callJson(client, "flexmail_list_sources");
    expect(isError).toBe(true);
    expect(data.error).toMatch(/Network error calling Flexmail \(GET \/sources\): getaddrinfo ENOTFOUND/);
  });

  it("never puts the token in tool output", async () => {
    const fx = mockFetch({ "GET /": hal("root"), "GET /account-contact-languages": hal("account-contact-languages") });
    const client = await connect(makeFlexmail(fx.impl));
    const res: any = await client.callTool({ name: "flexmail_get_account", arguments: {} });
    const text = JSON.stringify(res);
    expect(text).not.toContain("test-personal-access-token");
    expect(text).not.toContain(Buffer.from("12345:test-personal-access-token").toString("base64"));
  });
});

describe("HTTP auth", () => {
  const SECRET = "s3cret-s3cret-s3cret-123";
  let server: Server;
  let base: string;

  beforeAll(async () => {
    process.env.MCP_ACCESS_KEY = SECRET;
    process.env.FLEXMAIL_ACCOUNT_ID = "";
    process.env.FLEXMAIL_PERSONAL_ACCESS_TOKEN = "";
    delete process.env.FLEXMAIL_ALLOW_WRITE;
    delete process.env.FLEXMAIL_BASE_URL;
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
    expect(body.result.serverInfo.name).toBe("belgian-mcp-flexmail");
    expect((await post("/mcp", { Authorization: `Bearer ${SECRET}` })).status).toBe(200);
  });

  it("lists only the read tools over HTTP when writing is off", async () => {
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
    expect(JSON.parse(text)).toMatchObject({ ok: true, flexmail_configured: false, write_enabled: false, mcp_access_key_configured: true });
    expect(text).not.toContain(SECRET);
  });

  it("GET /mcp is 405", async () => {
    expect((await fetch(`${base}/mcp/${SECRET}`)).status).toBe(405);
  });
});
