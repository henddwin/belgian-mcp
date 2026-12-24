import { describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { READ_TOOL_NAMES, TOOL_NAMES, WRITE_TOOL_NAMES } from "../src/tools.js";

const ROOT = join(import.meta.dirname, "..");

describe("repo conventions", () => {
  it("tool names follow companyweb_<verb>_<thing>", () => {
    for (const name of TOOL_NAMES) expect(name).toMatch(/^companyweb_[a-z]+_[a-z_]+$/);
  });

  it("mcp.json lists exactly the registered tools with the right write flag", () => {
    const entry = JSON.parse(readFileSync(join(ROOT, "mcp.json"), "utf8"));
    expect(entry.slug).toBe("companyweb");
    expect(entry.status).toBe("server");
    expect(entry.tools.map((t: { name: string }) => t.name).sort()).toEqual([...TOOL_NAMES].sort());
    for (const t of entry.tools) expect(t.write, t.name).toBe((WRITE_TOOL_NAMES as readonly string[]).includes(t.name));
    expect(READ_TOOL_NAMES.length).toBeGreaterThan(0);
  });

  it("README tool table mentions every tool", () => {
    const readme = readFileSync(join(ROOT, "README.md"), "utf8");
    for (const name of TOOL_NAMES) expect(readme, name).toContain(`\`${name}\``);
  });

  it(".env.example lists every variable with an empty value", () => {
    const env = readFileSync(join(ROOT, ".env.example"), "utf8");
    for (const v of ["COMPANYWEB_LOGIN", "COMPANYWEB_PASSWORD", "COMPANYWEB_SERVICE_INTEGRATOR", "COMPANYWEB_INTEGRATOR_SECRET", "COMPANYWEB_ALLOW_WRITE", "MCP_ACCESS_KEY"]) {
      expect(env).toMatch(new RegExp(`^${v}=$`, "m"));
    }
  });

  it("HTTP mode refuses to start without MCP_ACCESS_KEY", () => {
    const env = { ...process.env, MCP_ACCESS_KEY: "", PORT: "0" };
    delete env.VERCEL;
    const r = spawnSync(process.execPath, ["--import", "tsx", join(ROOT, "src/http.ts")], { env, encoding: "utf8", timeout: 20_000 });
    expect(r.status).toBe(1);
    expect(r.stderr).toMatch(/Refusing to start: set MCP_ACCESS_KEY/);
  });
});
