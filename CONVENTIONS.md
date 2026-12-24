# Conventions (for everyone adding a server or a guide)

One folder per piece of software. Same shape everywhere, so an agent that learned one server knows them all.

## A server: `packages/<slug>/`

- TypeScript, Node 22+, `@modelcontextprotocol/sdk`, `zod`. Two entry points:
  `src/stdio.ts` (Claude Desktop, Claude Code, Cursor) and `src/http.ts` (streamable HTTP at `/mcp`, for remote connectors).
- `src/client.ts` talks to the software's API. `src/tools.ts` defines the tools.
- Tool names: `<slug>_<verb>_<thing>`, e.g. `yuki_list_open_receivables`. Descriptions say what comes back and when to use it.
- **Read-only by default.** Tools that change data exist only when `<SLUG>_ALLOW_WRITE=1` is set, and their description starts with "Writes:".
- Secrets only from environment variables. `.env.example` lists every variable with a one-line comment. Never a real value.
- HTTP mode requires `MCP_ACCESS_KEY` (bearer token or `/mcp/<key>`); it refuses to start without one.
- `npm test` runs offline (vitest, recorded or documented sample responses). No network in tests.
- `mcp.json`: the catalogue entry (see below). The site and the root README are generated from it.
- `README.md`: what it does, the tool table, how to get API access (step by step), run it locally, run it remote.
- `AGENTS.md`: what an AI agent must know to use this software well: the data model in plain words, Belgian
  specifics (VAT, KBO/BCE numbers, Peppol, fiscal year), rate limits, gotchas, and good first questions.

## A guide only: `guides/<slug>.md`

For software we have not wrapped yet. Same sections as `AGENTS.md`, plus: the official API docs link, auth method,
and whether an official MCP server exists. Every fact links to its source.

## `mcp.json`

```json
{
  "slug": "yuki",
  "name": "Yuki",
  "category": "Accounting",
  "site": "https://www.yuki.be",
  "status": "server",               // "server" | "guide"
  "auth": "API key (webservice access key)",
  "summary": "One sentence on what an agent can do with it.",
  "tools": [{ "name": "yuki_list_open_receivables", "summary": "…", "write": false }]
}
```

## A directory entry: `directory/<slug>.json`

Someone else's MCP server: `kind` is `official` (published by the software's vendor) or `community` (anyone else, with
a public repo that has code). Fields: slug, name, software, vendor, category, kind, maintainer, endpoint, transport,
install, repo, docs, auth (`oauth`, `oauth-dcr`, `oauth-cimd`, `api-key`, `none`, `other`), access (`read` or
`read-write`), tools (a count), license, belgian_relevance, summary, verified_on (YYYY-MM-DD), source (the page that
proves it) and unverified (facts not confirmed on a primary source). Community slugs are `<software>-<maintainer>`.
Every fact comes from a page opened on `verified_on`; a server only seen in a list does not get an entry.

## A recipe: `recipes/<slug>.md` and `recipes/index.json`

The question in plain words, which servers and why, the tool calls in order with the arguments that matter, how to
join the data (enterprise number, OGM, IBAN, invoice number), Belgian gotchas, what to show the user, and what never to
do without asking. Only tool names that exist in `catalogue.json`.

## Never

- Customer names, customer data, real IDs or keys. Fixtures are synthetic or the vendor's documented samples.
- Copying code without its licence. Adapted MIT code is credited in `THIRD_PARTY_NOTICES.md`.
