import { describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { configFromEnv } from "../src/client.js";
import { READ_TOOL_NAMES, WRITE_TOOL_NAMES, registerTools } from "../src/tools.js";
import { connect, makeBpost, mockFetch } from "./helpers.js";

const ROOT = join(import.meta.dirname, "..");

function names(allowWrite: boolean) {
  const server = new McpServer({ name: "bpost", version: "test" });
  return registerTools(server, makeBpost(mockFetch([]).impl, { allowWrite }));
}

describe("repo conventions", () => {
  it("tool names follow bpost_<verb>_<thing>", () => {
    for (const n of names(true)) expect(n).toMatch(/^bpost_[a-z]+_[a-z_]+$/);
  });

  it("is read-only by default; write tools appear only with BPOST_ALLOW_WRITE=1", () => {
    expect(names(false).sort()).toEqual([...READ_TOOL_NAMES].sort());
    expect(names(true).sort()).toEqual([...READ_TOOL_NAMES, ...WRITE_TOOL_NAMES].sort());
    expect(configFromEnv({}).allowWrite).toBe(false);
    expect(configFromEnv({ BPOST_ALLOW_WRITE: "true" }).allowWrite).toBe(false);
    expect(configFromEnv({ BPOST_ALLOW_WRITE: "1" }).allowWrite).toBe(true);
  });

  it("write tool descriptions start with \"Writes:\", read tools carry readOnlyHint", async () => {
    const client = await connect(makeBpost(mockFetch([]).impl, { allowWrite: true }));
    const { tools } = await client.listTools();
    for (const t of tools) {
      const isWrite = (WRITE_TOOL_NAMES as readonly string[]).includes(t.name);
      expect(t.description!.startsWith("Writes:")).toBe(isWrite);
      expect(t.annotations?.readOnlyHint).toBe(!isWrite);
      expect(t.annotations?.destructiveHint).toBeTypeOf("boolean");
      expect(t.annotations?.openWorldHint).toBeTypeOf("boolean");
    }
  });

  it("mcp.json lists exactly the tools, with correct write flags", () => {
    const entry = JSON.parse(readFileSync(join(ROOT, "mcp.json"), "utf8"));
    expect(entry.slug).toBe("bpost");
    expect(entry.status).toBe("server");
    expect(entry.tools.map((t: { name: string }) => t.name).sort()).toEqual(names(true).sort());
    const readOnly = new Set(names(false));
    for (const t of entry.tools) expect(t.write).toBe(!readOnly.has(t.name));
  });

  it(".env.example lists every variable the code reads", () => {
    const example = readFileSync(join(ROOT, ".env.example"), "utf8");
    const src = ["client.ts", "http.ts", "stdio.ts", "tools.ts"].map((f) => readFileSync(join(ROOT, "src", f), "utf8")).join("\n");
    const used = new Set([...src.matchAll(/env\.([A-Z][A-Z0-9_]+)/g)].map((m) => m[1]));
    used.delete("VERCEL");
    for (const v of used) expect(example, v).toMatch(new RegExp(`^#? ?${v}=`, "m"));
  });

  it("HTTP mode refuses to start without MCP_ACCESS_KEY", () => {
    const env = { ...process.env, MCP_ACCESS_KEY: "", PORT: "0" };
    delete env.VERCEL;
    const r = spawnSync(process.execPath, ["--import", "tsx", join(ROOT, "src/http.ts")], { env, encoding: "utf8", timeout: 20_000 });
    expect(r.status).toBe(1);
    expect(r.stderr).toMatch(/Refusing to start: set MCP_ACCESS_KEY/);
  });
});
