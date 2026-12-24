// Builds the catalogue and the site (mcp.vandam.ai) from packages/*/mcp.json and guides/*.json.
// Output: catalogue.json at the root, site/index.html, site/catalogue.json, site/llms.txt, site/AGENTS.md.
import fs from "node:fs";
import path from "node:path";

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const REPO = "https://github.com/henddwin/belgian-mcp";
const read = (f) => JSON.parse(fs.readFileSync(f, "utf8"));
const esc = (s = "") => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

const servers = fs.readdirSync(path.join(ROOT, "packages"))
  .filter((d) => fs.existsSync(path.join(ROOT, "packages", d, "mcp.json")))
  .map((d) => ({ ...read(path.join(ROOT, "packages", d, "mcp.json")), status: "server", path: `packages/${d}` }));
const allGuides = fs.existsSync(path.join(ROOT, "guides"))
  ? fs.readdirSync(path.join(ROOT, "guides")).filter((f) => f.endsWith(".json"))
      .map((f) => ({ ...read(path.join(ROOT, "guides", f)), status: "guide", path: `guides/${f.replace(/\.json$/, ".md")}` }))
  : [];
// a guide whose software now has a server is superseded by it (the guide file stays as background reading)
const guides = allGuides.filter((g) => !servers.some((s) => s.slug === g.slug));
const order = ["yuki", "teamleader", "douano"];
servers.sort((a, b) => order.indexOf(a.slug) - order.indexOf(b.slug));
const all = [...servers, ...guides];
const tools = servers.reduce((n, s) => n + (s.tools || []).length, 0);

fs.writeFileSync(path.join(ROOT, "catalogue.json"), JSON.stringify(all, null, 2) + "\n");
fs.writeFileSync(path.join(ROOT, "site", "catalogue.json"), JSON.stringify(all, null, 2) + "\n");
if (fs.existsSync(path.join(ROOT, "AGENTS.md"))) fs.copyFileSync(path.join(ROOT, "AGENTS.md"), path.join(ROOT, "site", "AGENTS.md"));

const logo = (s) => {
  const f = ["svg", "png"].map((x) => `logos/${s.slug}.${x}`).find((p) => fs.existsSync(path.join(ROOT, "site", p)));
  return f ? `<img src="/${f}" alt="" width="40" height="40" loading="lazy">` : `<span class="mono">${esc(s.name[0])}</span>`;
};
const arrow = '<svg viewBox="0 0 24 24" width="1em" height="1em" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 19 19 5M5 5h14v14"/></svg>';

const serverCard = (s) => {
  const read = (s.tools || []).filter((t) => !t.write), write = (s.tools || []).filter((t) => t.write);
  const list = (ts) => ts.map((t) => `<li><code>${esc(t.name)}</code><span>${esc(t.summary)}</span></li>`).join("");
  return `<article class="srv" id="${esc(s.slug)}" data-reveal>
<header><div class="logo">${logo(s)}</div><div><h3>${esc(s.name)}</h3><p class="cat">${esc(s.category)}</p></div>
<p class="count"><strong>${(s.tools || []).length}</strong> tools</p></header>
<p class="sum">${esc(s.summary)}</p>
<dl><div><dt>Access</dt><dd>${esc(s.auth)}</dd></div><div><dt>Default</dt><dd>Read-only${write.length ? `. ${write.length} write tools behind a switch` : ""}</dd></div></dl>
<details><summary>All ${(s.tools || []).length} tools</summary><ul class="tools">${list(read)}${list(write)}</ul></details>
<pre class="cmd"><code>claude mcp add ${esc(s.slug)} -- node belgian-mcp/${esc(s.path)}/dist/stdio.js</code></pre>
<a class="go" href="${REPO}/tree/main/${esc(s.path)}">Set it up ${arrow}</a>
</article>`;
};
const guideRow = (g) => `<a class="gd" href="${REPO}/blob/main/${esc(g.path)}" data-reveal>
<div class="logo">${logo(g)}</div><div><h3>${esc(g.name)}</h3><p>${esc(g.summary)}</p></div><p class="cat">${esc(g.category)}</p><span class="out">${arrow}</span></a>`;

