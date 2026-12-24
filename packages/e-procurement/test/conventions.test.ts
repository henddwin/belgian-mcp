import { describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { TOOL_NAMES } from "../src/tools.js";
import { connect, makeTed, mockFetch } from "./helpers.js";

const ROOT = join(import.meta.dirname, "..");

describe("repo conventions", () => {
  it("tool names follow e_procurement_<verb>_<thing>", () => {
    for (const name of TOOL_NAMES) expect(name).toMatch(/^e_procurement_[a-z]+_[a-z_]+$/);
  });

  it("mcp.json lists exactly the registered tools, none of them writes", async () => {
    const entry = JSON.parse(readFileSync(join(ROOT, "mcp.json"), "utf8"));
    expect(entry.slug).toBe("e-procurement");
    expect(entry.status).toBe("server");
    expect(entry.tools.map((t: { name: string }) => t.name).sort()).toEqual([...TOOL_NAMES].sort());
    for (const t of entry.tools) expect(t.write).toBe(false);

    const client = await connect(makeTed(mockFetch().impl));
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual([...TOOL_NAMES].sort());
    for (const t of tools) {
      expect(t.annotations).toMatchObject({ readOnlyHint: true, destructiveHint: false, openWorldHint: true });
      expect(t.description?.startsWith("Writes:")).toBe(false);
    }
  });

  it("README tool table names every tool", () => {
    const readme = readFileSync(join(ROOT, "README.md"), "utf8");
    for (const name of TOOL_NAMES) expect(readme).toContain(`\`${name}\``);
  });

  it(".env.example lists every variable the code reads", () => {
    const env = readFileSync(join(ROOT, ".env.example"), "utf8");
    for (const v of ["E_PROCUREMENT_TED_BASE_URL", "E_PROCUREMENT_CACHE_SECONDS", "E_PROCUREMENT_TIMEOUT_MS", "MCP_ACCESS_KEY", "PORT"]) {
      expect(env).toContain(v);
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
