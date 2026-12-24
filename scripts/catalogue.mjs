// Builds the catalogue and the site (mcp.vandam.ai) from packages/*/mcp.json, guides/*.json, directory/*.json and recipes/.
// Output: catalogue.json at the root, site/index.html, site/catalogue.json, site/recipes.json, site/llms.txt,
// site/llms-full.txt, site/AGENTS.md.
// Entry status: "server" (a package in this repo), "official" or "community" (someone else's MCP server, listed in
// directory/), "guide" (no server anywhere we trust; how to call the API).
import fs from "node:fs";
import path from "node:path";

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const REPO = "https://github.com/henddwin/belgian-mcp";
const read = (f) => JSON.parse(fs.readFileSync(f, "utf8"));
const esc = (s = "") => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

const servers = fs.readdirSync(path.join(ROOT, "packages"))
  .filter((d) => fs.existsSync(path.join(ROOT, "packages", d, "mcp.json")))
  .map((d) => ({ ...read(path.join(ROOT, "packages", d, "mcp.json")), status: "server", path: `packages/${d}` }));
// Hosted endpoint per package, from its compiled src/hosted.ts (npm run build runs first on Vercel and locally).
const HOST = "https://mcp.vandam.ai";
const headerFor = (v) => "X-" + v.toLowerCase().split("_").map((w) => w[0].toUpperCase() + w.slice(1)).join("-");
async function hostedInfo(slug) {
  const f = path.join(ROOT, "packages", slug, "dist", "hosted.js");
  if (!fs.existsSync(f)) return null;
  const { HOSTED } = await import(f);
  if (!HOSTED.hostable) return { hostable: false, reason: HOSTED.notHostableReason ?? null };
  const url = slug === "belgium" ? `${HOST}/mcp` : `${HOST}/${slug}/mcp`;
  const headers = HOSTED.kind === "account" ? (HOSTED.requiredAnyOf?.[0] ?? HOSTED.credentialVars).map(headerFor) : [];
  return { hostable: true, url, kind: HOSTED.kind, headers, readOnly: true };
}
for (const s of servers) {
  const h = await hostedInfo(s.slug);
  if (h) s.hosted = h;
}

// Other people's MCP servers, official from the vendor or community, checked by date.
const directory = fs.existsSync(path.join(ROOT, "directory"))
  ? fs.readdirSync(path.join(ROOT, "directory")).filter((f) => f.endsWith(".json")).sort()
      .map((f) => {
        const d = read(path.join(ROOT, "directory", f));
        if (!["official", "community"].includes(d.kind)) throw new Error(`directory/${f}: kind must be official or community`);
        // "tools" in a directory file is a count; in the catalogue "tools" is always a list, so the count moves
        const { tools: toolCount, ...rest } = d;
        return { ...rest, tool_count: toolCount ?? null, status: d.kind, path: `directory/${f}` };
      })
  : [];
const recipes = fs.existsSync(path.join(ROOT, "recipes", "index.json")) ? read(path.join(ROOT, "recipes", "index.json")) : [];

const allGuides = fs.existsSync(path.join(ROOT, "guides"))
  ? fs.readdirSync(path.join(ROOT, "guides")).filter((f) => f.endsWith(".json"))
      .map((f) => ({ ...read(path.join(ROOT, "guides", f)), status: "guide", path: `guides/${f.replace(/\.json$/, ".md")}` }))
  : [];
// a guide whose software now has a server is superseded by it (the guide file stays as background reading)
const guides = allGuides.filter((g) => !servers.some((s) => s.slug === g.slug));
const order = ["yuki", "teamleader", "douano"];
servers.sort((a, b) => order.indexOf(a.slug) - order.indexOf(b.slug));
const all = [...servers, ...directory, ...guides];
const tools = servers.reduce((n, s) => n + (s.tools || []).length, 0);

