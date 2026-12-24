#!/usr/bin/env node
// belgian-mcp-banqup            -> stdio server
// belgian-mcp-banqup http       -> streamable HTTP server (needs MCP_ACCESS_KEY)
const [cmd] = process.argv.slice(2);
try {
  if (cmd === "http") {
    const { runHttp } = await import("./http.js");
    runHttp();
  } else {
    const { runStdio } = await import("./stdio.js");
    await runStdio();
  }
} catch (e) {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
}
