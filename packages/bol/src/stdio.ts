#!/usr/bin/env node
// Local entry (Claude Desktop, Claude Code, Cursor): reads BOL_* env vars, speaks MCP over stdio.
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { createServer, sharedBolClient } from "./tools.js";

const bol = sharedBolClient();
if (!bol.configured) {
  process.stderr.write("[belgian-mcp-bol] BOL_CLIENT_ID / BOL_CLIENT_SECRET not set; tools will return a clear error.\n");
}
await createServer(bol).connect(new StdioServerTransport());
const mode = bol.allowWrite ? "write tools enabled" : "read-only";
process.stderr.write(`[belgian-mcp-bol] ready (${mode}, ${bol.config.apiBase}${bol.config.demo ? ", demo environment" : ""})\n`);
