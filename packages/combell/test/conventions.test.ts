import { describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { configFromEnv } from "../src/client.js";
import { READ_TOOL_NAMES, WRITE_TOOL_NAMES, registerTools } from "../src/tools.js";
import { connect, makeCombell, mockFetch } from "./helpers.js";

const ROOT = join(import.meta.dirname, "..");

function names(allowWrite: boolean) {
  const server = new McpServer({ name: "combell", version: "test" });
  return registerTools(server, makeCombell(mockFetch().impl, { allowWrite }));
}

describe("repo conventions", () => {
  it("tool names follow combell_<verb>_<thing>", () => {
    for (const name of names(true)) expect(name).toMatch(/^combell_[a-z]+_[a-z_]+$/);
  });

  it("is read-only by default; write tools appear only with COMBELL_ALLOW_WRITE=1", () => {
    expect(names(false).sort()).toEqual([...READ_TOOL_NAMES].sort());
    expect(names(true).sort()).toEqual([...READ_TOOL_NAMES, ...WRITE_TOOL_NAMES].sort());
    expect(configFromEnv({}).allowWrite).toBe(false);
    expect(configFromEnv({ COMBELL_ALLOW_WRITE: "true" }).allowWrite).toBe(false);
    expect(configFromEnv({ COMBELL_ALLOW_WRITE: "1" }).allowWrite).toBe(true);
  });

  it("write tool descriptions start with 'Writes:', read tools are annotated read-only", async () => {
    const client = await connect(makeCombell(mockFetch().impl, { allowWrite: true }));
    const { tools } = await client.listTools();
    expect(tools).toHaveLength(READ_TOOL_NAMES.length + WRITE_TOOL_NAMES.length);
    for (const t of tools) {
      const isWrite = WRITE_TOOL_NAMES.includes(t.name);
      expect(t.description!.startsWith("Writes:")).toBe(isWrite);
      expect(t.annotations?.readOnlyHint).toBe(!isWrite);
      expect(t.annotations?.openWorldHint).toBe(true);
      expect(typeof t.annotations?.destructiveHint).toBe("boolean");
    }
    const destructive = tools.filter((t) => t.annotations?.destructiveHint).map((t) => t.name).sort();
    expect(destructive).toEqual(["combell_delete_dns_record", "combell_delete_mail_alias"]);
  });

  it("mcp.json lists exactly the tools, with correct write flags", () => {
    const entry = JSON.parse(readFileSync(join(ROOT, "mcp.json"), "utf8"));
    expect(entry.slug).toBe("combell");
    expect(entry.status).toBe("server");
    expect(entry.tools.map((t: { name: string }) => t.name).sort()).toEqual(names(true).sort());
    for (const t of entry.tools) expect(t.write).toBe(WRITE_TOOL_NAMES.includes(t.name));
  });

  it(".env.example names every variable the code reads and holds no values for secrets", () => {
    const example = readFileSync(join(ROOT, ".env.example"), "utf8");
    for (const v of ["COMBELL_API_KEY", "COMBELL_API_SECRET", "COMBELL_ALLOW_WRITE", "COMBELL_BASE_URL", "COMBELL_CACHE_SECONDS", "MCP_ACCESS_KEY", "PORT"]) {
      expect(example).toContain(v);
    }
    expect(example).toMatch(/^COMBELL_API_KEY=$/m);
    expect(example).toMatch(/^COMBELL_API_SECRET=$/m);
    expect(example).toMatch(/^MCP_ACCESS_KEY=$/m);
  });

  it("HTTP mode refuses to start without MCP_ACCESS_KEY", () => {
    const env = { ...process.env, MCP_ACCESS_KEY: "", PORT: "0" };
    delete env.VERCEL;
    const r = spawnSync(process.execPath, ["--import", "tsx", join(ROOT, "src/http.ts")], { env, encoding: "utf8", timeout: 20_000 });
    expect(r.status).toBe(1);
    expect(r.stderr).toMatch(/Refusing to start: set MCP_ACCESS_KEY/);
  });
});
