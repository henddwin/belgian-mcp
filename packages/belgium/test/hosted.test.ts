import { afterEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { HOSTED, createHostedServer } from "../src/hosted.js";
import { TOOL_NAMES } from "../src/tools.js";
import { loadCatalogue } from "../src/catalogue.js";
import { CATALOGUE_SNAPSHOT } from "../src/data/catalogue-snapshot.js";

const ROOT = join(import.meta.dirname, "..");

async function connect(env: Record<string, string | undefined>) {
  const server = createHostedServer(env, { allowWrite: false });
  const [a, b] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "test", version: "1.0.0" });
  await Promise.all([server.connect(a), client.connect(b)]);
  return client;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("hosted adapter", () => {
  it("has a valid HOSTED spec for a keyless public server", () => {
    expect(HOSTED.slug).toBe("belgium");
    expect(HOSTED.kind).toBe("public");
    expect(HOSTED.hostable).toBe(true);
    expect(HOSTED.notHostableReason).toBeUndefined();
    expect(HOSTED.oauth).toBeUndefined();
    const example = readFileSync(join(ROOT, ".env.example"), "utf8");
    const vars = [...HOSTED.credentialVars, ...(HOSTED.hostVars ?? []), ...(HOSTED.requiredAnyOf ?? []).flat()];
    for (const v of vars) expect(example).toContain(v);
    expect(HOSTED.credentialVars).toEqual([]);
  });

  it("lists only read-only tools, even when env asks for writes", async () => {
    const client = await connect({ BELGIUM_ALLOW_WRITE: "true" });
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual([...TOOL_NAMES].sort());
    for (const t of tools) {
      expect(t.annotations?.readOnlyHint).toBe(true);
      expect(t.annotations?.destructiveHint).toBe(false);
    }
  });

  it("calls no upstream and keeps servers independent", async () => {
    const fetchSpy = vi.fn(async () => new Response("{}"));
    vi.stubGlobal("fetch", fetchSpy);
    const a = await connect({ X: "one" });
    const b = await connect({ X: "two" });
    const ra: any = await a.callTool({ name: "belgium_validate_vat_number", arguments: { vat_number: "BE0123456749" } });
    const rb: any = await b.callTool({ name: "belgium_get_software", arguments: { slug: CATALOGUE_SNAPSHOT.entries[0].slug } });
    expect(ra.isError).toBeFalsy();
    expect(rb.isError).toBeFalsy();
    expect(JSON.parse(rb.content[0].text).slug).toBe(CATALOGUE_SNAPSHOT.entries[0].slug);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("bundles the same catalogue as catalogue.json", () => {
    expect(CATALOGUE_SNAPSHOT).toEqual(loadCatalogue(join(ROOT, "catalogue.json")));
  });

  it("does not read process.env or the disk", () => {
    const src = readFileSync(join(ROOT, "src", "hosted.ts"), "utf8");
    expect(src).not.toMatch(/process\.env|node:fs|loadCatalogue\(|ALLOW_WRITE/);
  });
});
