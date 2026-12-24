#!/usr/bin/env node
// Local entry (Claude Desktop, Claude Code, Cursor): reads CHANNABLE_* env vars, speaks MCP over stdio.
// Log to stderr only; stdout carries the MCP protocol.
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { createServer, sharedChannableClient } from "./tools.js";

const client = sharedChannableClient();
if (!client.configured) {
  process.stderr.write("[belgian-mcp-channable] CHANNABLE_API_TOKEN or CHANNABLE_COMPANY_ID not set; tools will return a clear error.\n");
}
await createServer(client).connect(new StdioServerTransport());
process.stderr.write(`[belgian-mcp-channable] ready (${client.config.allowWrite ? "writes on" : "read-only"})\n`);
