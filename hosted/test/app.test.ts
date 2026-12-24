import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from "vitest";
import type { AddressInfo } from "node:net";
import type { Server as HttpServer } from "node:http";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { Env, HostedModule, HostedOptions } from "../src/contract.js";

const seen: { slug: string; env: Env; opts: HostedOptions }[] = [];

function fakeModule(slug: string, kind: "public" | "account", extra: Partial<HostedModule["HOSTED"]> = {}): HostedModule {
  return {
    HOSTED: { slug, kind, hostable: true, credentialVars: [`${slug.toUpperCase()}_KEY`], ...extra },
    createHostedServer(env, opts) {
      seen.push({ slug, env, opts });
      const s = new McpServer({ name: slug, version: "0" });
      s.registerTool(`${slug}_whoami`, { description: "echo", inputSchema: { x: z.string().optional() } }, async () => ({
        content: [{ type: "text", text: `${slug}:${env[`${slug.toUpperCase()}_KEY`] ?? "none"}` }],
      }));
      return s;
    },
  };
}

vi.mock("../src/registry.js", () => ({
  MODULES: {
    belgium: fakeModule("belgium", "public", { credentialVars: [] }),
    acme: fakeModule("acme", "account", { requiredAnyOf: [["ACME_KEY"]] }),
    beta: fakeModule("beta", "account", { requiredAnyOf: [["BETA_KEY"]] }),
    opendata: fakeModule("opendata", "public", { credentialVars: ["OPENDATA_KEY"], hostVars: ["OPENDATA_KEY"] }),
    local: fakeModule("local", "public", { hostable: false, notHostableReason: "needs local data files" }),
  },
}));

const { createApp, headerFor } = await import("../src/app.js");
const { hashKey } = await import("../src/clients.js");

const CLIENT_KEY = "k".repeat(40);
let http: HttpServer;
let base: string;

beforeAll(async () => {
  process.env.OPENDATA_KEY = "vandam-free-key";
  process.env.VANDAM_CLIENTS = JSON.stringify([
    { name: "greenway", key_sha256: hashKey(CLIENT_KEY), providers: { acme: { ACME_KEY: "greenway-acme" }, beta: { BETA_KEY: "greenway-beta" } } },
  ]);
  http = createApp().listen(0);
  base = `http://127.0.0.1:${(http.address() as AddressInfo).port}`;
});
afterAll(() => http.close());
beforeEach(() => (seen.length = 0));

async function rpc(path: string, method: string, params: unknown = {}, headers: Record<string, string> = {}) {
  const res = await fetch(base + path, {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json, text/event-stream", ...headers },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  return { status: res.status, body: (await res.json()) as any };
}

describe("hosted app", () => {
  it("maps variables to header names", () => {
    expect(headerFor("YUKI_ACCESS_KEY")).toBe("x-yuki-access-key");
  });

  it("refuses an account server without the caller's credentials, naming the headers", async () => {
    const r = await rpc("/acme/mcp", "tools/list");
    expect(r.status).toBe(401);
    expect(r.body.error.message).toContain("x-acme-key");
  });

  it("passes only the caller's allowlisted headers, with writes off", async () => {
    const r = await rpc("/acme/mcp", "tools/call", { name: "acme_whoami", arguments: {} }, { "x-acme-key": "alice", "x-other": "nope" });
    expect(r.body.result.content[0].text).toBe("acme:alice");
    expect(seen[0].env).toEqual({ ACME_KEY: "alice" });
    expect(seen[0].opts.allowWrite).toBe(false);
  });

  it("builds a fresh server per request, so two callers never share credentials", async () => {
    const a = await rpc("/acme/mcp", "tools/call", { name: "acme_whoami", arguments: {} }, { "x-acme-key": "alice" });
    const b = await rpc("/acme/mcp", "tools/call", { name: "acme_whoami", arguments: {} }, { "x-acme-key": "bob" });
    expect([a.body.result.content[0].text, b.body.result.content[0].text]).toEqual(["acme:alice", "acme:bob"]);
    expect(seen).toHaveLength(2);
  });

  it("fills host keys for public data", async () => {
    const r = await rpc("/opendata/mcp", "tools/call", { name: "opendata_whoami", arguments: {} });
    expect(r.body.result.content[0].text).toBe("opendata:vandam-free-key");
  });

  it("serves the belgium core at /mcp without credentials", async () => {
    const r = await rpc("/mcp", "tools/list");
    expect(r.body.result.tools.map((t: any) => t.name)).toEqual(["belgium_whoami"]);
  });

  it("answers 501 with the reason for servers that cannot be hosted", async () => {
    const r = await rpc("/local/mcp", "tools/list");
    expect(r.status).toBe(501);
    expect(r.body.error.message).toContain("needs local data files");
  });

  it("answers 404 for unknown servers", async () => {
    expect((await rpc("/nope/mcp", "tools/list")).status).toBe(404);
  });

  it("rejects an unknown client key", async () => {
    expect((await rpc(`/c/${"x".repeat(40)}/mcp`, "tools/list")).status).toBe(401);
  });

  it("puts all of a client's providers behind one URL and routes calls", async () => {
    const list = await rpc(`/c/${CLIENT_KEY}/mcp`, "tools/list");
    expect(list.body.result.tools.map((t: any) => t.name).sort()).toEqual(["acme_whoami", "belgium_whoami", "beta_whoami"]);
    const call = await rpc(`/c/${CLIENT_KEY}/mcp`, "tools/call", { name: "beta_whoami", arguments: {} });
    expect(call.body.result.content[0].text).toBe("beta:greenway-beta");
  });

  it("serves one provider of a client", async () => {
    const r = await rpc(`/c/${CLIENT_KEY}/acme/mcp`, "tools/call", { name: "acme_whoami", arguments: {} });
    expect(r.body.result.content[0].text).toBe("acme:greenway-acme");
  });

  it("only lets a caller-chosen upstream address point at the vendor's domain", async () => {
    const { checkUpstreamUrls } = await import("../src/app.js");
    expect(() => checkUpstreamUrls("douano", { DOUANO_BASE_URL: "https://acme.douano.com" })).not.toThrow();
    for (const bad of ["http://acme.douano.com", "https://douano.com.evil.io", "https://169.254.169.254", "https://acme.douano.com:8443"]) {
      expect(() => checkUpstreamUrls("douano", { DOUANO_BASE_URL: bad })).toThrow(/x-douano-base-url/);
    }
    expect(() => checkUpstreamUrls("acme", { ACME_API_URL: "https://anything.example" })).toThrow();
  });

  it("refuses GET on MCP paths", async () => {
    expect((await fetch(`${base}/acme/mcp`)).status).toBe(405);
  });
});