fs.writeFileSync(path.join(ROOT, "catalogue.json"), JSON.stringify(all, null, 2) + "\n");
fs.writeFileSync(path.join(ROOT, "site", "catalogue.json"), JSON.stringify(all, null, 2) + "\n");
fs.writeFileSync(path.join(ROOT, "site", "recipes.json"), JSON.stringify(recipes, null, 2) + "\n");
if (fs.existsSync(path.join(ROOT, "AGENTS.md"))) fs.copyFileSync(path.join(ROOT, "AGENTS.md"), path.join(ROOT, "site", "AGENTS.md"));

// SITE
const arrow = '<svg viewBox="0 0 24 24" width="1em" height="1em" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 19 19 5M5 5h14v14"/></svg>';
const logoFor = (slug, name) => {
  const f = ["svg", "png"].map((x) => `logos/${slug}.${x}`).find((p) => fs.existsSync(path.join(ROOT, "site", p)));
  return f ? `<img src="/${f}" alt="" width="40" height="40" loading="lazy">` : `<span class="mono">${esc(name[0])}</span>`;
};
const day = (d) => (d ? new Date(d + "T12:00:00Z").toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }) : "");

// --- the same docs the GitHub repo has, served from the site, so every link works for agents without the repo ---
const copy = (from, to = from) => {
  const src = path.join(ROOT, from);
  if (!fs.existsSync(src)) return;
  fs.mkdirSync(path.dirname(path.join(ROOT, "site", to)), { recursive: true });
  fs.copyFileSync(src, path.join(ROOT, "site", to));
};
copy("CONVENTIONS.md");
for (const f of fs.readdirSync(path.join(ROOT, "guides")).filter((f) => f.endsWith(".md"))) copy(`guides/${f}`);
for (const r of recipes) copy(`recipes/${r.slug}.md`);
copy("skills/README.md");
copy("skills/add-belgian-tool/SKILL.md");
for (const s of servers) for (const f of ["AGENTS.md", "README.md"]) copy(`${s.path}/${f}`);

// --- group every entry by the software it is for, so one row shows every way to reach that software ---
const ALIAS = {
  "de lijn core api": "de lijn", "peppol network": "peppol", "vdab public vacancies": "vdab",
  "lightspeed retail and restaurant": "lightspeed", "lightspeed restaurant": "lightspeed", "bpost e masspost": "bpost",
  "eur lex cellar api": "eur lex", "eur lex and cellar": "eur lex", "eur lex soap webservice": "eur lex",
  "ted": "public procurement", "belgian public procurement": "public procurement",
  "collibra data intelligence platform": "collibra", "teamleader focus": "teamleader", "winbooks on web": "winbooks",
  "nbb central balance sheet office": "nbb", "kbo bce": "kbo", "belgisch staatsblad moniteur belge and justel": "staatsblad",
  "belgian federal legislation from justel": "staatsblad",
};
const keyOf = (n) => {
  let k = n.replace(/\(.*?\)/g, "").toLowerCase().replace(/\b(mcp|server|official|open data)\b/g, "").replace(/[^a-z0-9]+/g, " ").trim();
  return ALIAS[k] ?? k;
};
const RANK = { official: 0, server: 1, community: 2, guide: 3 };
const LABEL = { official: "Official", server: "VANDAM", community: "Community", guide: "Guide" };
const groups = new Map();
for (const e of all) {
  const k = keyOf(e.status === "official" || e.status === "community" ? e.software || e.name : e.name);
  if (!groups.has(k)) groups.set(k, []);
  groups.get(k).push(e);
}
const rows = [...groups.values()].map((es) => {
  es.sort((a, b) => RANK[a.status] - RANK[b.status]);
  const lead = es.find((e) => e.status === "server") ?? es.find((e) => e.status === "guide") ?? es[0];
  const name = (lead.status === "official" || lead.status === "community" ? lead.software || lead.name : lead.name).replace(/\s*\(.*\)\s*$/, "");
  return { name, slug: lead.slug, category: lead.category, summary: lead.summary, entries: es };
}).sort((a, b) => a.name.localeCompare(b.name, "en", { sensitivity: "base" }));

