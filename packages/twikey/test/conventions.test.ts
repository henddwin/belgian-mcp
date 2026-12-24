import { describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { FEED_TOOL_NAMES, READ_TOOL_NAMES, TOOL_NAMES, WRITE_TOOL_NAMES } from "../src/tools.js";
import { connect, makeTwikey, mockFetch } from "./helpers.js";

const ROOT = join(import.meta.dirname, "..");

async function listed(extra: { allowWrite?: boolean; enableFeeds?: boolean } = {}) {
  const client = await connect(makeTwikey(mockFetch().impl, extra));
  return (await client.listTools()).tools;
}

describe("repo conventions", () => {
  it("tool names follow twikey_<verb>_<thing>", () => {
    for (const name of TOOL_NAMES) expect(name).toMatch(/^twikey_[a-z]+_[a-z_]+$/);
    expect(new Set(TOOL_NAMES).size).toBe(TOOL_NAMES.length);
  });

  it("mcp.json lists exactly the tools, with the right write flag", () => {
    const entry = JSON.parse(readFileSync(join(ROOT, "mcp.json"), "utf8"));
    expect(entry.slug).toBe("twikey");
    expect(entry.status).toBe("server");
    expect(entry.tools.map((t: { name: string }) => t.name).sort()).toEqual([...TOOL_NAMES].sort());
    for (const t of entry.tools) {
      expect(t.write, t.name).toBe((WRITE_TOOL_NAMES as readonly string[]).includes(t.name));
      if (t.write) expect(t.summary).toMatch(/^Writes:/);
    }
  });

  it("is read-only by default: no write tools and no feed tools", async () => {
    const tools = await listed();
    expect(tools.map((t) => t.name).sort()).toEqual([...READ_TOOL_NAMES].sort());
    for (const t of tools) {
      expect(t.annotations?.readOnlyHint, t.name).toBe(true);
      expect(t.annotations?.destructiveHint, t.name).toBe(false);
      expect(t.description).not.toMatch(/^Writes:/);
    }
  });

  it("feed tools exist only with TWIKEY_ENABLE_FEEDS=1 and say that they move the feed position", async () => {
    const tools = await listed({ enableFeeds: true });
    expect(tools.map((t) => t.name).sort()).toEqual([...READ_TOOL_NAMES, ...FEED_TOOL_NAMES].sort());
    for (const t of tools.filter((x) => (FEED_TOOL_NAMES as readonly string[]).includes(x.name))) {
      expect(t.description).toMatch(/moves the feed position of the API key/);
      expect(t.annotations?.readOnlyHint).toBe(false);
    }
  });

  it("write tools exist only with TWIKEY_ALLOW_WRITE=1 and their description starts with Writes:", async () => {
    const tools = await listed({ allowWrite: true });
    expect(tools.map((t) => t.name).sort()).toEqual([...READ_TOOL_NAMES, ...WRITE_TOOL_NAMES].sort());
    for (const t of tools.filter((x) => (WRITE_TOOL_NAMES as readonly string[]).includes(x.name))) {
      expect(t.description, t.name).toMatch(/^Writes:/);
      expect(t.annotations?.readOnlyHint, t.name).toBe(false);
    }
    const money = tools.find((t) => t.name === "twikey_create_transaction")!;
    expect(money.description).toMatch(/money movement/);
    expect(tools.find((t) => t.name === "twikey_cancel_mandate")!.annotations?.destructiveHint).toBe(true);
  });

  it("every tool has a description and all four annotations", async () => {
    for (const t of await listed({ allowWrite: true, enableFeeds: true })) {
      expect((t.description ?? "").length, t.name).toBeGreaterThan(80);
      for (const k of ["readOnlyHint", "destructiveHint", "idempotentHint", "openWorldHint"] as const) {
        expect(typeof t.annotations?.[k], `${t.name}.${k}`).toBe("boolean");
      }
    }
  });

  it("README and .env.example mention every tool and variable", () => {
    const readme = readFileSync(join(ROOT, "README.md"), "utf8");
    for (const name of TOOL_NAMES) expect(readme, name).toContain(`\`${name}\``);
    const env = readFileSync(join(ROOT, ".env.example"), "utf8");
    for (const v of ["TWIKEY_API_KEY", "TWIKEY_API_URL", "TWIKEY_ALLOW_WRITE", "TWIKEY_ENABLE_FEEDS", "MCP_ACCESS_KEY"]) expect(env).toContain(v);
    expect(env).toMatch(/^TWIKEY_API_KEY=$/m);
  });

  it("HTTP mode refuses to start without MCP_ACCESS_KEY", () => {
    const env = { ...process.env, MCP_ACCESS_KEY: "", PORT: "0" };
    delete env.VERCEL;
    const r = spawnSync(process.execPath, ["--import", "tsx", join(ROOT, "src/http.ts")], { env, encoding: "utf8", timeout: 20_000 });
    expect(r.status).toBe(1);
    expect(r.stderr).toMatch(/Refusing to start: set MCP_ACCESS_KEY/);
  });
});
