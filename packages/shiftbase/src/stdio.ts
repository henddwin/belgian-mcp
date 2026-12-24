#!/usr/bin/env node
// Local entry (Claude Desktop, Claude Code, Cursor): reads SHIFTBASE_* env vars, speaks MCP over stdio.
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { createServer, sharedShiftbaseClient } from "./tools.js";

const client = sharedShiftbaseClient();
if (!client.configured) {
  process.stderr.write("[belgian-mcp-shiftbase] SHIFTBASE_API_KEY not set; tools will return a clear error.\n");
}
await createServer(client).connect(new StdioServerTransport());
process.stderr.write(`[belgian-mcp-shiftbase] ready (${client.config.allowWrite ? "writes on" : "read-only"}, ${client.config.apiUrl})\n`);
