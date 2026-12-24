#!/usr/bin/env node
// Local entry (Claude Desktop, Claude Code, Cursor): speaks MCP over stdio. No keys needed.
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { createServer, sharedMobilityClient } from "./tools.js";

const client = sharedMobilityClient();
await createServer(client).connect(new StdioServerTransport());
process.stderr.write(`[belgian-mcp-mobility-be] ready (read-only, cache ${client.config.cacheSeconds}s)\n`);