const prompt = `Read ${REPO}/blob/main/AGENTS.md and connect me to our accounting software.`;
const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Belgian software library · VANDAM</title>
<meta name="description" content="Open-source MCP servers and agent guides for Belgian business software: ${esc(servers.map((s) => s.name).join(", "))} and more. Point your AI agent here.">
<link rel="icon" href="/favicon.svg" type="image/svg+xml"><link rel="stylesheet" href="/site.css">
<link rel="alternate" type="text/plain" href="/llms.txt" title="llms.txt"></head>
<body>
<header class="bar"><a class="wordmark" href="https://vandam.ai">VANDAM</a><span class="bar-name">Belgian software library</span>
<a class="bar-gh" href="${REPO}">GitHub ${arrow}</a></header>
<main>
<section class="hero wrap">
<h1>Belgian software,<br><em>ready for your agents.</em></h1>
<div class="hero-side"><p class="lead">Open-source MCP servers and instructions for the software Belgian companies run on. Point your AI agent here and it knows how to work with it.</p>
<p class="stats"><span><strong>${servers.length}</strong> servers</span><span><strong>${tools}</strong> tools</span><span><strong>${guides.length}</strong> guides</span></p></div>
<div class="ask" data-reveal><p class="ask-label">Give your agent one line</p>
<div class="ask-box"><code id="prompt">${esc(prompt)}</code><button type="button" data-copy="#prompt">Copy</button></div></div>
<figure class="wire" aria-hidden="true"><svg viewBox="0 0 1200 240" preserveAspectRatio="none">${servers.map((_, i) => { const x = Math.round(1200 * (i + .5) / servers.length); return `<path class="w" d="M600 230 C600 140 ${x} 140 ${x} 20"/>`; }).join("")}</svg>
<div class="wire-ends" style="--n:${servers.length}">${servers.map((s) => `<span>${logo(s)}${esc(s.name)}</span>`).join("")}</div><span class="wire-agent">Your agent</span></figure>
</section>
<section class="wrap block"><h2>Servers</h2><p class="block-lead">Run them on your own machine or as a remote connector. Your keys stay with you.</p>
<div class="srvs">${servers.map(serverCard).join("")}</div></section>
<section class="wrap block"><h2>Guides</h2><p class="block-lead">Software we have not wrapped yet. Each guide tells an agent how the API works, what to watch for and where the docs are.</p>
<div class="gds">${guides.map(guideRow).join("")}</div></section>
<section class="wrap block how"><h2>How it works</h2><ol>
<li><h3>Get the library</h3><pre class="cmd"><code>git clone ${REPO}\ncd belgian-mcp &amp;&amp; npm install &amp;&amp; npm run build</code></pre><p>Every server reads by default. Changing data needs an explicit switch, and every write tool says so.</p></li>
<li><h3>Add your own key</h3><p>Keys live in your environment, never in this library. Remote mode asks for its own access key on top.</p></li>
<li><h3>Ask in plain words</h3><p>“Which invoices are overdue more than 60 days?” Your agent picks the tools and shows where every number came from.</p></li></ol></section>
<section class="wrap block foot"><p>Missing your software? Every server follows the same <a href="${REPO}/blob/main/CONVENTIONS.md">conventions</a>. Open a pull request or ask us.</p>
<p>MIT licence. Made by <a href="https://vandam.ai">VANDAM</a>, and included in every <a href="https://vandam.ai/membership">VANDAM membership</a>.</p></section>
</main>
<script>
document.querySelectorAll('[data-copy]').forEach(b=>b.addEventListener('click',()=>{navigator.clipboard.writeText(document.querySelector(b.dataset.copy).textContent);b.textContent='Copied';setTimeout(()=>b.textContent='Copy',1600)}));
const io=new IntersectionObserver(es=>es.forEach(e=>{if(e.isIntersecting){e.target.classList.add('in');io.unobserve(e.target)}}),{rootMargin:'0px 0px -8% 0px'});
document.querySelectorAll('[data-reveal]').forEach(el=>io.observe(el));
</script>
</body></html>
`;
fs.writeFileSync(path.join(ROOT, "site", "index.html"), html);

const llms = `# Belgian software library

> Open-source MCP servers and agent guides for Belgian business software. Start with AGENTS.md.

- [AGENTS.md](${REPO}/blob/main/AGENTS.md): start here
- [catalogue.json](https://mcp.vandam.ai/catalogue.json): every server and guide, with tools
- [Conventions](${REPO}/blob/main/CONVENTIONS.md)

## Servers
${servers.map((s) => `- [${s.name}](${REPO}/tree/main/${s.path}): ${s.summary} (${(s.tools || []).length} tools)`).join("\n")}

## Guides
${guides.map((g) => `- [${g.name}](${REPO}/blob/main/${g.path}): ${g.summary}`).join("\n")}
`;
fs.writeFileSync(path.join(ROOT, "site", "llms.txt"), llms);
console.log(`site: ${servers.length} servers, ${tools} tools, ${guides.length} guides`);

const readme = `# Belgian software library

Open-source MCP servers and agent guides for the software Belgian companies run on.
Point your AI agent at [AGENTS.md](AGENTS.md) and it knows how to work with it. Browse it at **[mcp.vandam.ai](https://mcp.vandam.ai)**.

MCP (Model Context Protocol) is the standard way AI agents such as Claude, ChatGPT and Cursor connect to software.

## Servers

Every server is read-only by default. Tools that change data only exist when you set \`<SLUG>_ALLOW_WRITE=1\`.

| Software | Category | Tools | Access |
| --- | --- | --- | --- |
${servers.map((s) => `| [${s.name}](${s.path}) | ${s.category} | ${(s.tools || []).length} | ${s.auth} |`).join("\n")}

## Guides

Software we have not wrapped yet: how its API works, Belgian specifics, gotchas and where the docs are.

| Software | Category | What an agent can do |
| --- | --- | --- |
${guides.map((g) => `| [${g.name}](${g.path}) | ${g.category} | ${g.summary} |`).join("\n")}

Plus [guides/belgium.md](guides/belgium.md): Belgian business basics every agent needs (enterprise and VAT numbers, PCMN, VAT rates, Peppol, legal forms).

## Run a server

\`\`\`bash
git clone ${REPO}
cd belgian-mcp && npm install && npm run build
claude mcp add yuki -e YUKI_ACCESS_KEY=… -e YUKI_ADMINISTRATION_ID=… -- node packages/yuki/dist/stdio.js
\`\`\`

Each server's README covers how to get API access, local use (Claude Desktop, Claude Code, Cursor) and remote use (streamable HTTP, protected by \`MCP_ACCESS_KEY\`).

## Contribute

Every server and guide follows [CONVENTIONS.md](CONVENTIONS.md). \`npm run catalogue\` rebuilds this README, [catalogue.json](catalogue.json) and the site from each \`mcp.json\`.

MIT licence. Made by [VANDAM](https://vandam.ai).
`;
fs.writeFileSync(path.join(ROOT, "README.md"), readme);
