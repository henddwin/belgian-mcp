// Streamable HTTP entry point (remote connectors). Stateless: one MCP server per request.
//
//   POST /mcp            with header  Authorization: Bearer <MCP_ACCESS_KEY>
//   POST /mcp/<key>      for clients that cannot set headers
//   GET  /auth/<key>     one-time Douano login (browser), then /oauth/callback stores tokens
//   GET  /health

import crypto from "node:crypto";
import express from "express";
import { fileURLToPath } from "node:url";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { configFromEnv, DouanoClient } from "./client.js";
import { registerTools } from "./tools.js";

function safeEqual(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

export function createApp(client: DouanoClient, accessKey: string, publicUrl: string) {
  if (!accessKey) {
    throw new Error("MCP_ACCESS_KEY is required in HTTP mode. Generate one with: openssl rand -hex 32");
  }
  const redirectUri = `${publicUrl.replace(/\/$/, "")}/oauth/callback`;
  const app = express();
  app.use(express.json({ limit: "4mb" }));

  const authorized = (req: express.Request): boolean => {
    const header = req.headers.authorization || "";
    if (header.startsWith("Bearer ") && safeEqual(header.slice(7), accessKey)) return true;
    const key = req.params.key;
    return typeof key === "string" && safeEqual(key, accessKey);
  };

  app.get("/health", (_req, res) => {
    res.json({ ok: true, douano_connected: client.hasTokens() });
  });

  // One-time Douano OAuth login. Protected by the access key so nobody else can connect a different account.
  const pendingStates = new Map<string, number>();
  app.get("/auth/:key", (req, res) => {
    if (!authorized(req)) {
      res.status(401).send("Unauthorized");
      return;
    }
    const state = crypto.randomBytes(16).toString("hex");
    pendingStates.set(state, Date.now());
    res.redirect(client.authorizationUrl(redirectUri, state));
  });

  app.get("/oauth/callback", async (req, res) => {
    const code = typeof req.query.code === "string" ? req.query.code : undefined;
    const state = typeof req.query.state === "string" ? req.query.state : undefined;
    const started = state ? pendingStates.get(state) : undefined;
    if (!code || !state || !started || Date.now() - started > 10 * 60_000) {
      res.status(400).send("Invalid or expired OAuth callback. Start again at /auth/<MCP_ACCESS_KEY>.");
      return;
    }
    pendingStates.delete(state);
    try {
      await client.exchangeCode(code, redirectUri);
      res.send("Douano connected. Tokens stored. You can close this tab.");
    } catch (e) {
      console.error(e);
      res.status(500).send("Token exchange failed. See the server log.");
    }
  });

  const handleMcp = async (req: express.Request, res: express.Response) => {
    if (!authorized(req)) {
      res.status(401).json({ error: "Unauthorized" });
      return;
    }
    const server = new McpServer({ name: "douano", version: "0.1.0" });
    registerTools(server, client);
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
    res.on("close", () => {
      transport.close();
      server.close();
    });
    await server.connect(transport);
    await transport.handleRequest(req, res, req.body);
  };

  app.post("/mcp", handleMcp);
  app.post("/mcp/:key", handleMcp);
  const methodNotAllowed = (_req: express.Request, res: express.Response) => {
    res.status(405).json({ error: "Method not allowed (stateless server)" });
  };
  app.get(["/mcp", "/mcp/:key"], methodNotAllowed);
  app.delete(["/mcp", "/mcp/:key"], methodNotAllowed);

  return app;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  try {
    const port = Number(process.env.PORT || 3000);
    const publicUrl = process.env.PUBLIC_URL || `http://localhost:${port}`;
    const app = createApp(new DouanoClient(configFromEnv()), process.env.MCP_ACCESS_KEY || "", publicUrl);
    app.listen(port, () => console.log(`douano MCP listening on :${port} (public URL ${publicUrl})`));
  } catch (e) {
    console.error(`douano: ${e instanceof Error ? e.message : e}`);
    process.exit(1);
  }
}
