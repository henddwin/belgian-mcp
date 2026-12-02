import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Server } from "node:http";
import { YukiClient, configFromEnv, resolveBaseUrl } from "../src/client.js";
import { createApp, isAuthorized } from "../src/http.js";
import { callJson, connect, makeYuki, mockFetch } from "./helpers.js";

describe("config", () => {
  it("defaults to the Belgian host", () => {
    expect(resolveBaseUrl({})).toBe("https://api.yukiworks.be/ws/");
    expect(resolveBaseUrl({ YUKI_REGION: "NL" })).toBe("https://api.yukiworks.nl/ws/");
    expect(resolveBaseUrl({ YUKI_BASE_URL: "https://example.test/ws" })).toBe("https://example.test/ws/");
    expect(() => resolveBaseUrl({ YUKI_REGION: "fr" })).toThrow(/Unknown YUKI_REGION/);
  });

  it("reads env vars", () => {
    const c = configFromEnv({ YUKI_ACCESS_KEY: " k ", YUKI_ADMINISTRATION_ID: "a", YUKI_CACHE_SECONDS: "0" });
    expect(c).toMatchObject({ accessKey: "k", administrationId: "a", cacheSeconds: 0 });
  });
});

describe("YukiClient", () => {
  it("refuses methods outside the read-only allowlist", async () => {
    const fx = mockFetch();
    const yuki = makeYuki(fx.impl);
    await expect(yuki.call("Accounting.asmx", "ProcessJournal", { xmlDoc: "<x/>" })).rejects.toThrow(/read-only allowlist/);
    await expect(yuki.soap("Contact.asmx", "UpdateContact", {})).rejects.toThrow(/read-only allowlist/);
    await expect(yuki.soap("Archive.asmx", "UploadDocument", {})).rejects.toThrow(/read-only allowlist/);
    expect(fx.requests).toHaveLength(0);
  });

  it("authenticates once and reuses the session", async () => {
    const fx = mockFetch();
    const client = await connect(makeYuki(fx.impl));
    await callJson(client, "yuki_get_net_revenue", { startDate: "2026-01-01", endDate: "2026-01-31" });
    await callJson(client, "yuki_get_net_revenue", { startDate: "2026-02-01", endDate: "2026-02-28" });
    expect(fx.requests.map((r) => r.method)).toEqual(["Authenticate", "NetRevenue", "NetRevenue"]);
    expect(fx.requests[0].body).toContain("<accessKey>test-access-key</accessKey>");
    expect(fx.requests[0].url).toBe("https://api.yukiworks.be/ws/Accounting.asmx");
    expect(fx.requests[0].soapAction).toBe("http://www.theyukicompany.com/Authenticate");
  });

  it("caches identical calls when caching is on", async () => {
    const fx = mockFetch();
    const client = await connect(makeYuki(fx.impl, { cacheSeconds: 60 }));
    await callJson(client, "yuki_list_open_receivables");
    await callJson(client, "yuki_list_open_receivables", { overdueOnly: true }); // same SOAP call, filtered locally
    expect(fx.requests.filter((r) => r.method === "OutstandingDebtorItems")).toHaveLength(1);
  });

  it("re-authenticates once when the session expired", async () => {
    const fx = mockFetch({ NetRevenue: (_b, n) => (n === 1 ? "recorded-fault-invalid-session" : "NetRevenue") });
    const client = await connect(makeYuki(fx.impl));
    const { isError, data } = await callJson(client, "yuki_get_net_revenue", { startDate: "2026-01-01", endDate: "2026-01-31" });
    expect(isError).toBe(false);
    expect(data.netRevenue).toBe(1868.36);
    expect(fx.requests.map((r) => r.method)).toEqual(["Authenticate", "NetRevenue", "Authenticate", "NetRevenue"]);
  });

  it("explains an invalid access key (real fault text from api.yukiworks.be)", async () => {
    const fx = mockFetch({ Authenticate: "recorded-fault-invalid-access-key" });
    const client = await connect(makeYuki(fx.impl));
    const { isError, data } = await callJson(client, "yuki_get_administration");
    expect(isError).toBe(true);
    expect(data.error).toMatch(/Invalid access key.*webservices are ticked/);
  });

  it("explains the wrong-region fault", async () => {
    const fx = mockFetch({ OutstandingDebtorItems: "synthetic-fault-database" });
    const client = await connect(makeYuki(fx.impl));
    const { isError, data } = await callJson(client, "yuki_list_open_receivables");
    expect(isError).toBe(true);
    expect(data.error).toMatch(/no active database.*YUKI_REGION=be/);
  });

  it("gives a clear error when not configured, without calling Yuki", async () => {
    const fx = mockFetch();
    const client = await connect(makeYuki(fx.impl, { accessKey: "" }));
    const { isError, data } = await callJson(client, "yuki_list_open_payables");
    expect(isError).toBe(true);
    expect(data.error).toMatch(/YUKI_ACCESS_KEY is not set/);
    expect(fx.requests).toHaveLength(0);
  });

  it("never puts the access key in tool output", async () => {
    const fx = mockFetch();
    const client = await connect(makeYuki(fx.impl));
    const res: any = await client.callTool({ name: "yuki_get_administration", arguments: {} });
    expect(JSON.stringify(res)).not.toContain("test-access-key");
  });
});

describe("HTTP auth", () => {
  const SECRET = "s3cret-s3cret-s3cret-123";
  let server: Server;
  let base: string;

  beforeAll(async () => {
    process.env.MCP_ACCESS_KEY = SECRET;
    process.env.YUKI_ACCESS_KEY = "";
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
    expect(body.result.serverInfo.name).toBe("belgian-mcp-yuki");
    expect((await post("/mcp", { Authorization: `Bearer ${SECRET}` })).status).toBe(200);
  });

  it("lists tools over HTTP", async () => {
    const res = await fetch(`${base}/mcp/${SECRET}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/list", params: {} }),
    });
    const body = await res.json();
    expect(body.result.tools).toHaveLength(14);
  });

  it("health does not leak secrets", async () => {
    const res = await fetch(`${base}/health`);
    const text = await res.text();
    expect(JSON.parse(text)).toMatchObject({ ok: true, yuki_configured: false, mcp_access_key_configured: true });
    expect(text).not.toContain(SECRET);
  });

  it("GET /mcp is 405", async () => {
    expect((await fetch(`${base}/mcp/${SECRET}`)).status).toBe(405);
  });
});

// Keep the type import used so `tsc` on tests stays happy if enabled later.
export type _Unused = YukiClient;
