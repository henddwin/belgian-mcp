#!/usr/bin/env node
// Local entry (Claude Desktop, Claude Code, Cursor): reads KIYOH_* env vars, speaks MCP over stdio.
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { createServer, sharedKiyohClient } from "./tools.js";

const client = sharedKiyohClient();
if (!client.configured) {
  process.stderr.write("[belgian-mcp-kiyoh] KIYOH_API_TOKEN not set; tools will return a clear error.\n");
}
await createServer(client).connect(new StdioServerTransport());
process.stderr.write(`[belgian-mcp-kiyoh] ready (${client.config.allowWrite ? "writes on" : "read-only"}, ${client.apiUrl})\n`);
