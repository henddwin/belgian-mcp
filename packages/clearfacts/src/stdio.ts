#!/usr/bin/env node
// stdio entry point: Claude Desktop, Claude Code, Cursor.
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { clientFromEnv, writeAllowed } from "./client.js";
import { createServer } from "./tools.js";

export async function runStdio() {
  const server = createServer(clientFromEnv(), { allowWrite: writeAllowed(), allowLocalFiles: true });
  await server.connect(new StdioServerTransport());
  // stdout is the protocol channel: log only to stderr
  console.error(`belgian-mcp-clearfacts (stdio) ready${writeAllowed() ? " with write tools" : ", read-only"}`);
}

if (process.argv[1]?.endsWith("/stdio.js") || process.argv[1]?.endsWith("/stdio.ts")) {
  runStdio().catch((e) => {
    console.error(e);
    process.exit(1);
  });
}
