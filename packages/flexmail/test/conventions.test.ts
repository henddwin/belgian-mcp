import { describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { configFromEnv } from "../src/client.js";
import { READ_TOOL_NAMES, WRITE_TOOL_NAMES, registerTools } from "../src/tools.js";
import { connect, makeFlexmail, mockFetch } from "./helpers.js";

const ROOT = join(import.meta.dirname, "..");

function names(allowWrite: boolean) {
  const server = new McpServer({ name: "flexmail", version: "test" });
  return registerTools(server, makeFlexmail(mockFetch().impl, { allowWrite }));
}

describe("repo conventions", () => {
  it("tool names follow flexmail_<verb>_<thing>", () => {
    for (const name of names(true)) expect(name).toMatch(/^flexmail_[a-z]+_[a-z_]+$/);
  });

  it("is read-only by default; write tools appear only with FLEXMAIL_ALLOW_WRITE=1", () => {
    expect(names(false).sort()).toEqual([...READ_TOOL_NAMES].sort());
    expect(names(true).sort()).toEqual([...READ_TOOL_NAMES, ...WRITE_TOOL_NAMES].sort());
    const base = { FLEXMAIL_ACCOUNT_ID: "1", FLEXMAIL_PERSONAL_ACCESS_TOKEN: "t" };
    expect(configFromEnv(base).allowWrite).toBe(false);
    expect(configFromEnv({ ...base, FLEXMAIL_ALLOW_WRITE: "0" }).allowWrite).toBe(false);
    expect(configFromEnv({ ...base, FLEXMAIL_ALLOW_WRITE: "true" }).allowWrite).toBe(false);
    expect(configFromEnv({ ...base, FLEXMAIL_ALLOW_WRITE: "1" }).allowWrite).toBe(true);
  });

  it("write tool descriptions start with 'Writes:', read tools are annotated read-only", async () => {
    const client = await connect(makeFlexmail(mockFetch().impl, { allowWrite: true }));
    const { tools } = await client.listTools();
    expect(tools).toHaveLength(READ_TOOL_NAMES.length + WRITE_TOOL_NAMES.length);
    for (const t of tools) {
      const isWrite = WRITE_TOOL_NAMES.includes(t.name);
      expect(t.description!.startsWith("Writes:"), t.name).toBe(isWrite);
      expect(t.annotations?.readOnlyHint, t.name).toBe(!isWrite);
      expect(t.annotations?.openWorldHint, t.name).toBe(true);
      expect(typeof t.annotations?.destructiveHint, t.name).toBe("boolean");
    }
    const byName = Object.fromEntries(tools.map((t) => [t.name, t]));
    expect(byName.flexmail_unsubscribe_contact.annotations?.destructiveHint).toBe(true);
    expect(byName.flexmail_submit_opt_in.description).toMatch(/confirmation email/);
    expect(byName.flexmail_create_webhook.description).toMatch(/third party/);
  });

  it("mcp.json lists exactly the tools, with correct write flags", () => {
    const entry = JSON.parse(readFileSync(join(ROOT, "mcp.json"), "utf8"));
    expect(entry.slug).toBe("flexmail");
    expect(entry.status).toBe("server");
    expect(entry.tools.map((t: { name: string }) => t.name).sort()).toEqual(names(true).sort());
    for (const t of entry.tools) expect(t.write, t.name).toBe(WRITE_TOOL_NAMES.includes(t.name));
  });

  it("README documents every tool and .env.example every variable", () => {
    const readme = readFileSync(join(ROOT, "README.md"), "utf8");
    for (const name of names(true)) expect(readme, name).toContain(`\`${name}\``);
    const env = readFileSync(join(ROOT, ".env.example"), "utf8");
    for (const v of ["FLEXMAIL_ACCOUNT_ID", "FLEXMAIL_PERSONAL_ACCESS_TOKEN", "FLEXMAIL_BASE_URL", "FLEXMAIL_ALLOW_WRITE", "MCP_ACCESS_KEY"]) {
      expect(env).toContain(v);
    }
    expect(env).toMatch(/^FLEXMAIL_PERSONAL_ACCESS_TOKEN=$/m);
  });

  it("HTTP mode refuses to start without MCP_ACCESS_KEY", () => {
    const env = { ...process.env, MCP_ACCESS_KEY: "", PORT: "0" };
    delete env.VERCEL;
    const r = spawnSync(process.execPath, ["--import", "tsx", join(ROOT, "src/http.ts")], { env, encoding: "utf8", timeout: 20_000 });
    expect(r.status).toBe(1);
    expect(r.stderr).toMatch(/Refusing to start: set MCP_ACCESS_KEY/);
  });
});
