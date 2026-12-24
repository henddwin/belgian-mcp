#!/usr/bin/env node
// Local entry (Claude Desktop, Claude Code, Cursor): reads LENGOW_* env vars, speaks MCP over stdio.
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { createServer, sharedLengowClient } from "./tools.js";

const client = sharedLengowClient();
if (!client.configured) {
  process.stderr.write("[belgian-mcp-lengow] LENGOW_ACCESS_TOKEN or LENGOW_SECRET not set; tools will return a clear error.\n");
}
await createServer(client).connect(new StdioServerTransport());
process.stderr.write(`[belgian-mcp-lengow] ready (${client.config.allowWrite ? "writes on" : "read-only"}, ${client.config.apiUrl})\n`);
