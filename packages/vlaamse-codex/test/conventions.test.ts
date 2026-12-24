import { describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { TOOL_NAMES } from "../src/tools.js";
import { connect, makeCodex, mockFetch } from "./helpers.js";

const ROOT = join(import.meta.dirname, "..");

describe("repo conventions", () => {
  it("tool names follow vlaamse_codex_<verb>_<thing>", () => {
    for (const name of TOOL_NAMES) expect(name).toMatch(/^vlaamse_codex_[a-z]+_[a-z_]+$/);
  });

  it("the server registers exactly TOOL_NAMES, all read-only with annotations", async () => {
    const client = await connect(makeCodex(mockFetch({}).impl));
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual([...TOOL_NAMES].sort());
    for (const t of tools) {
      expect(t.annotations?.readOnlyHint).toBe(true);
      expect(t.annotations?.destructiveHint).toBe(false);
      expect(t.annotations?.openWorldHint).toBe(true);
      expect(t.description?.startsWith("Writes:")).toBe(false);
      expect((t.description ?? "").length).toBeGreaterThan(60);
    }
  });

  it("mcp.json lists exactly the registered tools, none of them writes", () => {
    const entry = JSON.parse(readFileSync(join(ROOT, "mcp.json"), "utf8"));
    expect(entry.slug).toBe("vlaamse-codex");
    expect(entry.status).toBe("server");
    expect(entry.tools.map((t: { name: string }) => t.name).sort()).toEqual([...TOOL_NAMES].sort());
    for (const t of entry.tools) expect(t.write).toBe(false);
  });

  it("README tool table lists every tool", () => {
    const readme = readFileSync(join(ROOT, "README.md"), "utf8");
    for (const name of TOOL_NAMES) expect(readme).toContain("`" + name + "`");
  });

  it(".env.example has no values for secrets", () => {
    const env = readFileSync(join(ROOT, ".env.example"), "utf8");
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
