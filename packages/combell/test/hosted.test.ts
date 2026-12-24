import { afterEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { HOSTED, createHostedServer } from "../src/hosted.js";
import { READ_TOOL_NAMES, WRITE_TOOL_NAMES } from "../src/tools.js";

const ROOT = join(import.meta.dirname, "..");

async function connectHosted(env: Record<string, string | undefined>) {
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
  it("HOSTED has a valid shape and every variable is documented in .env.example", () => {
    expect(HOSTED.slug).toBe("combell");
    expect(HOSTED.kind).toBe("account");
    expect(HOSTED.hostable).toBe(true);
    expect(HOSTED.notHostableReason).toBeUndefined();
    expect(HOSTED.oauth).toBeUndefined();
    expect(HOSTED.credentialVars).toEqual(["COMBELL_API_KEY", "COMBELL_API_SECRET"]);
    const example = readFileSync(join(ROOT, ".env.example"), "utf8");
    const all = [...HOSTED.credentialVars, ...(HOSTED.hostVars ?? []), ...(HOSTED.requiredAnyOf ?? []).flat()];
    for (const v of all) {
      expect(example).toMatch(new RegExp(`^#?\\s*${v}=`, "m"));
      expect(v).not.toMatch(/ALLOW_WRITE|MCP_ACCESS_KEY|^PORT$|PUBLIC_URL|TOKEN_DIR|CACHE/);
    }
    for (const group of HOSTED.requiredAnyOf ?? []) {
      expect(group.length).toBeGreaterThan(0);
      for (const v of group) expect(HOSTED.credentialVars).toContain(v);
    }
  });

  it("lists only read tools even when COMBELL_ALLOW_WRITE=1", async () => {
    const client = await connectHosted({ COMBELL_API_KEY: "k", COMBELL_API_SECRET: "s", COMBELL_ALLOW_WRITE: "1" });
    const { tools } = await client.listTools();
    const names = tools.map((t) => t.name).sort();
    expect(names).toEqual([...READ_TOOL_NAMES].sort());
    for (const w of WRITE_TOOL_NAMES) expect(names).not.toContain(w);
  });

  it("two servers with different credentials sign with their own key and do not share a cache", async () => {
    const seen: { url: string; auth: string }[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string, init: RequestInit) => {
        const headers = init.headers as Record<string, string>;
        seen.push({ url: String(input), auth: headers.Authorization ?? headers.authorization });
        return new Response(JSON.stringify([]), {
          status: 200,
          headers: { "Content-Type": "application/json", "X-Paging-Skipped": "0", "X-Paging-Take": "0", "X-Paging-TotalResults": "0" },
        });
      }),
    );
    const one = await connectHosted({ COMBELL_API_KEY: "key-one", COMBELL_API_SECRET: "secret-one" });
    const two = await connectHosted({ COMBELL_API_KEY: "key-two", COMBELL_API_SECRET: "secret-two" });
    const r1: any = await one.callTool({ name: "combell_list_domains", arguments: {} });
    const r2: any = await two.callTool({ name: "combell_list_domains", arguments: {} });
    expect(r1.isError).toBeFalsy();
    expect(r2.isError).toBeFalsy();
    expect(seen.length).toBeGreaterThanOrEqual(2);
    expect(seen.every((s) => s.url.startsWith("https://api.combell.com/v2/"))).toBe(true);
    const keys = seen.map((s) => s.auth.split(" ")[1].split(":")[0]);
    expect(keys).toContain("key-one");
    expect(keys).toContain("key-two");
    // The second caller's identical request was not answered from the first caller's cache.
    expect(keys.filter((k) => k === "key-two").length).toBe(keys.filter((k) => k === "key-one").length);
  });

  it("ignores COMBELL_BASE_URL from the caller", async () => {
    const urls: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string) => {
        urls.push(String(input));
        return new Response("[]", { status: 200, headers: { "Content-Type": "application/json" } });
      }),
    );
    const client = await connectHosted({ COMBELL_API_KEY: "k", COMBELL_API_SECRET: "s", COMBELL_BASE_URL: "https://evil.example" });
    await client.callTool({ name: "combell_list_domains", arguments: {} });
    expect(urls.length).toBeGreaterThan(0);
    expect(urls.every((u) => u.startsWith("https://api.combell.com/"))).toBe(true);
  });
});
