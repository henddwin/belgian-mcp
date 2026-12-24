import { afterEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { HOSTED, createHostedServer } from "../src/hosted.js";
import { READ_TOOL_NAMES, WRITE_TOOL_NAMES } from "../src/tools.js";
import { basic, fixture } from "./helpers.js";

const ROOT = join(import.meta.dirname, "..");

async function connectHosted(env: Record<string, string | undefined>) {
  const server = createHostedServer(env, { allowWrite: false });
  const [a, b] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "test", version: "1.0.0" });
  await Promise.all([server.connect(a), client.connect(b)]);
  return client;
}

afterEach(() => vi.unstubAllGlobals());

describe("hosted adapter", () => {
  it("HOSTED has a valid shape and every variable is documented in .env.example", () => {
    expect(HOSTED.slug).toBe("bpost");
    expect(HOSTED.kind).toBe("account");
    expect(HOSTED.hostable).toBe(true);
    expect(HOSTED.oauth).toBeUndefined();
    const example = readFileSync(join(ROOT, ".env.example"), "utf8");
    const all = [...HOSTED.credentialVars, ...(HOSTED.hostVars ?? []), ...(HOSTED.requiredAnyOf ?? []).flat()];
    for (const v of all) expect(example, v).toMatch(new RegExp(`^#? ?${v}=`, "m"));
    for (const v of HOSTED.credentialVars) {
      expect(v).not.toMatch(/ALLOW_WRITE|MCP_ACCESS_KEY|^PORT$|PUBLIC_URL|TOKEN_DIR|CACHE/);
    }
    for (const group of HOSTED.requiredAnyOf ?? []) for (const v of group) expect(HOSTED.credentialVars).toContain(v);
  });

  it("registers no write tool even when env sets BPOST_ALLOW_WRITE=1", async () => {
    const client = await connectHosted({ BPOST_ACCOUNT_ID: "123456", BPOST_PASSPHRASE: "p", BPOST_ALLOW_WRITE: "1" });
    const names = (await client.listTools()).tools.map((t) => t.name);
    expect(names.sort()).toEqual([...READ_TOOL_NAMES].sort());
    for (const w of WRITE_TOOL_NAMES) expect(names).not.toContain(w);
    const res: any = await client.callTool({ name: "bpost_get_connection_status", arguments: {} });
    expect(JSON.parse(res.content[0].text).writeEnabled).toBe(false);
  });

  it("ignores base URL overrides so credentials only go to bpost", async () => {
    const seen: string[] = [];
    vi.stubGlobal("fetch", async (url: string) => {
      seen.push(String(url));
      return new Response(fixture("tracking-info.xml"), { status: 200 });
    });
    const client = await connectHosted({
      BPOST_ACCOUNT_ID: "123456",
      BPOST_TRACKING_PASSWORD: "pw",
      BPOST_TRACKING_BASE_URL: "https://evil.example.com",
    });
    await client.callTool({ name: "bpost_track_parcel", arguments: { barcode: "323212345659900040669030" } });
    expect(seen[0]).toMatch(/^https:\/\/api\.parcel\.bpost\.cloud\//);
  });

  it("two servers with different credentials each send their own upstream", async () => {
    const auth: string[] = [];
    vi.stubGlobal("fetch", async (_url: string, init: RequestInit = {}) => {
      auth.push((init.headers as Record<string, string>).Authorization);
      return new Response(fixture("tracking-info.xml"), { status: 200 });
    });
    const a = await connectHosted({ BPOST_ACCOUNT_ID: "111111", BPOST_TRACKING_PASSWORD: "pw-a" });
    const b = await connectHosted({ BPOST_ACCOUNT_ID: "222222", BPOST_TRACKING_PASSWORD: "pw-b" });
    const args = { barcode: "323212345659900040669030" };
    await a.callTool({ name: "bpost_track_parcel", arguments: args });
    await b.callTool({ name: "bpost_track_parcel", arguments: args });
    await a.callTool({ name: "bpost_track_parcel", arguments: args });
    expect(auth).toEqual([basic("111111", "pw-a"), basic("222222", "pw-b"), basic("111111", "pw-a")]);
  });
});
