#!/usr/bin/env node
// Local entry (Claude Desktop, Claude Code, Cursor): reads BANCONTACT_PAYCONIQ_* env vars, speaks MCP over stdio.
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { createServer, sharedClient } from "./tools.js";

const client = sharedClient();
if (!client.configured) {
  process.stderr.write("[belgian-mcp-bancontact-payconiq] BANCONTACT_PAYCONIQ_API_KEY not set; tools will return a clear error.\n");
}
await createServer(client).connect(new StdioServerTransport());
process.stderr.write(
  `[belgian-mcp-bancontact-payconiq] ready (${client.config.allowWrite ? "WRITE TOOLS ON" : "read-only"}, ${client.config.baseUrl})\n`,
);
