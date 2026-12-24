import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApp } from "../src/http.js";
import { makeClient } from "./fake.js";

const KEY = "test-access-key-0123456789";

describe("HTTP mode", () => {
  it("refuses to start without MCP_ACCESS_KEY", () => {
    const { client } = makeClient({});
    expect(() => buildApp({ accessKey: "", client, allowWrite: false })).toThrow(/MCP_ACCESS_KEY/);
    expect(() => buildApp({ accessKey: "short", client, allowWrite: false })).toThrow(/MCP_ACCESS_KEY/);
  });

  let base = "";
  let close: () => void = () => undefined;
  beforeAll(async () => {
    const { client } = makeClient({});
    const app = buildApp({ accessKey: KEY, client, allowWrite: false });
    const server = app.listen(0, "127.0.0.1");
    await new Promise((r) => server.once("listening", r));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    close = () => server.close();
  });
  afterAll(() => close());

  const list = (url: string, headers: Record<string, string> = {}) =>
    fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream", ...headers },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }),
    });

  it("rejects requests without the key", async () => {
    expect((await list(`${base}/mcp`)).status).toBe(401);
    expect((await list(`${base}/mcp`, { Authorization: "Bearer wrong-key-wrong-key-xx" })).status).toBe(401);
    expect((await list(`${base}/mcp/not-the-key`)).status).toBe(401);
  });

  it("serves tools/list with a bearer token or /mcp/<key>", async () => {
    for (const res of [await list(`${base}/mcp`, { Authorization: `Bearer ${KEY}` }), await list(`${base}/mcp/${KEY}`)]) {
      expect(res.status).toBe(200);
      const text = await res.text();
      expect(text).toContain("banqup_list_open_receivables");
      expect(text).not.toContain("banqup_send_document");
    }
  });

  it("answers GET /mcp with 405 and reports health", async () => {
    expect((await fetch(`${base}/mcp`)).status).toBe(405);
    expect(await (await fetch(`${base}/health`)).json()).toEqual({ ok: true, write_tools: false });
  });
});