function connectLine(e) {
  if (e.status === "server") {
    if (e.hosted?.hostable) {
      const h = (e.hosted.headers ?? []).map((x) => ` \\\n  --header "${x}: …"`).join("");
      return `claude mcp add --transport http ${e.slug} ${e.hosted.url}${h}`;
    }
    return `claude mcp add ${e.slug} -- node belgian-mcp/${e.path}/dist/stdio.js`;
  }
  if (e.status === "guide") return null;
  if (e.endpoint) return `claude mcp add --transport http ${e.slug} ${e.endpoint}`;
  if (e.install) return `claude mcp add ${e.slug} -- ${e.install}`;
  return null;
}
function routeHtml(e) {
  const line = connectLine(e);
  const facts = [];
  if (e.status === "server") {
    facts.push(`${(e.tools || []).length} tools`, e.hosted?.hostable ? "hosted, read-only" : "run it yourself", e.auth);
  } else if (e.status !== "guide") {
    facts.push(e.maintainer, e.auth, e.access === "read" ? "read-only" : e.access === "read-write" ? "reads and writes" : null, e.tool_count ? `${e.tool_count} tools` : null, e.license);
  }
  const link =
    e.status === "server" ? `/${e.path}/README.md` : e.status === "guide" ? `/${e.path}` : e.docs || e.repo || e.source;
  const linkText = e.status === "server" ? "Setup" : e.status === "guide" ? "Read the guide" : "Docs";
  return `<div class="route" data-kind="${e.status}">
<p class="route-kind"><span class="k-${e.status}">${LABEL[e.status]}</span>${e.status === "official" || e.status === "community" ? ` ${esc(e.name)}` : ""}</p>
${e.summary ? `<p class="route-sum">${esc(e.summary)}</p>` : ""}
${line ? `<pre class="cmd"><code>${esc(line)}</code></pre>` : ""}
<p class="route-meta">${facts.filter(Boolean).map(esc).join(" · ")}${e.verified_on ? ` · checked ${day(e.verified_on)}` : ""} · <a href="${esc(link)}">${linkText}</a></p>
</div>`;
}
function rowHtml(r) {
  const counts = {};
  for (const e of r.entries) counts[e.status] = (counts[e.status] ?? 0) + 1;
  const parts = ["official", "server", "community", "guide"].filter((k) => counts[k]).map((k) =>
    k === "community" ? `${counts[k]} community` : LABEL[k]);
  const text = [r.name, r.category, ...r.entries.map((e) => `${e.name} ${e.software ?? ""} ${e.maintainer ?? ""} ${e.summary ?? ""}`)].join(" ").toLowerCase();
  return `<details class="sw" id="${esc(r.slug)}" data-kinds="${Object.keys(counts).join(" ")}" data-text="${esc(text)}">
<summary><div class="logo">${logoFor(r.slug, r.name)}</div><div class="sw-name"><h3>${esc(r.name)}</h3><p>${esc(r.category)}</p></div>
<p class="sw-routes">${parts.join(" · ")}</p><span class="sw-open" aria-hidden="true">+</span></summary>
<div class="routes">${r.entries.map(routeHtml).join("")}</div></details>`;
}

const ownCount = servers.length, officialCount = directory.filter((d) => d.kind === "official").length,
  communityCount = directory.filter((d) => d.kind === "community").length;
