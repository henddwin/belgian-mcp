import { describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { configFromEnv } from "../src/client.js";
import { toolNames } from "../src/tools.js";

const ROOT = join(import.meta.dirname, "..");

describe("repo conventions", () => {
  it("tool names follow strobbo_<verb>_<thing>", () => {
    for (const n of toolNames(true)) expect(n).toMatch(/^strobbo_[a-z]+_[a-z_]+$/);
  });

  it("is read-only by default; write tools appear only with STROBBO_ALLOW_WRITE=1", () => {
    const readOnly = toolNames(false);
    const all = toolNames(true);
    const writes = all.filter((n) => !readOnly.includes(n));
    expect(writes.sort()).toEqual(["strobbo_create_open_shift", "strobbo_delete_open_shift", "strobbo_import_daily_revenue"]);
    expect(configFromEnv({}).allowWrite).toBe(false);
    expect(configFromEnv({ STROBBO_ALLOW_WRITE: "true" }).allowWrite).toBe(false);
    expect(configFromEnv({ STROBBO_ALLOW_WRITE: "1" }).allowWrite).toBe(true);
  });

  it("mcp.json lists exactly the tools, with correct write flags", () => {
    const entry = JSON.parse(readFileSync(join(ROOT, "mcp.json"), "utf8"));
    expect(entry.slug).toBe("strobbo");
    expect(entry.status).toBe("server");
    const readOnly = new Set(toolNames(false));
    expect(entry.tools.map((t: { name: string }) => t.name).sort()).toEqual(toolNames(true).sort());
    for (const t of entry.tools) expect(t.write, t.name).toBe(!readOnly.has(t.name));
  });

  it(".env.example lists every STROBBO_ variable the code reads, without values for secrets", () => {
    const env = readFileSync(join(ROOT, ".env.example"), "utf8");
    const code = readFileSync(join(ROOT, "src/client.ts"), "utf8");
    const used = new Set([...code.matchAll(/env\.(STROBBO_[A-Z_]+)/g)].map((m) => m[1]));
    for (const v of used) expect(env, v).toContain(v);
    expect(env).toMatch(/^STROBBO_API_KEY=$/m);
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
