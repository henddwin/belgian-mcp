import fs from "node:fs";
import { describe, expect, it } from "vitest";
import { allToolSpecs } from "../src/tools.js";
import { makeClient } from "./fake.js";

describe("mcp.json", () => {
  it("lists exactly the tools the server defines, with the right write flags", () => {
    const manifest = JSON.parse(fs.readFileSync(new URL("../mcp.json", import.meta.url), "utf8"));
    const specs = allToolSpecs(makeClient({}).client);
    expect(manifest.slug).toBe("exact-online");
    expect(manifest.status).toBe("server");
    expect(manifest.package).toBe("@belgian-mcp/exact-online");
    expect(manifest.tools.map((t: any) => [t.name, t.write]).sort()).toEqual(specs.map((t) => [t.name, t.write]).sort());
  });

  it("documents every tool in the README table", () => {
    const readme = fs.readFileSync(new URL("../README.md", import.meta.url), "utf8");
    for (const t of allToolSpecs(makeClient({}).client)) expect(readme).toContain(`\`${t.name}\``);
  });

  it("lists every environment variable the code reads in .env.example", () => {
    const env = fs.readFileSync(new URL("../.env.example", import.meta.url), "utf8");
    const used = new Set<string>();
    for (const f of ["client.ts", "http.ts", "auth.ts"]) {
      const src = fs.readFileSync(new URL(`../src/${f}`, import.meta.url), "utf8");
      for (const m of src.matchAll(/process\.env\.([A-Z_]+)/g)) used.add(m[1]);
    }
    for (const name of used) expect(env).toMatch(new RegExp(`^${name}=`, "m"));
  });
});