const prompt = `Read ${HOST}/llms.txt, then connect me to our accounting software.`;
const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Belgian software library · VANDAM</title>
<meta name="description" content="An open collection for AI agents: every MCP server for the software Belgian companies run on, the kit to build the missing ones, and recipes that combine them.">
<link rel="icon" href="/favicon.svg" type="image/svg+xml"><link rel="stylesheet" href="/site.css">
<link rel="alternate" type="text/plain" href="/llms.txt" title="llms.txt"></head>
<body>
<header class="bar"><a class="wordmark" href="https://vandam.ai">VANDAM</a><span class="bar-name">Belgian software library</span>
<nav class="bar-nav"><a href="#directory">Directory</a><a href="#build">Build</a><a href="#recipes">Recipes</a><a href="#hosted">Hosted</a></nav>
<a class="bar-gh" href="${REPO}">GitHub ${arrow}</a></header>
<main>
<section class="hero wrap">
<h1>Belgian software,<br><em>ready for your agents.</em></h1>
<div class="hero-side"><p class="lead">An open collection for AI agents: every MCP server for the software Belgian companies run on, the kit to build the ones that are missing, and recipes that combine them.</p>
<p class="stats"><span><strong>${rows.length}</strong> tools covered</span><span><strong>${ownCount + officialCount + communityCount}</strong> servers</span><span><strong>${recipes.length}</strong> recipes</span></p></div>
<div class="ask" data-reveal><p class="ask-label">Give your agent one line</p>
<div class="ask-box"><code id="prompt">${esc(prompt)}</code><button type="button" data-copy="#prompt">Copy</button></div>
<p class="ask-label ask-second">Or connect one URL. It checks Belgian numbers, finds the right server for any tool below and reads the recipes.</p>
<div class="ask-box"><code id="connect">claude mcp add --transport http belgium ${HOST}/mcp</code><button type="button" data-copy="#connect">Copy</button></div></div>
</section>

<section class="wrap block" id="directory"><h2>Directory</h2>
<p class="block-lead">Every MCP server we found for Belgian business software, with what we checked and when. Where the vendor runs its own server, we point to it first. We build our own only where none exists.</p>
<div class="filter"><input type="search" id="q" placeholder="Search ${rows.length} tools, for example Peppol, Yuki or payroll" aria-label="Search the directory">
<div class="kinds" role="group" aria-label="Show">${[["all", "All"], ["official", `Official ${officialCount}`], ["server", `VANDAM ${ownCount}`], ["community", `Community ${communityCount}`], ["guide", `Guides ${guides.length}`]].map(([k, t], i) => `<button type="button" data-kind="${k}"${i === 0 ? ' aria-pressed="true"' : ' aria-pressed="false"'}>${t}</button>`).join("")}</div></div>
<div class="sws">${rows.map(rowHtml).join("")}</div>
<p class="none" hidden>Nothing matches. <a href="#build">Build it</a> or <a href="${REPO}/issues/new">tell us what is missing</a>.</p>
<p class="legend"><strong>Official</strong> is published by the company behind the software. <strong>VANDAM</strong> is a server in this library, open source and hosted read-only on ${HOST.replace("https://", "")}. <strong>Community</strong> is someone else's open-source server; read its code before giving it your keys. <strong>Guide</strong> explains how to reach software that has no server we trust.</p>
</section>

<section class="wrap block how" id="build"><h2>Build what is missing</h2>
<p class="block-lead">Point your agent at the kit and it can add a Belgian tool in the same shape as everything here, from the vendor's own docs.</p>
<ol>
<li><h3>Start from the template</h3><p>A working server with read tools, a write switch, offline tests and the hosting adapter. Every place to change is marked.</p><a class="go-link" href="${REPO}/tree/main/templates/server">templates/server ${arrow}</a></li>
<li><h3>Follow the skill</h3><p>Check the directory first, read the vendor's API docs, build read tools, verify every endpoint and open a pull request.</p><a class="go-link" href="/skills/add-belgian-tool/SKILL.md">add-belgian-tool ${arrow}</a></li>
<li><h3>Know the Belgian basics</h3><p>Enterprise and VAT numbers, OGM, PCMN, VAT rates, Peppol, CODA, legal forms. Most mistakes on Belgian data start here.</p><a class="go-link" href="/guides/belgium.md">guides/belgium.md ${arrow}</a></li>
</ol>
<div class="ask-box kit-box"><code id="kit">Read ${HOST}/skills/add-belgian-tool/SKILL.md and add [software] to the Belgian software library.</code><button type="button" data-copy="#kit">Copy</button></div>
</section>

