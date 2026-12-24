#!/usr/bin/env node
// Local entry (Claude Desktop, Claude Code, Cursor): reads MYPARCEL_* env vars, speaks MCP over stdio. Logs go to stderr; stdout carries the protocol.
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { createServer, sharedMyparcelClient } from "./tools.js";

const client = sharedMyparcelClient();
if (!client.configured) {
  process.stderr.write("[belgian-mcp-myparcel] MYPARCEL_API_KEY not set; tools will return a clear error.\n");
}
await createServer(client).connect(new StdioServerTransport());
process.stderr.write(`[belgian-mcp-myparcel] ready (${client.config.allowWrite ? "writes on" : "read-only"}, ${client.config.apiUrl})\n`);
