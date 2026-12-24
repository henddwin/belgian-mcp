#!/usr/bin/env node
// Local entry (Claude Desktop, Claude Code, Cursor): reads RECRUITEE_* env vars, speaks MCP over stdio.
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { createServer, sharedRecruiteeClient } from "./tools.js";

const client = sharedRecruiteeClient();
if (!client.configured) {
  process.stderr.write("[belgian-mcp-recruitee] RECRUITEE_API_TOKEN or RECRUITEE_COMPANY_ID not set; tools will return a clear error.\n");
}
await createServer(client).connect(new StdioServerTransport());
process.stderr.write(`[belgian-mcp-recruitee] ready (${client.config.allowWrite ? "writes on" : "read-only"}, ${client.config.companyId ? `company ${client.config.companyId}` : "no company id"})\n`);