<section class="wrap block" id="recipes"><h2>Recipes</h2>
<p class="block-lead">Questions that cross systems, worked out step by step: which servers, which tool calls, how to join the data and what never to do without asking.</p>
<div class="gds">${recipes.map((r) => `<a class="gd" href="/recipes/${esc(r.slug)}.md" data-reveal>
<div class="logo"><span class="mono">${esc(String(recipes.indexOf(r) + 1))}</span></div><div><h3>${esc(r.title)}</h3><p>${esc(r.summary)}</p></div><p class="cat">${esc(r.servers.join(", "))}</p><span class="out">${arrow}</span></a>`).join("")}</div>
</section>

<section class="wrap block how" id="hosted"><h2>Hosted for you</h2>
<p class="block-lead">Every server in this library also runs on ${HOST.replace("https://", "")}, read-only. Nothing you send is stored.</p>
<ol>
<li><h3>Public data, open</h3><p>Tenders, legislation, addresses, grid data and holidays answer without a key.</p><pre class="cmd"><code>${HOST}/e-procurement/mcp</code></pre></li>
<li><h3>Your own account, your own key</h3><p>Send your credentials as headers on every call. They are used for that call and then forgotten.</p><pre class="cmd"><code>${HOST}/yuki/mcp\nX-Yuki-Access-Key: …\nX-Yuki-Administration-Id: …</code></pre></li>
<li><h3>VANDAM clients, one URL</h3><p>All of your connected tools behind one private link that works in Claude and ChatGPT, set up with you.</p><a class="go-link" href="https://vandam.ai">vandam.ai ${arrow}</a></li>
</ol></section>

<section class="wrap block" id="machine"><h2>For agents</h2>
<p class="block-lead">Everything on this page, in formats an agent reads without a browser.</p>
<div class="gds">${[
  ["/llms.txt", "llms.txt", "The map of this collection with a link to every server, guide, recipe and the build kit."],
  ["/llms-full.txt", "llms-full.txt", "The whole collection in one file: instructions, Belgian basics, conventions, the skill, recipes and every server's notes."],
  ["/catalogue.json", "catalogue.json", "Every entry with its status, endpoint or install command, auth, access, tools and the date we checked it."],
  ["/recipes.json", "recipes.json", "The recipes with the servers each one needs."],
  ["/AGENTS.md", "AGENTS.md", "Start here: how to pick a server and the read-only rule."],
].map(([href, t, d]) => `<a class="gd" href="${href}"><div class="logo"><span class="mono ext">${t.split(".").pop()}</span></div><div><h3>${t}</h3><p>${d}</p></div><p class="cat"></p><span class="out">${arrow}</span></a>`).join("")}</div>
</section>

