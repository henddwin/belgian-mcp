#!/usr/bin/env node
// Local entry (Claude Desktop, Claude Code, Cursor): reads COMBELL_* env vars, speaks MCP over stdio.
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { createServer, sharedCombellClient } from "./tools.js";

const combell = sharedCombellClient();
if (!combell.configured) {
  process.stderr.write("[belgian-mcp-combell] COMBELL_API_KEY / COMBELL_API_SECRET not set; tools will return a clear error.\n");
}
await createServer(combell).connect(new StdioServerTransport());
process.stderr.write(`[belgian-mcp-combell] ready (${combell.allowWrite ? "write tools ON" : "read-only"}, ${combell.config.baseUrl})\n`);
