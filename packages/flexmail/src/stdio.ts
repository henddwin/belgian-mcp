#!/usr/bin/env node
// Local entry (Claude Desktop, Claude Code, Cursor): reads FLEXMAIL_* env vars, speaks MCP over stdio.
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { createServer, sharedFlexmailClient } from "./tools.js";

const flexmail = sharedFlexmailClient();
if (!flexmail.configured) {
  process.stderr.write(
    "[belgian-mcp-flexmail] FLEXMAIL_ACCOUNT_ID / FLEXMAIL_PERSONAL_ACCESS_TOKEN not set; tools will return a clear error.\n",
  );
}
await createServer(flexmail).connect(new StdioServerTransport());
process.stderr.write(
  `[belgian-mcp-flexmail] ready (${flexmail.config.allowWrite ? "read + write" : "read-only"}, ${flexmail.config.baseUrl})\n`,
);
