#!/usr/bin/env node
// Local entry (Claude Desktop, Claude Code, Cursor): reads OCTOPUS_* env vars, speaks MCP over stdio.
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { createServer, sharedOctopusClient } from "./tools.js";

const octopus = sharedOctopusClient();
if (!octopus.configured) {
  process.stderr.write("[belgian-mcp-octopus] OCTOPUS_SOFTWARE_HOUSE_UUID / OCTOPUS_USER / OCTOPUS_PASSWORD not set; tools will return a clear error.\n");
}
await createServer(octopus).connect(new StdioServerTransport());
process.stderr.write(`[belgian-mcp-octopus] ready (${octopus.config.allowWrite ? "write tools enabled" : "read-only"}, ${octopus.config.baseUrl})\n`);
