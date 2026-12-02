import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { configFromEnv } from "../src/client.js";
import { registerTools } from "../src/tools.js";
import { createApp } from "../src/http.js";
import { makeClient, mockFetch } from "./helpers.js";

const ROOT = join(import.meta.dirname, "..");

function names(allowWrite: boolean) {
  const server = new McpServer({ name: "douano", version: "test" });
  return registerTools(server, makeClient(mockFetch({}).impl, { allowWrite }));
}

describe("repo conventions", () => {
  it("tool names follow douano_<verb>_<thing>", () => {
    for (const n of names(true)) expect(n).toMatch(/^douano_[a-z]+_[a-z_]+$/);
  });

  it("is read-only by default; write tools appear only with DOUANO_ALLOW_WRITE=1", () => {
    const readOnly = names(false);
    const all = names(true);
    const writes = all.filter((n) => !readOnly.includes(n));
    expect(writes.length).toBeGreaterThan(0);
    expect(readOnly).not.toContain("douano_create_sales_order");
    expect(readOnly).not.toContain("douano_post_endpoint");
    expect(configFromEnv({ DOUANO_BASE_URL: "https://x.douano.com", DOUANO_CLIENT_ID: "a", DOUANO_CLIENT_SECRET: "b" }).allowWrite).toBe(false);
  });

  it("mcp.json lists exactly the tools, with correct write flags", () => {
    const entry = JSON.parse(readFileSync(join(ROOT, "mcp.json"), "utf8"));
    expect(entry.slug).toBe("douano");
    expect(entry.status).toBe("server");
    const readOnly = new Set(names(false));
    expect(entry.tools.map((t: { name: string }) => t.name).sort()).toEqual(names(true).sort());
    for (const t of entry.tools) expect(t.write).toBe(!readOnly.has(t.name));
  });

  it("DOUANO_BASE_URL is required (no default company)", () => {
    expect(() => configFromEnv({ DOUANO_CLIENT_ID: "a", DOUANO_CLIENT_SECRET: "b" })).toThrow(/DOUANO_BASE_URL/);
    expect(() => configFromEnv({ DOUANO_BASE_URL: "http://x.douano.com", DOUANO_CLIENT_ID: "a", DOUANO_CLIENT_SECRET: "b" })).toThrow(/https/);
  });

  it("HTTP mode refuses to start without MCP_ACCESS_KEY", () => {
    expect(() => createApp(makeClient(mockFetch({}).impl), "", "http://localhost:3000")).toThrow(/MCP_ACCESS_KEY/);
  });
});
