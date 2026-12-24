#!/usr/bin/env node
// Local entry (Claude Desktop, Claude Code, Cursor): reads the optional FLUVIUS_* env vars, speaks MCP over stdio.
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { createServer, sharedFluviusClient } from "./tools.js";

const fluvius = sharedFluviusClient();
await createServer(fluvius).connect(new StdioServerTransport());
process.stderr.write(`[belgian-mcp-fluvius] ready (read-only, ${fluvius.config.baseUrl}, ${fluvius.config.apiKey ? "with API key" : "keyless"})\n`);
