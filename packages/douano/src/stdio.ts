#!/usr/bin/env node
// stdio entry point for Claude Desktop, Claude Code, Cursor.
//   belgian-mcp-douano        run the MCP server on stdio
//   belgian-mcp-douano auth   one-time browser login, stores tokens locally

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { configFromEnv, DouanoClient } from "./client.js";
import { registerTools } from "./tools.js";
import { runAuthFlow } from "./auth.js";

async function main() {
  const client = new DouanoClient(configFromEnv());

  if (process.argv[2] === "auth") {
    await runAuthFlow(client);
    return;
  }

  const server = new McpServer({ name: "douano", version: "0.1.0" });
  registerTools(server, client);
  await server.connect(new StdioServerTransport());
  if (!client.hasTokens()) {
    process.stderr.write("douano: not connected yet. Run `npx @belgian-mcp/douano auth` once.\n");
  }
}

main().catch((e) => {
  process.stderr.write(`douano: ${e instanceof Error ? e.message : e}\n`);
  process.exit(1);
});
