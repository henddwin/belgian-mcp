#!/usr/bin/env node
// Local entry (Claude Desktop, Claude Code, Cursor): reads BASISREGISTERS_* env vars, speaks MCP over stdio.
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { createServer, sharedClient } from "./tools.js";

const client = sharedClient();
await createServer(client).connect(new StdioServerTransport());
process.stderr.write(
  `[belgian-mcp-basisregisters] ready (read-only, ${client.config.registerBaseUrl}, ${client.hasApiKey ? "with API key" : "anonymous"})\n`,
);
