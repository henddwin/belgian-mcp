#!/usr/bin/env node
// Local entry (Claude Desktop, Claude Code, Cursor): reads BPOST_* env vars, speaks MCP over stdio.
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { createServer, sharedBpostClient } from "./tools.js";

const bpost = sharedBpostClient();
if (!bpost.configured) {
  process.stderr.write("[belgian-mcp-bpost] No bpost credential is set (BPOST_ACCOUNT_ID plus at least one service key); tools will return a clear error.\n");
}
await createServer(bpost).connect(new StdioServerTransport());
process.stderr.write(`[belgian-mcp-bpost] ready (${bpost.config.allowWrite ? "read + write" : "read-only"})\n`);
