import fs from "node:fs";
import { describe, expect, it } from "vitest";
import { allToolSpecs } from "../src/tools.js";
import { makeClient } from "./fake.js";

describe("mcp.json", () => {
  it("lists exactly the tools the server defines, with the right write flags", () => {
    const manifest = JSON.parse(fs.readFileSync(new URL("../mcp.json", import.meta.url), "utf8"));
    const specs = allToolSpecs(makeClient({}).client);
    expect(manifest.slug).toBe("teamleader");
    expect(manifest.tools.map((t: any) => [t.name, t.write]).sort()).toEqual(specs.map((t) => [t.name, t.write]).sort());
  });
});
