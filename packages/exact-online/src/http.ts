#!/usr/bin/env node
// Streamable HTTP entry point (stateless) at /mcp, for remote connectors.
// Requires MCP_ACCESS_KEY: send "Authorization: Bearer <key>" or call /mcp/<key>.
import crypto from "node:crypto";
import express from "express";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { clientFromEnv, writeAllowed, type ExactOnlineClient } from "./client.js";
import { createServer } from "./tools.js";

export interface HttpOptions {
  accessKey: string;
  client: ExactOnlineClient;
  allowWrite: boolean;
  /** public base URL, for the browser OAuth flow (redirect = publicUrl/oauth/callback) */
  publicUrl?: string;
}

function sameSecret(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

export function buildApp(opts: HttpOptions): express.Express {
  if (!opts.accessKey || opts.accessKey.length < 16) {
    throw new Error("MCP_ACCESS_KEY is required for HTTP mode (at least 16 characters). Refusing to start.");
  }
  const app = express();
  app.disable("x-powered-by");
  app.use(express.json({ limit: "1mb" }));

  const authorized = (req: express.Request): boolean => {
    const header = req.headers.authorization || "";
    if (header.startsWith("Bearer ") && sameSecret(header.slice(7), opts.accessKey)) return true;
    const key = (req.params as Record<string, string | undefined>).key;
    return typeof key === "string" && sameSecret(key, opts.accessKey);
  };

  app.get("/health", (_req, res) => {
    res.json({ ok: true, write_tools: opts.allowWrite });
  });

  // One-time browser login, protected by the access key: /auth/<MCP_ACCESS_KEY>
  const redirectUri = opts.publicUrl ? `${opts.publicUrl.replace(/\/$/, "")}/oauth/callback` : undefined;
  const pendingStates = new Map<string, number>();
  app.get("/auth/:key", (req, res) => {
    if (!authorized(req)) return void res.status(401).send("Unauthorized");
    if (!redirectUri) return void res.status(400).send("Set PUBLIC_URL to use the browser login.");
    // Exact only accepts a public https redirect URI (no localhost).
    if (!redirectUri.startsWith("https://")) return void res.status(400).send("PUBLIC_URL must be an https URL: Exact rejects other redirect URIs.");
    const state = crypto.randomBytes(16).toString("hex");
    pendingStates.set(state, Date.now());
    res.redirect(opts.client.authorizeUrl(state, redirectUri));
  });
  app.get("/oauth/callback", async (req, res) => {
    const { code, state, error, error_description } = req.query as Record<string, string | undefined>;
    if (error) return void res.status(400).send(`Exact Online login failed: ${error}${error_description ? `: ${error_description}` : ""}`);
    const started = state ? pendingStates.get(state) : undefined;
    if (!code || !state || !started || Date.now() - started > 10 * 60_000) {
      return void res.status(400).send("Invalid or expired login. Start again at /auth/<key>.");
    }
    pendingStates.delete(state);
    try {
      await opts.client.exchangeCode(code, redirectUri);
      res.send("Exact Online connected. You can close this tab.");
    } catch (e) {
      res.status(500).send(`Login failed: ${e instanceof Error ? e.message : e}`);
    }
  });

  const handleMcp = async (req: express.Request, res: express.Response) => {
    if (!authorized(req)) return void res.status(401).json({ error: "Unauthorized" });
    const server = createServer(opts.client, { allowWrite: opts.allowWrite });
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
    res.on("close", () => {
      void transport.close();
      void server.close();
    });
    await server.connect(transport);
    await transport.handleRequest(req, res, req.body);
  };
  app.post("/mcp", handleMcp);
  app.post("/mcp/:key", handleMcp);
  // stateless: no SSE stream or session to resume/terminate
  const notAllowed = (_req: express.Request, res: express.Response) => void res.status(405).json({ error: "Method not allowed" });
  app.get(["/mcp", "/mcp/:key"], notAllowed);
  app.delete(["/mcp", "/mcp/:key"], notAllowed);
  return app;
}

export function runHttp() {
  const port = Number(process.env.PORT || 3000);
  const app = buildApp({
    accessKey: process.env.MCP_ACCESS_KEY || "",
    client: clientFromEnv(),
    allowWrite: writeAllowed(),
    publicUrl: process.env.PUBLIC_URL || undefined,
  });
  app.listen(port, () => {
    console.error(`belgian-mcp-exact-online (http) on :${port}/mcp${writeAllowed() ? " with write tools" : ", read-only"}`);
  });
}

if (process.argv[1]?.endsWith("/http.js") || process.argv[1]?.endsWith("/http.ts")) {
  try {
    runHttp();
  } catch (e) {
    console.error(e instanceof Error ? e.message : e);
    process.exit(1);
  }
}
