#!/usr/bin/env node
// Local entry (Claude Desktop, Claude Code, Cursor): reads NBB_CBSO_* env vars, speaks MCP over stdio.
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { createServer, sharedCbsoClient } from "./tools.js";

const cbso = sharedCbsoClient();
if (!cbso.configured) {
  process.stderr.write("[belgian-mcp-nbb-cbso] NBB_CBSO_SUBSCRIPTION_KEY not set; API tools will return a clear error.\n");
}
await createServer(cbso).connect(new StdioServerTransport());
process.stderr.write(`[belgian-mcp-nbb-cbso] ready (read-only, ${cbso.config.baseUrl})\n`);
