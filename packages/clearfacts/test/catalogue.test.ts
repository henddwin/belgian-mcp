import fs from "node:fs";
import { describe, expect, it } from "vitest";
import { allToolSpecs } from "../src/tools.js";
import { makeClient } from "./fake.js";

describe("mcp.json", () => {
  it("lists exactly the tools the server defines, with the right write flags", () => {
    const manifest = JSON.parse(fs.readFileSync(new URL("../mcp.json", import.meta.url), "utf8"));
    const specs = allToolSpecs(makeClient({}).client);
    expect(manifest.slug).toBe("clearfacts");
    expect(manifest.status).toBe("server");
    expect(manifest.tools.map((t: any) => [t.name, t.write]).sort()).toEqual(specs.map((t) => [t.name, t.write]).sort());
  });

  it("documents every tool in the README and every variable in .env.example", () => {
    const readme = fs.readFileSync(new URL("../README.md", import.meta.url), "utf8");
    for (const t of allToolSpecs(makeClient({}).client)) expect(readme).toContain(`\`${t.name}\``);
    const env = fs.readFileSync(new URL("../.env.example", import.meta.url), "utf8");
    for (const v of ["CLEARFACTS_ACCESS_TOKEN", "CLEARFACTS_CLIENT_ID", "CLEARFACTS_CLIENT_SECRET", "CLEARFACTS_ALLOW_WRITE", "MCP_ACCESS_KEY"]) {
      expect(env).toContain(`${v}=`);
    }
    // never a real value: a personal access token is 80 characters
    expect(env).not.toMatch(/=[A-Za-z0-9]{40,}/);
  });
});
