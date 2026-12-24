#!/usr/bin/env node
// Local entry (Claude Desktop, Claude Code, Cursor): reads TRUSTPILOT_* env vars, speaks MCP over stdio.
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { createServer, sharedTrustpilotClient } from "./tools.js";

const client = sharedTrustpilotClient();
if (!client.configured) {
  process.stderr.write("[belgian-mcp-trustpilot] TRUSTPILOT_API_KEY not set; tools will return a clear error.\n");
}
await createServer(client).connect(new StdioServerTransport());
process.stderr.write(`[belgian-mcp-trustpilot] ready (${client.config.allowWrite ? "writes on" : "read-only"})\n`);
