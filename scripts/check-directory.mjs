// Checks every directory/<slug>.json against CONVENTIONS.md. Exit 1 on any problem.
import fs from "node:fs";
import path from "node:path";

const dir = new URL("../directory/", import.meta.url).pathname;
const KEYS = ["slug", "name", "software", "vendor", "category", "kind", "maintainer", "endpoint", "transport", "install", "repo",
  "docs", "auth", "access", "tools", "license", "belgian_relevance", "summary", "verified_on", "source", "unverified"];
const AUTH = ["oauth", "oauth-dcr", "oauth-cimd", "api-key", "none", "other"];
const problems = [];
const endpoints = new Map();
const repos = new Map();
for (const f of fs.readdirSync(dir).filter((f) => f.endsWith(".json")).sort()) {
  const bad = (m) => problems.push(`${f}: ${m}`);
  let e;
  try { e = JSON.parse(fs.readFileSync(path.join(dir, f), "utf8")); } catch (err) { bad(`invalid JSON (${err.message})`); continue; }
  for (const k of KEYS) if (!(k in e)) bad(`missing ${k}`);
  for (const k of Object.keys(e)) if (!KEYS.includes(k)) bad(`unknown key ${k}`);
  if (e.slug !== f.replace(/\.json$/, "")) bad(`slug ${e.slug} does not match file name`);
  if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(e.slug ?? "")) bad("slug must be lowercase with hyphens");
  if (!["official", "community"].includes(e.kind)) bad(`kind ${e.kind}`);
  if (!AUTH.includes(e.auth)) bad(`auth ${e.auth}`);
  if (!["read", "read-write"].includes(e.access)) bad(`access ${e.access}`);
  if (!Array.isArray(e.transport)) bad("transport must be a list");
  else if (!e.transport.length && !(e.unverified ?? []).some((u) => /transport/i.test(u))) bad("empty transport needs an unverified note saying why");
  if (!Array.isArray(e.unverified)) bad("unverified must be a list");
  if (e.tools !== null && !Number.isInteger(e.tools)) bad("tools must be an integer or null");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(e.verified_on ?? "")) bad("verified_on must be YYYY-MM-DD");
  if (!/^https:\/\//.test(e.source ?? "")) bad("source must be an https URL");
  // an official server whose URL only shows inside the customer's account is still listed, with its docs page
  if (!e.endpoint && !e.install && !e.repo && !(e.kind === "official" && e.docs)) bad("needs an endpoint, an install command, a repo or (official) a docs page");
  if (e.kind === "community" && !e.repo && !e.endpoint) bad("community entries need a repo or a hosted endpoint");
  for (const k of ["name", "software", "vendor", "category", "belgian_relevance", "summary"]) if (!e[k] || typeof e[k] !== "string") bad(`${k} must be text`);
  if (e.endpoint) { if (endpoints.has(e.endpoint)) bad(`same endpoint as ${endpoints.get(e.endpoint)}`); endpoints.set(e.endpoint, f); }
  if (e.repo) { const r = e.repo.toLowerCase().replace(/\/$/, ""); if (repos.has(r) && !(e.kind === "official" && repos.get(r).kind === "official")) bad(`same repo as ${repos.get(r).f}`); repos.set(r, { f, kind: e.kind }); }
}
if (problems.length) { console.error(problems.join("\n")); process.exit(1); }
console.log(`directory ok: ${fs.readdirSync(dir).filter((f) => f.endsWith(".json")).length} entries`);
