import { describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { TOOL_NAMES } from "../src/tools.js";

const ROOT = join(import.meta.dirname, "..");

describe("repo conventions", () => {
  it("tool names follow fluvius_<verb>_<thing>", () => {
    for (const name of TOOL_NAMES) expect(name).toMatch(/^fluvius_[a-z]+_[a-z_]+$/);
  });

  it("mcp.json lists exactly the registered tools, none of them writes", () => {
    const entry = JSON.parse(readFileSync(join(ROOT, "mcp.json"), "utf8"));
    expect(entry.slug).toBe("fluvius");
    expect(entry.status).toBe("server");
    expect(entry.tools.map((t: { name: string }) => t.name).sort()).toEqual([...TOOL_NAMES].sort());
    for (const t of entry.tools) expect(t.write).toBe(false);
  });

  it("README documents every tool", () => {
    const readme = readFileSync(join(ROOT, "README.md"), "utf8");
    for (const name of TOOL_NAMES) expect(readme, name).toContain(`\`${name}\``);
  });

  it(".env.example lists every FLUVIUS_* variable the code reads, without values", () => {
    const env = readFileSync(join(ROOT, ".env.example"), "utf8");
    const code = readFileSync(join(ROOT, "src/client.ts"), "utf8");
    const used = new Set([...code.matchAll(/env\.(FLUVIUS_[A-Z_]+)/g)].map((m) => m[1]));
    for (const v of used) expect(env, v).toMatch(new RegExp(`^#? ?${v}=`, "m"));
    expect(env).toMatch(/^MCP_ACCESS_KEY=$/m);
    expect(env).toMatch(/^# ?FLUVIUS_API_KEY=$/m);
  });

  it("HTTP mode refuses to start without MCP_ACCESS_KEY", () => {
    const env = { ...process.env, MCP_ACCESS_KEY: "", PORT: "0" };
    delete env.VERCEL;
    const r = spawnSync(process.execPath, ["--import", "tsx", join(ROOT, "src/http.ts")], { env, encoding: "utf8", timeout: 20_000 });
    expect(r.status).toBe(1);
    expect(r.stderr).toMatch(/Refusing to start: set MCP_ACCESS_KEY/);
  });
});
