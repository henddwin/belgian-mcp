#!/usr/bin/env node
// belgian-mcp-exact-online            -> stdio server
// belgian-mcp-exact-online http       -> streamable HTTP server (needs MCP_ACCESS_KEY)
// belgian-mcp-exact-online auth       -> one-time Exact Online login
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
