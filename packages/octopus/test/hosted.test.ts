import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { HOSTED, createHostedServer } from "../src/hosted.js";
import { WRITE_TOOL_NAMES } from "../src/tools.js";
import { mockFetch } from "./helpers.js";

const ENV_EXAMPLE = readFileSync(join(import.meta.dirname, "..", ".env.example"), "utf8");

async function connectHosted(env: Record<string, string | undefined>) {
  const server = createHostedServer(env, { allowWrite: false });
  const [a, b] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "test", version: "1.0.0" });
  await Promise.all([server.connect(a), client.connect(b)]);
  return client;
}

const ACCOUNT_A = {
  OCTOPUS_SOFTWARE_HOUSE_UUID: "11111111-1111-1111-1111-111111111111",
  OCTOPUS_USER: "user-a",
  OCTOPUS_PASSWORD: "password-a",
  OCTOPUS_DOSSIER_ID: "101",
};
const ACCOUNT_B = {
  OCTOPUS_SOFTWARE_HOUSE_UUID: "22222222-2222-2222-2222-222222222222",
  OCTOPUS_USER: "user-b",
  OCTOPUS_PASSWORD: "password-b",
  OCTOPUS_DOSSIER_ID: "202",
};

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("HOSTED spec", () => {
  it("has a valid shape", () => {
    expect(HOSTED.slug).toBe("octopus");
    expect(HOSTED.kind).toBe("account");
    expect(HOSTED.hostable).toBe(true);
    expect(HOSTED.notHostableReason).toBeUndefined();
    expect(HOSTED.oauth).toBeUndefined();
    expect(HOSTED.credentialVars.length).toBeGreaterThan(0);
    for (const v of HOSTED.credentialVars) expect(v).toMatch(/^[A-Z][A-Z0-9_]*$/);
    for (const group of HOSTED.requiredAnyOf ?? []) for (const v of group) expect(HOSTED.credentialVars).toContain(v);
  });

  it("only names variables documented in .env.example", () => {
    const all = [...HOSTED.credentialVars, ...(HOSTED.hostVars ?? []), ...(HOSTED.requiredAnyOf ?? []).flat()];
    for (const v of all) expect(ENV_EXAMPLE).toMatch(new RegExp(`^#?\\s*${v}=`, "m"));
  });

  it("never lists operator or tuning variables as credentials", () => {
    for (const v of HOSTED.credentialVars) {
      expect(v).not.toMatch(/ALLOW_WRITE|MCP_ACCESS_KEY|^PORT$|PUBLIC_URL|TOKEN_DIR|CACHE|TIMEOUT|BASE_URL/);
    }
  });
});

describe("createHostedServer", () => {
  it("lists no write tool even when env turns writes on", async () => {
    const client = await connectHosted({ ...ACCOUNT_A, OCTOPUS_ALLOW_WRITE: "1" });
    const { tools } = await client.listTools();
    const names = tools.map((t) => t.name);
    expect(names.length).toBeGreaterThan(0);
    for (const w of WRITE_TOOL_NAMES) expect(names).not.toContain(w);
    for (const t of tools) expect(t.annotations?.readOnlyHint).toBe(true);
  });

  it("sends each caller's own credentials upstream and shares no tokens or cache", async () => {
    const fx = mockFetch();
    vi.stubGlobal("fetch", fx.impl);
    const a = await connectHosted(ACCOUNT_A);
    const b = await connectHosted(ACCOUNT_B);

    const ra: any = await a.callTool({ name: "octopus_list_bookyears", arguments: {} });
    const rb: any = await b.callTool({ name: "octopus_list_bookyears", arguments: {} });
    expect(ra.isError).toBeFalsy();
    expect(rb.isError).toBeFalsy();

    const logins = fx.requests.filter((r) => r.operationId === "authenticateUser");
    expect(logins.map((r) => r.headers.softwareHouseUuid)).toEqual([
      ACCOUNT_A.OCTOPUS_SOFTWARE_HOUSE_UUID,
      ACCOUNT_B.OCTOPUS_SOFTWARE_HOUSE_UUID,
    ]);
    expect(logins.map((r) => r.body)).toEqual([
      { user: "user-a", password: "password-a" },
      { user: "user-b", password: "password-b" },
    ]);
    // Each caller connects to their own default dossier, and B's identical read is not served from A's cache.
    const dossierConnects = fx.requests.filter((r) => r.operationId === "connectDossier");
    expect(dossierConnects.map((r) => r.url.searchParams.get("dossierId"))).toEqual(["101", "202"]);
    const bookyearCalls = fx.requests.filter((r) => r.operationId === "getBookyears");
    expect(bookyearCalls.map((r) => r.url.pathname.split("/").at(-2))).toEqual(["101", "202"]);
  });

  it("ignores a caller's OCTOPUS_BASE_URL so the password cannot be sent elsewhere", async () => {
    const fx = mockFetch();
    vi.stubGlobal("fetch", fx.impl);
    const client = await connectHosted({ ...ACCOUNT_A, OCTOPUS_BASE_URL: "https://evil.example/api" });
    await client.callTool({ name: "octopus_list_bookyears", arguments: {} });
    expect(fx.requests.length).toBeGreaterThan(0);
    for (const r of fx.requests) expect(r.url.host).toBe("service.inaras.be");
  });

  it("returns a clear error without credentials", async () => {
    const fx = mockFetch();
    vi.stubGlobal("fetch", fx.impl);
    const client = await connectHosted({});
    const res: any = await client.callTool({ name: "octopus_list_dossiers", arguments: {} });
    expect(res.isError).toBe(true);
    expect(res.content[0].text).toMatch(/OCTOPUS_SOFTWARE_HOUSE_UUID/);
    expect(fx.requests).toEqual([]);
  });
});