<section class="wrap block foot"><p>Missing something, or found an entry that is wrong? Open a pull request or an issue on <a href="${REPO}">GitHub</a>. People and agents are both welcome, as long as the change follows the <a href="/CONVENTIONS.md">conventions</a>.</p>
<p>MIT licence. Made by <a href="https://vandam.ai">VANDAM</a>. Not affiliated with the vendors listed; their names are used to describe what each server connects to.</p></section>
</main>
<script>
document.querySelectorAll('[data-copy]').forEach(b=>b.addEventListener('click',()=>{navigator.clipboard.writeText(document.querySelector(b.dataset.copy).textContent);b.textContent='Copied';setTimeout(()=>b.textContent='Copy',1600)}));
const io=new IntersectionObserver(es=>es.forEach(e=>{if(e.isIntersecting){e.target.classList.add('in');io.unobserve(e.target)}}),{rootMargin:'0px 0px -8% 0px'});
document.querySelectorAll('[data-reveal]').forEach(el=>io.observe(el));
const q=document.getElementById('q'),rowsEl=[...document.querySelectorAll('.sw')],none=document.querySelector('.none');let kind='all';
function apply(){const w=q.value.toLowerCase().trim().split(/\\s+/).filter(Boolean);let n=0;
rowsEl.forEach(r=>{const ok=(kind==='all'||r.dataset.kinds.split(' ').includes(kind))&&w.every(x=>r.dataset.text.includes(x));r.hidden=!ok;if(ok)n++;
r.querySelectorAll('.route').forEach(x=>x.hidden=kind!=='all'&&x.dataset.kind!==kind)});none.hidden=n>0}
q.addEventListener('input',apply);
document.querySelectorAll('.kinds button').forEach(b=>b.addEventListener('click',()=>{kind=b.dataset.kind;document.querySelectorAll('.kinds button').forEach(x=>x.setAttribute('aria-pressed',x===b));apply()}));
if(location.hash){const t=document.getElementById(location.hash.slice(1));if(t&&t.tagName==='DETAILS')t.open=true}
</script>
</body></html>
`;
fs.writeFileSync(path.join(ROOT, "site", "index.html"), html);

// --- llms.txt: the map; llms-full.txt: everything in one file ---
const routeText = (e) => {
  if (e.status === "server") return `VANDAM server, ${(e.tools || []).length} tools${e.hosted?.hostable ? `, hosted read-only at ${e.hosted.url}${e.hosted.headers?.length ? ` (send ${e.hosted.headers.join(", ")})` : ""}` : ", run it yourself"}: ${HOST}/${e.path}/AGENTS.md`;
  if (e.status === "guide") return `guide: ${HOST}/${e.path}`;
  return `${e.status} (${e.maintainer}): ${e.endpoint ?? e.install ?? e.repo ?? e.docs}${e.auth ? `, auth ${e.auth}` : ""}${e.access ? `, ${e.access}` : ""}`;
};
const llms = `# Belgian software library

> An open collection for AI agents working with the software Belgian companies run on: a checked directory of official, community and VANDAM MCP servers (${rows.length} tools), a kit to build missing servers, and recipes that combine them. Open source (MIT) at ${REPO}. Everything in the library is read-only by default.

Start with [AGENTS.md](${HOST}/AGENTS.md). Connect [${HOST}/mcp](${HOST}/mcp) (keyless, streamable HTTP) to search this directory, read recipes and check Belgian enterprise, VAT, IBAN and OGM numbers from inside your agent.

## Start
- [AGENTS.md](${HOST}/AGENTS.md): how to pick a server, the read-only rule
- [Belgian business basics](${HOST}/guides/belgium.md): enterprise and VAT numbers, OGM, PCMN, VAT, Peppol, CODA, legal forms
- [catalogue.json](${HOST}/catalogue.json): every entry as data (status, endpoint, install, auth, access, tools, checked date)
- [llms-full.txt](${HOST}/llms-full.txt): this whole collection in one file

## Build
- [Skill: add a Belgian tool](${HOST}/skills/add-belgian-tool/SKILL.md): check the directory, read the vendor docs, build, verify, open a pull request
- [Template server](${REPO}/tree/main/templates/server): working package with every change point marked
- [Conventions](${HOST}/CONVENTIONS.md)

## Recipes
${recipes.map((r) => `- [${r.title}](${HOST}/recipes/${r.slug}.md): ${r.summary} Servers: ${r.servers.join(", ")}.`).join("\n")}

## Directory
Official servers are listed first; community servers are third-party code.
${rows.map((r) => `- ${r.name} (${r.category})\n${r.entries.map((e) => `  - ${routeText(e)}`).join("\n")}`).join("\n")}

