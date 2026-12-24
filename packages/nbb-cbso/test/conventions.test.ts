import { describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { TOOL_NAMES } from "../src/tools.js";

const ROOT = join(import.meta.dirname, "..");

describe("repo conventions", () => {
  it("tool names follow nbb_cbso_<verb>_<thing>", () => {
    expect(TOOL_NAMES.length).toBeGreaterThanOrEqual(6);
    for (const name of TOOL_NAMES) expect(name).toMatch(/^nbb_cbso_[a-z]+_[a-z_]+$/);
  });

  it("mcp.json lists exactly the registered tools, none of them writes", () => {
    const entry = JSON.parse(readFileSync(join(ROOT, "mcp.json"), "utf8"));
    expect(entry.slug).toBe("nbb-cbso");
    expect(entry.status).toBe("server");
    expect(entry.tools.map((t: { name: string }) => t.name).sort()).toEqual([...TOOL_NAMES].sort());
    for (const t of entry.tools) expect(t.write).toBe(false);
  });

  it("README tool table names every tool", () => {
    const readme = readFileSync(join(ROOT, "README.md"), "utf8");
    for (const name of TOOL_NAMES) expect(readme).toContain(`\`${name}\``);
  });

  it(".env.example lists every NBB_CBSO_ variable the code reads, with no values for secrets", () => {
    const env = readFileSync(join(ROOT, ".env.example"), "utf8");
    const src = readFileSync(join(ROOT, "src/client.ts"), "utf8");
    for (const v of new Set(src.match(/NBB_CBSO_[A-Z_]+/g) ?? [])) expect(env).toContain(v);
    expect(env).toMatch(/^NBB_CBSO_SUBSCRIPTION_KEY=$/m);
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
