import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import request from "./http-request.js";
import { TOOL_NAMES } from "../src/tools.js";
import { createApp } from "../src/http.js";

const ROOT = join(import.meta.dirname, "..");

describe("repo conventions", () => {
  it("tool names follow belgium_<verb>_<thing>", () => {
    for (const name of TOOL_NAMES) expect(name).toMatch(/^belgium_[a-z]+_[a-z_]+$/);
  });

  it("mcp.json lists exactly the registered tools, none of them writes", () => {
    const entry = JSON.parse(readFileSync(join(ROOT, "mcp.json"), "utf8"));
    expect(entry.slug).toBe("belgium");
    expect(entry.status).toBe("server");
    expect(entry.tools.map((t: { name: string }) => t.name).sort()).toEqual([...TOOL_NAMES].sort());
    for (const t of entry.tools) expect(t.write).toBe(false);
  });

  it("has no write switch: the source never reads BELGIUM_ALLOW_WRITE", () => {
    for (const f of ["tools.ts", "http.ts", "stdio.ts", "client.ts", "coda.ts", "catalogue.ts"]) {
      expect(readFileSync(join(ROOT, "src", f), "utf8")).not.toMatch(/ALLOW_WRITE/);
    }
  });

  it("makes no network calls from source code", () => {
    for (const f of ["tools.ts", "client.ts", "coda.ts", "catalogue.ts"]) {
      expect(readFileSync(join(ROOT, "src", f), "utf8")).not.toMatch(/\bfetch\(|node:https?|axios/);
    }
  });

  it("HTTP mode is public by design and answers MCP without an access key", async () => {
    const app = createApp();
    const init = await request(app, "POST", "/mcp", {
      jsonrpc: "2.0", id: 1, method: "initialize",
      params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "t", version: "1" } },
    });
    expect(init.status).toBe(200);
    expect(init.body.result.serverInfo.name).toBe("belgian-mcp-belgium");
    const list = await request(app, "POST", "/mcp", { jsonrpc: "2.0", id: 2, method: "tools/list", params: {} });
    expect(list.body.result.tools).toHaveLength(TOOL_NAMES.length);
    expect((await request(app, "GET", "/mcp")).status).toBe(405);
    expect((await request(app, "GET", "/health")).body).toMatchObject({ ok: true, tools: TOOL_NAMES.length });
  });
});
