#!/usr/bin/env node
// Local entry (Claude Desktop, Claude Code, Cursor): reads YESPLAN_* env vars, speaks MCP over stdio.
// Log to stderr only; stdout carries the MCP protocol.
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { createServer, sharedYesplanClient } from "./tools.js";

const client = sharedYesplanClient();
if (!client.configured) {
  process.stderr.write("[belgian-mcp-yesplan] YESPLAN_URL or YESPLAN_API_KEY not set; tools will return a clear error.\n");
}
await createServer(client).connect(new StdioServerTransport());
process.stderr.write(`[belgian-mcp-yesplan] ready (${client.config.allowWrite ? "writes on" : "read-only"}, ${client.config.baseUrl || "no installation set"})\n`);
