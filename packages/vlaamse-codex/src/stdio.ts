#!/usr/bin/env node
// Local entry (Claude Desktop, Claude Code, Cursor): speaks MCP over stdio. The Codex API is public, no key needed.
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { createServer, sharedCodexClient } from "./tools.js";

const codex = sharedCodexClient();
await createServer(codex).connect(new StdioServerTransport());
process.stderr.write(`[belgian-mcp-vlaamse-codex] ready (read-only, ${codex.config.baseUrl})\n`);
