#!/usr/bin/env node
// Local entry (Claude Desktop, Claude Code, Cursor): reads VDAB_* env vars, speaks MCP over stdio.
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { createServer, sharedVdabClient } from "./tools.js";

const vdab = sharedVdabClient();
if (!vdab.configured) {
  process.stderr.write("[belgian-mcp-vdab] VDAB_API_KEY not set; tools will return a clear error.\n");
}
await createServer(vdab).connect(new StdioServerTransport());
process.stderr.write(`[belgian-mcp-vdab] ready (read-only, ${vdab.config.competentBaseUrl})\n`);
