import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { HOSTED, createHostedServer } from "../src/hosted.js";

const ROOT = join(import.meta.dirname, "..");

describe("hosted adapter", () => {
  it("HOSTED has a valid shape and marks kbo as not hostable with a reason", () => {
    expect(HOSTED.slug).toBe("kbo");
    expect(HOSTED.kind).toBe("public");
    expect(HOSTED.hostable).toBe(false);
    expect(typeof HOSTED.notHostableReason).toBe("string");
    expect(HOSTED.notHostableReason!.length).toBeGreaterThan(20);
    expect(Array.isArray(HOSTED.credentialVars)).toBe(true);
    expect(HOSTED.oauth).toBeUndefined();
  });

  it("every declared variable is documented in .env.example and none is host plumbing", () => {
    const example = readFileSync(join(ROOT, ".env.example"), "utf8");
    const vars = [...HOSTED.credentialVars, ...(HOSTED.hostVars ?? []), ...(HOSTED.requiredAnyOf ?? []).flat()];
    for (const v of vars) {
      expect(example).toMatch(new RegExp(`^${v}=`, "m"));
      expect(v).not.toMatch(/^(MCP_ACCESS_KEY|PORT|PUBLIC_URL|TOKEN_DIR)$|_ALLOW_WRITE$/);
    }
  });

  it("createHostedServer throws the not-hostable reason, whatever env holds", () => {
    expect(() => createHostedServer({ KBO_DATA_DIR: "/tmp/x", KBO_ALLOW_WRITE: "true" }, { allowWrite: false })).toThrow(
      /not available on mcp\.vandam\.ai/,
    );
    expect(() => createHostedServer({}, { allowWrite: false })).toThrow(HOSTED.notHostableReason!);
  });

  it("README has the hosted section", () => {
    const readme = readFileSync(join(ROOT, "README.md"), "utf8");
    expect(readme).toContain("## Hosted on mcp.vandam.ai");
    expect(readme).toContain("https://mcp.vandam.ai/kbo/mcp");
  });
});
