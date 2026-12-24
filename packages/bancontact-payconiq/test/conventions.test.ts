import { describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { OPERATIONS, configFromEnv } from "../src/client.js";
import { READ_TOOL_NAMES, TOOL_NAMES, WRITE_TOOL_NAMES, registerTools } from "../src/tools.js";
import { connect, makeClient, mockFetch } from "./helpers.js";

const ROOT = join(import.meta.dirname, "..");

function names(allowWrite: boolean) {
  const server = new McpServer({ name: "bancontact-payconiq", version: "test" });
  return registerTools(server, makeClient(mockFetch().impl, { allowWrite }));
}

describe("repo conventions", () => {
  it("tool names follow bancontact_payconiq_<verb>_<thing>", () => {
    for (const name of TOOL_NAMES) expect(name).toMatch(/^bancontact_payconiq_[a-z]+_[a-z_]+$/);
  });

  it("is read-only by default; write tools appear only with BANCONTACT_PAYCONIQ_ALLOW_WRITE=1", () => {
    expect(names(false).sort()).toEqual([...READ_TOOL_NAMES].sort());
    expect(names(true).sort()).toEqual([...TOOL_NAMES].sort());
    expect(configFromEnv({}).allowWrite).toBe(false);
    expect(configFromEnv({ BANCONTACT_PAYCONIQ_ALLOW_WRITE: "true" }).allowWrite).toBe(false);
    expect(configFromEnv({ BANCONTACT_PAYCONIQ_ALLOW_WRITE: "1" }).allowWrite).toBe(true);
  });

  it("write tool descriptions start with 'Writes:', read tools never do, and all carry annotations", async () => {
    const client = await connect(makeClient(mockFetch().impl, { allowWrite: true }));
    const { tools } = await client.listTools();
    expect(tools).toHaveLength(TOOL_NAMES.length);
    const writes = new Set<string>(WRITE_TOOL_NAMES);
    for (const t of tools) {
      expect(t.description!.length, t.name).toBeGreaterThan(60);
      if (writes.has(t.name)) {
        expect(t.description, t.name).toMatch(/^Writes: /);
        expect(t.annotations?.readOnlyHint, t.name).toBe(false);
      } else {
        expect(t.description, t.name).not.toMatch(/^Writes:/);
        expect(t.annotations?.readOnlyHint, t.name).toBe(true);
        expect(t.annotations?.destructiveHint, t.name).toBe(false);
      }
      expect(typeof t.annotations?.openWorldHint, t.name).toBe("boolean");
    }
    // Money leaving the merchant, or a request being withdrawn, is flagged destructive.
    const byName = Object.fromEntries(tools.map((t) => [t.name, t]));
    expect(byName.bancontact_payconiq_create_refund.annotations?.destructiveHint).toBe(true);
    expect(byName.bancontact_payconiq_cancel_payment.annotations?.destructiveHint).toBe(true);
    expect(byName.bancontact_payconiq_create_refund.description).toMatch(/money movement/);
    expect(byName.bancontact_payconiq_create_payment.description).toMatch(/money movement/);
  });

  it("mcp.json lists exactly the tools, with correct write flags", () => {
    const entry = JSON.parse(readFileSync(join(ROOT, "mcp.json"), "utf8"));
    expect(entry.slug).toBe("bancontact-payconiq");
    expect(entry.status).toBe("server");
    expect(entry.tools.map((t: { name: string }) => t.name).sort()).toEqual([...TOOL_NAMES].sort());
    const writes = new Set<string>(WRITE_TOOL_NAMES);
    for (const t of entry.tools) expect(t.write, t.name).toBe(writes.has(t.name));
  });

  it("README documents every tool and every environment variable in .env.example", () => {
    const readme = readFileSync(join(ROOT, "README.md"), "utf8");
    for (const name of TOOL_NAMES) expect(readme, name).toContain(`\`${name}\``);
    const env = readFileSync(join(ROOT, ".env.example"), "utf8");
    const vars = [...env.matchAll(/^#?\s*([A-Z][A-Z0-9_]+)=/gm)].map((m) => m[1]);
    expect(vars).toContain("BANCONTACT_PAYCONIQ_API_KEY");
    for (const v of vars) expect(readme, v).toContain(v);
    expect(env).toMatch(/^BANCONTACT_PAYCONIQ_API_KEY=$/m); // never a real value
  });

  it("every operation that is not a plain GET or the search is marked as a write", () => {
    for (const [name, op] of Object.entries(OPERATIONS)) {
      const readOnlyShape = op.method === "GET" || name === "searchPayments";
      expect(op.write, name).toBe(!readOnlyShape);
      expect(op.path, name).toMatch(/^\/v3\//);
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
