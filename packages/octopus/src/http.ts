// Remote entry: streamable HTTP at /mcp (Bearer token) or /mcp/<key> (for connectors that only take a URL).
// Run with `node dist/http.js`. It refuses to start without MCP_ACCESS_KEY (min 16 characters).
// On serverless hosts (Vercel) the app is exported and every request fails closed without the key.
import express from "express";
import crypto from "node:crypto";
import { pathToFileURL } from "node:url";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { createServer, sharedOctopusClient } from "./tools.js";

export const MIN_KEY_LENGTH = 16;

/** Constant-time comparison so the key cannot be guessed byte by byte. */
function safeEqual(a: string, b: string): boolean {
  const ha = crypto.createHash("sha256").update(a).digest();
  const hb = crypto.createHash("sha256").update(b).digest();
  return crypto.timingSafeEqual(ha, hb);
}

export function isAuthorized(secret: string, authHeader: string | undefined, pathKey: string | undefined): boolean {
  if (!secret || secret.length < MIN_KEY_LENGTH) return false; // fail closed when not configured
  if (authHeader?.startsWith("Bearer ") && safeEqual(authHeader.slice(7), secret)) return true;
  if (pathKey && safeEqual(pathKey, secret)) return true;
  return false;
}

export function createApp(app: express.Express = express()) {
  app.disable("x-powered-by");
  app.use(express.json({ limit: "1mb" }));

  app.get("/", (_req, res) => {
    res.type("text/plain").send("belgian-mcp-octopus. MCP endpoint: POST /mcp with a Bearer token, or /mcp/<key>.");
  });

  app.get("/health", (_req, res) => {
    const octopus = sharedOctopusClient();
    res.json({
      ok: true,
      octopus_configured: octopus.configured,
      default_dossier_configured: octopus.config.dossierId !== undefined,
      write_enabled: octopus.config.allowWrite,
      api_host: octopus.config.baseUrl,
      mcp_access_key_configured: (process.env.MCP_ACCESS_KEY ?? "").length >= MIN_KEY_LENGTH,
    });
  });

  // Stateless: one MCP server per request, the Octopus client (tokens + cache) is shared.
  async function handleMcp(req: express.Request, res: express.Response) {
    const key = typeof req.params.key === "string" ? req.params.key : undefined;
    if (!isAuthorized(process.env.MCP_ACCESS_KEY || "", req.headers.authorization, key)) {
      res.status(401).json({ error: "Unauthorized" });
      return;
    }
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
      console.error("MCP request failed", e instanceof Error ? e.message : e);
      if (!res.headersSent) res.status(500).json({ error: "Internal error" });
    }
  }

  app.post("/mcp", handleMcp);
  app.post("/mcp/:key", handleMcp);
  const methodNotAllowed = (_req: express.Request, res: express.Response) => {
    res.status(405).set("Allow", "POST").json({ error: "Method not allowed" });
  };
  app.get(["/mcp", "/mcp/:key"], methodNotAllowed);
  app.delete(["/mcp", "/mcp/:key"], methodNotAllowed);

  return app;
}

const app = createApp();
export default app;

const runDirectly = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (runDirectly) {
  if ((process.env.MCP_ACCESS_KEY ?? "").length < MIN_KEY_LENGTH) {
    console.error(
      `[belgian-mcp-octopus] Refusing to start: set MCP_ACCESS_KEY (at least ${MIN_KEY_LENGTH} characters, e.g. openssl rand -hex 32).`,
    );
    process.exit(1);
  }
  const port = Number(process.env.PORT || 3000);
  app.listen(port, () => console.error(`[belgian-mcp-octopus] listening on :${port} (POST /mcp)`));
}
