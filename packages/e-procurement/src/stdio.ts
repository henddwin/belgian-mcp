#!/usr/bin/env node
// Local entry (Claude Desktop, Claude Code, Cursor): speaks MCP over stdio. No API key needed.
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { createServer, sharedTedClient } from "./tools.js";

const ted = sharedTedClient();
await createServer(ted).connect(new StdioServerTransport());
process.stderr.write(`[belgian-mcp-e-procurement] ready (read-only, ${ted.searchUrl})\n`);
