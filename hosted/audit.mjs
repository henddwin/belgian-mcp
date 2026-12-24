// Runtime audit: build every hosted server with process.env and fs trapped; list tools; flag env reads, disk use, write tools.
import fs from "node:fs";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
const { MODULES } = await import("./dist/registry.js");

const envReads = new Set(); const fsCalls = [];
const realEnv = process.env;
const IGNORE = new Set(["NODE_ENV","NODE_DEBUG","DEBUG","TZ","NODE_OPTIONS","FORCE_COLOR","NO_COLOR","NODE_V8_COVERAGE","UNDICI_NO_FG"]);
process.env = new Proxy(realEnv, { get(t, k) { if (typeof k === "string" && !IGNORE.has(k)) envReads.add(`${current}:${k}`); return t[k]; } });
let current = "-";
for (const fn of ["readFileSync","writeFileSync","existsSync","mkdirSync","openSync","readdirSync","statSync","renameSync"]) {
  const orig = fs[fn]; fs[fn] = (...a) => { if (current !== "-") fsCalls.push(`${current}:${fn}(${String(a[0]).slice(-60)})`); return orig(...a); };
}
const mem = new Map();
const store = () => ({ read: async () => mem.get("t") ?? null, write: async (v) => void mem.set("t", v), withLock: async (f) => f() });
let total = 0;
for (const [slug, mod] of Object.entries(MODULES)) {
  current = slug;
  if (!mod.HOSTED.hostable) { console.log(`${slug.padEnd(20)} not hostable: ${mod.HOSTED.notHostableReason}`); continue; }
  const env = {}; for (const v of [...(mod.HOSTED.requiredAnyOf?.[0] ?? []), ...(mod.HOSTED.hostVars ?? [])]) env[v] = /_ID$/.test(v) ? "12345" : "dummy-value-1234567890";
  env[`${slug.toUpperCase().replace(/-/g,"_")}_ALLOW_WRITE`] = "1";
  try {
    const s = mod.createHostedServer(env, { allowWrite: false, tokenStore: mod.HOSTED.oauth ? store() : undefined });
    const [a, b] = InMemoryTransport.createLinkedPair(); const c = new Client({ name: "audit", version: "0" });
    await s.connect(a); await c.connect(b);
    const tools = (await c.listTools()).tools;
    const writes = tools.filter((t) => /^Writes:/.test(t.description ?? "") || t.annotations?.readOnlyHint === false);
    total += tools.length;
    console.log(`${slug.padEnd(20)} ${String(tools.length).padStart(3)} tools  writes=${writes.length}${writes.length ? " " + writes.map(t=>t.name).join(","):""}`);
    await c.close(); await s.close();
  } catch (e) { console.log(`${slug.padEnd(20)} ERROR ${e.message}`); }
}
current = "-";
console.log(`\ntotal hosted tools: ${total}`);
console.log("env reads:", [...envReads].join(" ") || "none");
console.log("fs calls:", fsCalls.join(" ") || "none");
