#!/usr/bin/env node
// Local entry (Claude Desktop, Claude Code, Cursor): reads STROBBO_* env vars, speaks MCP over stdio.
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { createServer, sharedStrobboClient } from "./tools.js";

const strobbo = sharedStrobboClient();
if (!strobbo.configured) {
  process.stderr.write("[belgian-mcp-strobbo] STROBBO_API_KEY not set; tools will return a clear error.\n");
}
await createServer(strobbo).connect(new StdioServerTransport());
process.stderr.write(
  `[belgian-mcp-strobbo] ready (${strobbo.config.allowWrite ? "writes enabled" : "read-only"}, ${strobbo.config.baseUrl})\n`,
);
