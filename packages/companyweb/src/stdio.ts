#!/usr/bin/env node
// Local entry (Claude Desktop, Claude Code, Cursor): reads COMPANYWEB_* env vars, speaks MCP over stdio.
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { createServer, sharedCompanywebClient } from "./tools.js";

const cw = sharedCompanywebClient();
if (!cw.configured) {
  process.stderr.write(
    "[belgian-mcp-companyweb] COMPANYWEB_LOGIN / COMPANYWEB_PASSWORD / COMPANYWEB_SERVICE_INTEGRATOR / COMPANYWEB_INTEGRATOR_SECRET not all set; tools will return a clear error.\n",
  );
}
await createServer(cw).connect(new StdioServerTransport());
process.stderr.write(`[belgian-mcp-companyweb] ready (${cw.allowWrite ? "alert writes enabled" : "read-only"}, ${cw.config.baseUrl})\n`);
