#!/usr/bin/env node
// belgian-mcp-winbooks            -> stdio server
// belgian-mcp-winbooks http       -> streamable HTTP server (needs MCP_ACCESS_KEY)
// belgian-mcp-winbooks auth       -> check the exchange token and store the tokens
const [cmd] = process.argv.slice(2);
try {
  if (cmd === "auth") {
    const { runAuth } = await import("./auth.js");
    await runAuth();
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
