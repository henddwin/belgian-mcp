#!/usr/bin/env node
// Local entry (Claude Desktop, Claude Code, Cursor): reads KBO_* env vars, speaks MCP over stdio.
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { createServer, sharedKboData } from "./tools.js";

const kbo = sharedKboData();
if (!kbo.configured) {
  process.stderr.write("[belgian-mcp-kbo] KBO_DATA_DIR not set; tools will return a clear error.\n");
}
await createServer(kbo).connect(new StdioServerTransport());
process.stderr.write(`[belgian-mcp-kbo] ready (read-only, local files in ${kbo.config.dataDir || "<KBO_DATA_DIR not set>"})\n`);
