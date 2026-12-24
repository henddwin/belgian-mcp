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
      expect(text).toContain("officient_list_absences");
      expect(text).not.toContain("officient_add_person");
    }
  });

  it("protects the browser login with the key and redirects to the documented authorize URL", async () => {
    expect((await fetch(`${base}/auth/nope`, { redirect: "manual" })).status).toBe(401);
    const res = await fetch(`${base}/auth/${KEY}`, { redirect: "manual" });
    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toMatch(/^https:\/\/app\.officient\.io\/authorize\?client_id=client-id&state=[0-9a-f]{32}$/);
  });
});
