#!/usr/bin/env node
// Local entry (Claude Desktop, Claude Code, Cursor): reads YUKI_* env vars, speaks MCP over stdio.
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { createServer, sharedYukiClient } from "./tools.js";

const yuki = sharedYukiClient();
if (!yuki.configured) {
  process.stderr.write("[belgian-mcp-yuki] YUKI_ACCESS_KEY / YUKI_ADMINISTRATION_ID not set; tools will return a clear error.\n");
}
await createServer(yuki).connect(new StdioServerTransport());
process.stderr.write(`[belgian-mcp-yuki] ready (read-only, ${yuki.config.baseUrl})\n`);