## Optional
- [Hosting on mcp.vandam.ai](${REPO}/tree/main/hosted): public data open at /<slug>/mcp, own credentials as X-<VAR> headers, nothing stored
`;
fs.writeFileSync(path.join(ROOT, "site", "llms.txt"), llms);

const section = (title, file) => (fs.existsSync(path.join(ROOT, file)) ? `\n\n---\n\n# ${title} (${file})\n\n${fs.readFileSync(path.join(ROOT, file), "utf8").trim()}` : "");
const full = [
  llms.trim(),
  section("Start here", "AGENTS.md"),
  section("Belgian business basics", "guides/belgium.md"),
  section("Conventions", "CONVENTIONS.md"),
  section("Skill: add a Belgian tool", "skills/add-belgian-tool/SKILL.md"),
  ...recipes.map((r) => section(`Recipe: ${r.title}`, `recipes/${r.slug}.md`)),
  ...servers.map((s) => section(`Server: ${s.name}`, `${s.path}/AGENTS.md`)),
  ...guides.map((g) => section(`Guide: ${g.name}`, g.path)),
].join("") + "\n";
fs.writeFileSync(path.join(ROOT, "site", "llms-full.txt"), full);
console.log(`site: ${rows.length} tools, ${ownCount} VANDAM servers (${tools} tools), ${officialCount} official, ${communityCount} community, ${guides.length} guides, ${recipes.length} recipes; llms-full ${Math.round(full.length / 1024)} KB`);

const readme = `# Belgian software library

An open collection for AI agents working with the software Belgian companies run on. Browse it at **[mcp.vandam.ai](https://mcp.vandam.ai)**, or point your agent at [AGENTS.md](AGENTS.md) or [llms.txt](https://mcp.vandam.ai/llms.txt).

MCP (Model Context Protocol) is the standard way AI agents such as Claude, ChatGPT and Cursor connect to software.

- **Directory:** ${officialCount + communityCount} official and community MCP servers for ${rows.length} tools, each checked by date, in [directory/](directory). Official servers come first.
- **Servers:** ${ownCount} open-source servers in [packages/](packages) (${tools} tools) for software without an official server, also hosted read-only at mcp.vandam.ai.
- **Build kit:** a [template server](templates/server) and the [add-a-Belgian-tool skill](skills/add-belgian-tool/SKILL.md).
- **Recipes:** ${recipes.length} worked flows across servers in [recipes/](recipes).
- **Guides:** ${guides.length} for software with no server we trust, plus [Belgian business basics](guides/belgium.md).

## Servers in this library

Every server is read-only by default. Tools that change data only exist when you set \`<SLUG>_ALLOW_WRITE=1\`.

| Software | Category | Tools | Hosted | Access |
| --- | --- | --- | --- | --- |
${servers.map((s) => `| [${s.name}](${s.path}) | ${s.category} | ${(s.tools || []).length} | ${s.hosted?.hostable ? `\`${s.hosted.url.replace("https://", "")}\`` : "no"} | ${s.auth} |`).join("\n")}

## Official and community servers

| Software | Kind | Maintainer | Connect |
| --- | --- | --- | --- |
${directory.slice().sort((a, b) => RANK[a.kind] - RANK[b.kind] || a.software.localeCompare(b.software)).map((d) => `| ${d.software} | ${d.kind} | ${d.maintainer} | ${d.endpoint ? `\`${d.endpoint}\`` : d.install ? `\`${d.install}\`` : `[docs](${d.docs || d.repo})`} |`).join("\n")}

## Guides

| Software | Category | What an agent can do |
| --- | --- | --- |
${guides.map((g) => `| [${g.name}](${g.path}) | ${g.category} | ${g.summary} |`).join("\n")}

## Recipes

${recipes.map((r) => `- [${r.title}](recipes/${r.slug}.md): ${r.summary}`).join("\n")}

## Run a server yourself

\`\`\`bash
git clone ${REPO}
cd belgian-mcp && npm install && npm run build
claude mcp add yuki -e YUKI_ACCESS_KEY=… -e YUKI_ADMINISTRATION_ID=… -- node packages/yuki/dist/stdio.js
\`\`\`

## Contribute

Every server, guide and directory entry follows [CONVENTIONS.md](CONVENTIONS.md). \`npm run catalogue\` rebuilds this README, [catalogue.json](catalogue.json) and the site. Agents can follow [the skill](skills/add-belgian-tool/SKILL.md) end to end.

MIT licence. Made by [VANDAM](https://vandam.ai). Not affiliated with the vendors listed.
`;
fs.writeFileSync(path.join(ROOT, "README.md"), readme);
