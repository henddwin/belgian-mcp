#!/usr/bin/env node
// Local entry (Claude Desktop, Claude Code, Cursor): reads PROTIME_* env vars, speaks MCP over stdio.
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { createServer, sharedProtimeClient } from "./tools.js";

const client = sharedProtimeClient();
if (!client.configured) {
  process.stderr.write("[belgian-mcp-protime] PROTIME_TENANT, PROTIME_CLIENT_ID or PROTIME_CLIENT_SECRET not set; tools will return a clear error.\n");
}
await createServer(client).connect(new StdioServerTransport());
process.stderr.write(`[belgian-mcp-protime] ready (${client.config.allowWrite ? "writes on" : "read-only"}, ${client.apiOrigin})\n`);
