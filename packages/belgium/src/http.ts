// Remote entry: streamable HTTP at /mcp. Run with `node dist/http.js`.
//
// Deliberate exception to the repo rule that HTTP mode requires MCP_ACCESS_KEY: this server holds no credentials and
// no customer data, calls no upstream API and cannot change anything, so it may be deployed as a public endpoint.
// Requests are stateless, bodies are capped, and nothing a caller sends is stored or logged.
import express from "express";
import { pathToFileURL } from "node:url";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { createServer, SERVER_INFO, TOOL_NAMES } from "./tools.js";

/** Large enough for a CODA file of about 23,000 records (see MAX_CODA_CHARS), small enough to stay cheap. */
export const BODY_LIMIT = "4mb";

export function createApp(app: express.Express = express()) {
  app.disable("x-powered-by");
  app.use(express.json({ limit: BODY_LIMIT }));

  app.get("/", (_req, res) => {
    res.type("text/plain").send("belgian-mcp-belgium (keyless, read-only, offline). MCP endpoint: POST /mcp.");
  });

  app.get("/health", (_req, res) => {
    res.json({ ok: true, server: SERVER_INFO, tools: TOOL_NAMES.length, auth: "none (public, read-only, no upstream calls)" });
  });

  async function handleMcp(req: express.Request, res: express.Response) {
    const server = createServer();
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    res.on("close", () => {
      transport.close();
      server.close();
    });
    try {
      await server.connect(transport);
      await transport.handleRequest(req, res, req.body);
    } catch (e) {
      // Log the error type only; never the request body (it may hold a national register number or a bank file).
      console.error("MCP request failed", e instanceof Error ? e.name : typeof e);
      if (!res.headersSent) res.status(500).json({ error: "Internal error" });
    }
  }

  app.post("/mcp", handleMcp);
  const methodNotAllowed = (_req: express.Request, res: express.Response) => {
    res.status(405).set("Allow", "POST").json({ error: "Method not allowed" });
  };
  app.get("/mcp", methodNotAllowed);
  app.delete("/mcp", methodNotAllowed);

  // Malformed JSON or a body over the limit: answer plainly, without echoing the body.
  app.use((err: any, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    const status = typeof err?.status === "number" ? err.status : 500;
    res.status(status).json({ error: status === 413 ? `Request body over ${BODY_LIMIT}` : status === 400 ? "Invalid JSON" : "Internal error" });
  });

  return app;
}

const app = createApp();
export default app;

const runDirectly = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (runDirectly) {
  const port = Number(process.env.PORT || 3000);
  app.listen(port, () => console.error(`[belgian-mcp-belgium] listening on :${port} (POST /mcp, no access key: public by design)`));
}
