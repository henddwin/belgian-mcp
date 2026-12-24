#!/usr/bin/env node
// Local entry (Claude Desktop, Claude Code, Cursor): reads EXAMPLE_* env vars, speaks MCP over stdio.
// TEMPLATE: rename "example" in the names and log lines. Log to stderr only; stdout carries the MCP protocol.
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { createServer, sharedExampleClient } from "./tools.js";

const client = sharedExampleClient();
if (!client.configured) {
  process.stderr.write("[belgian-mcp-example] EXAMPLE_API_KEY not set; tools will return a clear error.\n");
}
await createServer(client).connect(new StdioServerTransport());
process.stderr.write(`[belgian-mcp-example] ready (${client.config.allowWrite ? "writes on" : "read-only"}, ${client.config.apiUrl})\n`);
