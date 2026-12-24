#!/usr/bin/env node
// Local entry (Claude Desktop, Claude Code, Cursor): speaks MCP over stdio. No environment variables needed.
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { createServer } from "./tools.js";

await createServer().connect(new StdioServerTransport());
process.stderr.write("[belgian-mcp-belgium] ready (keyless, read-only, offline)\n");
