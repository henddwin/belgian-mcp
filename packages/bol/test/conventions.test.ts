import { describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { READ_TOOL_NAMES, TOOL_NAMES, WRITE_TOOL_NAMES } from "../src/tools.js";
import { connect, makeBol, mockFetch } from "./helpers.js";

const ROOT = join(import.meta.dirname, "..");

describe("repo conventions", () => {
  it("tool names follow bol_<verb>_<thing>", () => {
    for (const name of TOOL_NAMES) expect(name).toMatch(/^bol_[a-z]+_[a-z_]+$/);
  });

  it("mcp.json lists exactly the tools, with the right write flag", () => {
    const entry = JSON.parse(readFileSync(join(ROOT, "mcp.json"), "utf8"));
    expect(entry.slug).toBe("bol");
    expect(entry.status).toBe("server");
    expect(entry.tools.map((t: { name: string }) => t.name).sort()).toEqual([...TOOL_NAMES].sort());
    for (const t of entry.tools) {
      expect(t.write, t.name).toBe(WRITE_TOOL_NAMES.includes(t.name));
      expect(t.summary.startsWith("Writes:"), t.name).toBe(t.write);
    }
  });

  it("is read-only by default: only read tools are registered, all marked readOnlyHint", async () => {
    const client = await connect(makeBol(mockFetch().impl));
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual([...READ_TOOL_NAMES].sort());
    for (const t of tools) {
      expect(t.annotations?.readOnlyHint, t.name).toBe(true);
      expect(t.annotations?.destructiveHint, t.name).toBe(false);
      expect(t.annotations?.openWorldHint, t.name).toBe(true);
      expect(t.description?.startsWith("Writes:"), t.name).toBe(false);
      expect((t.description ?? "").length, t.name).toBeGreaterThan(60);
    }
  });

  it("with allowWrite the write tools exist, start with 'Writes:' and are not marked read-only", async () => {
    const client = await connect(makeBol(mockFetch().impl, { allowWrite: true }));
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual([...TOOL_NAMES].sort());
    for (const t of tools.filter((x) => WRITE_TOOL_NAMES.includes(x.name))) {
      expect(t.description, t.name).toMatch(/^Writes: /);
      expect(t.annotations?.readOnlyHint, t.name).toBe(false);
    }
  });

  it(".env.example names every variable the code reads and holds no values for secrets", () => {
    const env = readFileSync(join(ROOT, ".env.example"), "utf8");
    const src = ["client.ts", "http.ts", "stdio.ts", "tools.ts"].map((f) => readFileSync(join(ROOT, "src", f), "utf8")).join("\n");
    const used = new Set([...src.matchAll(/env\.([A-Z][A-Z0-9_]+)/g)].map((m) => m[1]));
    for (const name of used) expect(env, name).toContain(name);
    expect(env).toMatch(/^BOL_CLIENT_ID=$/m);
    expect(env).toMatch(/^BOL_CLIENT_SECRET=$/m);
    expect(env).toMatch(/^MCP_ACCESS_KEY=$/m);
  });

  it("HTTP mode refuses to start without MCP_ACCESS_KEY", () => {
    const env = { ...process.env, MCP_ACCESS_KEY: "", PORT: "0" };
    delete env.VERCEL;
    const r = spawnSync(process.execPath, ["--import", "tsx", join(ROOT, "src/http.ts")], { env, encoding: "utf8", timeout: 20_000 });
    expect(r.status).toBe(1);
    expect(r.stderr).toMatch(/Refusing to start: set MCP_ACCESS_KEY/);
  });
});
