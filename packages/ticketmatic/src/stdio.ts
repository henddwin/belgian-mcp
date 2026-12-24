#!/usr/bin/env node
// Local entry (Claude Desktop, Claude Code, Cursor): reads TICKETMATIC_* env vars, speaks MCP over stdio.
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { createServer, sharedTicketmaticClient } from "./tools.js";

const client = sharedTicketmaticClient();
if (!client.configured) {
  process.stderr.write("[belgian-mcp-ticketmatic] TICKETMATIC_ACCOUNT, TICKETMATIC_ACCESS_KEY or TICKETMATIC_SECRET_KEY not set; tools will return a clear error.\n");
}
await createServer(client).connect(new StdioServerTransport());
process.stderr.write(`[belgian-mcp-ticketmatic] ready (${client.config.allowWrite ? "writes on" : "read-only"}, account ${client.config.account || "not set"})\n`);
