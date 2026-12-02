#!/usr/bin/env node
// belgian-mcp-teamleader            -> stdio server
// belgian-mcp-teamleader http       -> streamable HTTP server (needs MCP_ACCESS_KEY)
// belgian-mcp-teamleader auth       -> one-time Teamleader login
const [cmd, ...rest] = process.argv.slice(2);
try {
  if (cmd === "auth") {
    const { runAuth } = await import("./auth.js");
    await runAuth(rest);
  } else if (cmd === "http") {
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
