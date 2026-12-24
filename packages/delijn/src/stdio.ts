#!/usr/bin/env node
// Local entry (Claude Desktop, Claude Code, Cursor): reads DELIJN_* env vars, speaks MCP over stdio.
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { createServer, sharedDeLijnClient } from "./tools.js";

const delijn = sharedDeLijnClient();
if (!delijn.configured) {
  process.stderr.write("[belgian-mcp-delijn] DELIJN_SUBSCRIPTION_KEY not set; tools will return a clear error.\n");
}
await createServer(delijn).connect(new StdioServerTransport());
process.stderr.write(`[belgian-mcp-delijn] ready (read-only, ${delijn.config.coreBaseUrl})\n`);
