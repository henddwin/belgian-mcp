import { describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { OPERATIONS, configFromEnv } from "../src/client.js";
import { READ_TOOL_NAMES, TOOL_NAMES, WRITE_TOOL_NAMES } from "../src/tools.js";
import { SPEC, connect, makeOctopus, mockFetch } from "./helpers.js";

const ROOT = join(import.meta.dirname, "..");

async function listed(allowWrite: boolean) {
  const client = await connect(makeOctopus(mockFetch().impl, { allowWrite }));
  return (await client.listTools()).tools;
}

describe("repo conventions", () => {
  it("tool names follow octopus_<verb>_<thing>", () => {
    for (const name of TOOL_NAMES) expect(name).toMatch(/^octopus_[a-z]+_[a-z_]+$/);
  });

  it("is read-only by default; write tools appear only with OCTOPUS_ALLOW_WRITE=1", async () => {
    const readOnly = (await listed(false)).map((t) => t.name);
    const all = (await listed(true)).map((t) => t.name);
    expect(readOnly.sort()).toEqual([...READ_TOOL_NAMES].sort());
    expect(all.sort()).toEqual([...TOOL_NAMES].sort());
    expect(configFromEnv({}).allowWrite).toBe(false);
    expect(configFromEnv({ OCTOPUS_ALLOW_WRITE: "true" }).allowWrite).toBe(false);
    expect(configFromEnv({ OCTOPUS_ALLOW_WRITE: "1" }).allowWrite).toBe(true);
  });

  it("write tools say 'Writes:' first, read tools never do; annotations match", async () => {
    for (const t of await listed(true)) {
      const isWrite = (WRITE_TOOL_NAMES as readonly string[]).includes(t.name);
      expect(Boolean(t.description?.startsWith("Writes:")), t.name).toBe(isWrite);
      expect(t.annotations?.readOnlyHint, t.name).toBe(!isWrite);
      expect(t.annotations?.openWorldHint, t.name).toBe(true);
      expect(typeof t.annotations?.destructiveHint, t.name).toBe("boolean");
      expect((t.description ?? "").length, t.name).toBeGreaterThan(80);
    }
  });

  it("mcp.json lists exactly the tools, with correct write flags", () => {
    const entry = JSON.parse(readFileSync(join(ROOT, "mcp.json"), "utf8"));
    expect(entry.slug).toBe("octopus");
    expect(entry.status).toBe("server");
    expect(entry.tools.map((t: { name: string }) => t.name).sort()).toEqual([...TOOL_NAMES].sort());
    for (const t of entry.tools) expect(t.write, t.name).toBe((WRITE_TOOL_NAMES as readonly string[]).includes(t.name));
  });

  it("README documents every tool and every env var in .env.example", () => {
    const readme = readFileSync(join(ROOT, "README.md"), "utf8");
    for (const name of TOOL_NAMES) expect(readme).toContain(`\`${name}\``);
    const env = readFileSync(join(ROOT, ".env.example"), "utf8");
    for (const m of env.matchAll(/^#? ?([A-Z][A-Z0-9_]+)=/gm)) expect(readme, m[1]).toContain(m[1]);
  });

  it("every operation in the client matches the vendor's OpenAPI document", () => {
    for (const [id, op] of Object.entries(OPERATIONS)) {
      const spec = SPEC[id];
      expect(spec, id).toBeDefined();
      expect(op.method, id).toBe(spec.method);
      expect(op.path, id).toBe(spec.path);
      expect(op.maxCallsPerDay, id).toBe(spec.maxCallsPerDay);
      const expectedAuth = spec.headers.dossierToken ? "dossier" : spec.headers.Token ? "user" : "none";
      expect(op.auth, id).toBe(expectedAuth);
      // Only GET and the report POSTs are reads.
      if (op.write) expect(["PUT", "POST"]).toContain(op.method);
      else expect(op.method === "GET" || /\/reports\/|^\/authentication$|^\/dossiers$/.test(op.path), id).toBe(true);
    }
    expect(Object.keys(OPERATIONS).sort()).toEqual(Object.keys(SPEC).filter((k) => !k.startsWith("_")).sort());
  });

  it("HTTP mode refuses to start without MCP_ACCESS_KEY", () => {
    const env = { ...process.env, MCP_ACCESS_KEY: "", PORT: "0" };
    delete env.VERCEL;
    const r = spawnSync(process.execPath, ["--import", "tsx", join(ROOT, "src/http.ts")], { env, encoding: "utf8", timeout: 20_000 });
    expect(r.status).toBe(1);
    expect(r.stderr).toMatch(/Refusing to start: set MCP_ACCESS_KEY/);
  });
});
