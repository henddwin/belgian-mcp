#!/usr/bin/env node
// Local entry (Claude Desktop, Claude Code, Cursor): reads TWIKEY_* env vars, speaks MCP over stdio.
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { createServer, sharedTwikeyClient } from "./tools.js";

const twikey = sharedTwikeyClient();
if (!twikey.configured) {
  process.stderr.write("[belgian-mcp-twikey] TWIKEY_API_KEY not set; tools will return a clear error.\n");
}
await createServer(twikey).connect(new StdioServerTransport());
const mode = [twikey.config.allowWrite ? "writes on" : "read-only", twikey.config.enableFeeds ? "feeds on" : "feeds off"].join(", ");
process.stderr.write(`[belgian-mcp-twikey] ready (${mode}, ${twikey.config.apiUrl})\n`);
