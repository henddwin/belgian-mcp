// Checks the house rules from CONVENTIONS.md.
import { describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { READ_TOOL_NAMES, TOOL_NAMES, WRITE_TOOL_NAMES } from "../src/tools.js";
import { connect, makeClient, mockFetch } from "./helpers.js";

const ROOT = join(import.meta.dirname, "..");
const SLUG = "trustpilot";
const PREFIX = SLUG.replace(/-/g, "_");
const ENV_VARS = [
  "TRUSTPILOT_API_KEY",
  "TRUSTPILOT_API_SECRET",
  "TRUSTPILOT_BUSINESS_UNIT_ID",
  "TRUSTPILOT_BUSINESS_USER_ID",
  "TRUSTPILOT_ALLOW_WRITE",
  "MCP_ACCESS_KEY",
];

async function listed(extra: { allowWrite?: boolean } = {}) {
  const mcp = await connect(makeClient(mockFetch().impl, extra));
  return (await mcp.listTools()).tools;
}

describe("repo conventions", () => {
  it("tool names follow <slug>_<verb>_<thing>", () => {
    for (const name of TOOL_NAMES) expect(name).toMatch(new RegExp(`^${PREFIX}_[a-z]+_[a-z_]+$`));
    expect(new Set(TOOL_NAMES).size).toBe(TOOL_NAMES.length);
  });

  it("mcp.json lists exactly the tools, with the right write flag", () => {
    const entry = JSON.parse(readFileSync(join(ROOT, "mcp.json"), "utf8"));
    expect(entry.slug).toBe(SLUG);
    expect(entry.status).toBe("server");
    for (const k of ["name", "category", "site", "auth", "summary"]) expect(typeof entry[k], k).toBe("string");
    expect(entry.tools.map((t: { name: string }) => t.name).sort()).toEqual([...TOOL_NAMES].sort());
    for (const t of entry.tools) {
      expect(t.write, t.name).toBe((WRITE_TOOL_NAMES as readonly string[]).includes(t.name));
      if (t.write) expect(t.summary, t.name).toMatch(/^Writes:/);
      else expect(t.summary, t.name).not.toMatch(/^Writes:/);
    }
  });

  it("is read-only by default: no write tools", async () => {
    const tools = await listed();
    expect(tools.map((t) => t.name).sort()).toEqual([...READ_TOOL_NAMES].sort());
    for (const t of tools) {
      expect(t.annotations?.readOnlyHint, t.name).toBe(true);
      expect(t.annotations?.destructiveHint, t.name).toBe(false);
      expect(t.description, t.name).not.toMatch(/^Writes:/);
    }
  });

  it("write tools exist only with <SLUG>_ALLOW_WRITE=1 and their description starts with Writes:", async () => {
    const tools = await listed({ allowWrite: true });
    expect(tools.map((t) => t.name).sort()).toEqual([...TOOL_NAMES].sort());
    for (const t of tools.filter((x) => (WRITE_TOOL_NAMES as readonly string[]).includes(x.name))) {
      expect(t.description, t.name).toMatch(/^Writes:/);
      expect(t.annotations?.readOnlyHint, t.name).toBe(false);
    }
  });

  it("every tool has a real description and all four annotations", async () => {
    for (const t of await listed({ allowWrite: true })) {
      expect((t.description ?? "").length, t.name).toBeGreaterThan(80);
      for (const k of ["readOnlyHint", "destructiveHint", "idempotentHint", "openWorldHint"] as const) {
        expect(typeof t.annotations?.[k], `${t.name}.${k}`).toBe("boolean");
      }
    }
  });

  it("README and .env.example mention every tool and variable, with no value filled in", () => {
    const readme = readFileSync(join(ROOT, "README.md"), "utf8");
    for (const name of TOOL_NAMES) expect(readme, name).toContain(`\`${name}\``);
    const env = readFileSync(join(ROOT, ".env.example"), "utf8");
    for (const v of ENV_VARS) expect(env, v).toContain(v);
    for (const line of env.split("\n")) {
      if (/^[A-Z0-9_]+=/.test(line) && !/^PORT=/.test(line)) expect(line, line).toMatch(/^[A-Z0-9_]+=$/);
    }
  });

  it("HTTP mode refuses to start without MCP_ACCESS_KEY", () => {
    const env = { ...process.env, MCP_ACCESS_KEY: "", PORT: "0" };
    delete env.VERCEL;
    const r = spawnSync(process.execPath, ["--import", "tsx", join(ROOT, "src/http.ts")], { cwd: ROOT, env, encoding: "utf8", timeout: 20_000 });
    expect(r.status).toBe(1);
    expect(r.stderr).toMatch(/Refusing to start: set MCP_ACCESS_KEY/);
  });
});
