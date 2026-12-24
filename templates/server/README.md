# @belgian-mcp/example (template)

TEMPLATE: this is the starting point for a new server in this repo. It is a complete, working MCP server for an
imaginary provider "Example" at `https://api.example.com`, so it typechecks and its tests pass before you change
anything. Copy the folder to `packages/<slug>/`, then work through every line marked `TEMPLATE:` (search the folder
for it). The full procedure is in [skills/add-belgian-tool/SKILL.md](../../skills/add-belgian-tool/SKILL.md). Delete
this paragraph when you are done, and check that `grep -rn "TEMPLATE:\|example" .` finds nothing left over.

MCP server for [Example](https://www.example.com), TEMPLATE: one sentence on what the software is and who in Belgium
uses it. It lets an AI agent answer questions like "which items are still open", straight from Example.

* **Read-only by default.** Without extra settings the server only exposes lookup tools, and `src/client.ts` refuses
  every request that is not a GET before it leaves the process.
* **Write tools are opt-in** with `EXAMPLE_ALLOW_WRITE=1`. Their descriptions start with "Writes:".
* Two transports: stdio (Claude Desktop, Claude Code, Cursor) and streamable HTTP at `/mcp` (remote connectors).
* Not supported: TEMPLATE: list what the API offers that this server leaves out, so nobody assumes it is there.

See [AGENTS.md](AGENTS.md) for what an agent should know about Example's data before using these tools.

TEMPLATE: Everything was built from the official [Example API reference](https://docs.example.com/api), first read on
DD Month YYYY and checked again endpoint by endpoint on DD Month YYYY. It was not run against a live account; see
[Unverified](#unverified).

## Tools

### Read tools (always available)

| Tool | What comes back | Example call |
| --- | --- | --- |
| `example_get_status` | Account name, API host, whether writes are on | `GET /v1/status` |
| `example_list_items` | Items by state or creation date, with id, title, state, amount and date | `GET /v1/items` |

### Write tools (only with `EXAMPLE_ALLOW_WRITE=1`)

| Tool | What it does | Example call |
| --- | --- | --- |
| `example_create_item` | Writes: creates an open item with a title and an amount | `POST /v1/items` |

## Get API access

TEMPLATE: step by step, from the vendor's own documentation: which plan includes API access, where the key is made,
which rights it needs for these tools, whether a sandbox exists. Link each step to its source.

1. Sign in to Example as an administrator.
2. Open Settings > API and create a key for this server only.
3. Put it in `EXAMPLE_API_KEY`.

## Environment

All variables are listed in [.env.example](.env.example).

| Variable | Needed | Meaning |
| --- | --- | --- |
| `EXAMPLE_API_KEY` | yes | API key from Settings > API |
| `EXAMPLE_API_URL` | no | Default `https://api.example.com`. Must be https on `example.com`. |
| `EXAMPLE_ALLOW_WRITE` | no | `1` adds the write tools. Default off. |
| `MCP_ACCESS_KEY` | HTTP only | Shared secret, min 16 characters (`openssl rand -hex 32`) |
| `PORT` | HTTP only | Default 3000 |

## Run it locally

```bash
cd packages/example
npm install
npm run build
npm test          # offline, documented sample responses, no network
```

### Claude Desktop

In `claude_desktop_config.json` (Settings > Developer > Edit Config):

```json
{
  "mcpServers": {
    "example": {
      "command": "node",
      "args": ["/ABSOLUTE/PATH/belgian-mcp/packages/example/dist/stdio.js"],
      "env": { "EXAMPLE_API_KEY": "your-api-key" }
    }
  }
}
```

### Claude Code

```bash
claude mcp add example \
  -e EXAMPLE_API_KEY=your-api-key \
  -- node /ABSOLUTE/PATH/belgian-mcp/packages/example/dist/stdio.js
```

## Run it remote

HTTP mode serves streamable HTTP (stateless, JSON responses) at `POST /mcp` with
`Authorization: Bearer <MCP_ACCESS_KEY>`, or `POST /mcp/<MCP_ACCESS_KEY>` for clients that only accept a URL. It
refuses to start without `MCP_ACCESS_KEY`. `GET /health` reports what is configured without revealing any secret.

```bash
npm install && npm run build
EXAMPLE_API_KEY=... MCP_ACCESS_KEY=$(openssl rand -hex 32) PORT=3000 npm start
```

Put it behind HTTPS, then add `https://your-host/mcp/<MCP_ACCESS_KEY>` as a custom connector in Claude.

## Hosted on mcp.vandam.ai

URL: `https://mcp.vandam.ai/example/mcp`. Send your own credentials as headers on every request: `X-Example-Api-Key`
(required) and `X-Example-Api-Url` (optional). Nothing is stored. Hosted routes are read-only: write tools are never
offered there.

## Errors

When Example answers with an error, the tool returns it as is: the HTTP status, the vendor's error code and message,
and a hint for 401, 403 and 429. There is no cached, empty or partial answer in place of an error.

## Security notes

* The API key is sent only in the `Authorization` header, never in a URL, a tool result or `/health`. Tests check this.
* Anyone with the MCP URL can read the account. Keep `MCP_ACCESS_KEY` secret and rotate it if it leaks.
* Turn on `EXAMPLE_ALLOW_WRITE` only where a person confirms each write.

## Unverified

TEMPLATE: every point that was not confirmed on a primary source or by a live call, one bullet each. The verification
pass in the skill fills this list. If it is empty, say which source confirmed each endpoint instead.

* No request in this package was run against a live account. Requests and response fields follow the reference samples.
