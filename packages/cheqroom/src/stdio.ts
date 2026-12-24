#!/usr/bin/env node
// Local entry (Claude Desktop, Claude Code, Cursor): reads CHEQROOM_* env vars, speaks MCP over stdio.
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { createServer, sharedCheqroomClient } from "./tools.js";

const client = sharedCheqroomClient();
if (!client.configured) {
  process.stderr.write("[belgian-mcp-cheqroom] CHEQROOM_API_KEY or CHEQROOM_USER_ID not set; tools will return a clear error.\n");
}
await createServer(client).connect(new StdioServerTransport());
process.stderr.write(`[belgian-mcp-cheqroom] ready (${client.config.allowWrite ? "writes on" : "read-only"})\n`);
