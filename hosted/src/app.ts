// mcp.vandam.ai: hosted entry for every server in the library. Three modes, all stateless and read-only:
//   /mcp                          the keyless belgium core (directory + Belgian checks)
//   /<slug>/mcp                   public-data servers open; account servers with the caller's own credentials in headers
//   /c/<client-key>/<slug>/mcp    a VANDAM client's stored credentials for one provider
//   /c/<client-key>/mcp           all of that client's providers behind one URL (for claude.ai and ChatGPT)
//   /c/<client-key>/<slug>/connect  browser login for an OAuth provider; tokens land in the token database
// Caller credentials are read from this request only. Nothing is stored or logged. Client tokens live encrypted in Upstash.
import crypto from "node:crypto";
import express from "express";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { CallToolRequestSchema, ListToolsRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import type { Env, HostedModule } from "./contract.js";
import { MODULES } from "./registry.js";
import { findClient, findClientByName, type ClientConfig } from "./clients.js";
import { RedisTokenStore, putState, redisConfigFromEnv, takeState } from "./tokens.js";

export class HostedError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

/** YUKI_ACCESS_KEY travels as header X-Yuki-Access-Key. */
export function headerFor(variable: string): string {
  return "x-" + variable.toLowerCase().replace(/_/g, "-");
}

export function credentialsFromHeaders(mod: HostedModule, headers: express.Request["headers"]): Env {
  const env: Env = {};
  for (const v of mod.HOSTED.credentialVars) {
    const value = headers[headerFor(v)];
    if (typeof value === "string" && value.length > 0) env[v] = value;
  }
  return env;
}

export function hostEnv(mod: HostedModule, source: Env = process.env): Env {
  const env: Env = {};
  for (const v of mod.HOSTED.hostVars ?? []) if (source[v]) env[v] = source[v];
  return env;
}

function checkRequired(mod: HostedModule, env: Env, how: string) {
  const groups = mod.HOSTED.requiredAnyOf ?? [];
  if (groups.length === 0) return;
  if (groups.some((g) => g.every((v) => env[v]))) return;
  const options = groups.map((g) => g.map(headerFor).join(" + ")).join("  or  ");
  throw new HostedError(401, `${mod.HOSTED.slug} needs credentials ${how}: ${options}`);
}

/** Vendor domains a caller-chosen upstream address may point at, so nobody can aim the host at another server. */
export const UPSTREAM_DOMAINS: Record<string, string[]> = {
  banqup: ["banqup.com"],
  clearfacts: ["clearfacts.be"],
  douano: ["douano.com"],
  "exact-online": ["exactonline.be", "exactonline.nl", "exactonline.co.uk", "exactonline.de", "exactonline.fr", "exactonline.es", "exactonline.com"],
  myparcel: ["myparcel.nl", "sendmyparcel.be"],
  silverfin: ["getsilverfin.com"],
  twikey: ["twikey.com"],
  winbooks: ["winbooksonweb.be", "winbooksapis.be"],
  yesplan: ["yesplan.be"],
};

const URL_VAR = /(_URL|_HOST|_BASE)$/;

export function checkUpstreamUrls(slug: string, env: Env) {
  for (const [k, v] of Object.entries(env)) {
    if (!v || !URL_VAR.test(k)) continue;
    let url: URL;
    try {
      url = new URL(v);
    } catch {
      throw new HostedError(400, `${headerFor(k)} is not a valid URL.`);
    }
    const domains = UPSTREAM_DOMAINS[slug] ?? [];
    const host = url.hostname.toLowerCase();
    const ok = url.protocol === "https:" && !url.port && domains.some((d) => host === d || host.endsWith("." + d));
    if (!ok) throw new HostedError(400, `${headerFor(k)} must be an https address on ${domains.join(", ") || "the vendor's own domain"}.`);
  }
}

export function moduleFor(slug: string): HostedModule {
  const mod = MODULES[slug];
  if (!mod) throw new HostedError(404, `Unknown server "${slug}". See https://mcp.vandam.ai for the list.`);
  if (!mod.HOSTED.hostable) throw new HostedError(501, `${slug} is not hosted: ${(mod.HOSTED.notHostableReason ?? "run it yourself").replace(/\.$/, "")}. See https://github.com/henddwin/belgian-mcp/tree/main/packages/${slug}`);
  return mod;
}

/** Server for /<slug>/mcp: host keys first, the caller's headers override them. */
export function publicServer(slug: string, headers: express.Request["headers"]): McpServer {
  const mod = moduleFor(slug);
  const env = { ...hostEnv(mod), ...credentialsFromHeaders(mod, headers) };
  checkUpstreamUrls(slug, env);
  checkRequired(
    mod,
    env,
    mod.HOSTED.kind === "account" ? "of your own account, sent as headers" : "(VANDAM's shared key is not set on this host yet; send your own as a header)",
  );
  return mod.createHostedServer(env, { allowWrite: false });
}

export function clientServer(client: ClientConfig, slug: string): McpServer {
  const mod = moduleFor(slug);
  const creds = client.providers[slug];
  if (!creds) throw new HostedError(404, `${slug} is not connected for this client.`);
  const env = { ...hostEnv(mod), ...creds };
  checkUpstreamUrls(slug, env);
  if (mod.HOSTED.oauth) {
    // rotating refresh tokens need the token database; connected via /c/<key>/<slug>/connect
    const cfg = redisConfigFromEnv();
    if (!cfg) throw new HostedError(503, "The token database is not configured on this host.");
    return mod.createHostedServer(env, { allowWrite: false, tokenStore: new RedisTokenStore(cfg, client.name, slug) });
  }
  checkRequired(mod, env, "in the client configuration");
  return mod.createHostedServer(env, { allowWrite: false });
}

/** One server that lists the tools of several inner servers and routes each call by tool name. */
export async function combinedServer(name: string, inner: McpServer[]): Promise<{ server: Server; close: () => Promise<void> }> {
  const clients: Client[] = [];
  const owner = new Map<string, Client>();
  const tools: unknown[] = [];
  for (const s of inner) {
    const [a, b] = InMemoryTransport.createLinkedPair();
    const c = new Client({ name: "mcp.vandam.ai", version: "0.1.0" });
    await s.connect(a);
    await c.connect(b);
    clients.push(c);
    for (const t of (await c.listTools()).tools) {
      if (owner.has(t.name)) continue; // tool names carry the provider prefix, so this does not happen in practice
      owner.set(t.name, c);
      tools.push(t);
    }
  }
  const server = new Server({ name, version: "0.1.0" }, { capabilities: { tools: {} } });
  server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools }) as never);
  server.setRequestHandler(CallToolRequestSchema, async (req) => {
    const c = owner.get(req.params.name);
    if (!c) return { isError: true, content: [{ type: "text", text: `Unknown tool ${req.params.name}` }] };
    return (await c.callTool(req.params)) as never;
  });
  const close = async () => {
    await Promise.allSettled([...clients.map((c) => c.close()), ...inner.map((s) => s.close())]);
  };
  return { server, close };
}

async function serve(req: express.Request, res: express.Response, server: McpServer | Server, close: () => Promise<unknown>) {
  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
  res.on("close", () => {
    void transport.close();
    void close();
  });
  await server.connect(transport);
  await transport.handleRequest(req, res, req.body);
}

function fail(res: express.Response, e: unknown) {
  const status = e instanceof HostedError ? e.status : 500;
  const message = e instanceof HostedError ? e.message : "Internal error";
  if (!(e instanceof HostedError)) console.error("hosted MCP request failed:", e instanceof Error ? e.message : e);
  // JSON-RPC shaped so MCP clients show the message to the user
  if (!res.headersSent) res.status(status).json({ jsonrpc: "2.0", id: null, error: { code: -32001, message } });
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

function page(res: express.Response, e: unknown) {
  const status = e instanceof HostedError ? e.status : 500;
  if (!(e instanceof HostedError)) console.error("hosted connect failed:", e instanceof Error ? e.message : e);
  const message = e instanceof HostedError ? e.message : "Something went wrong while connecting.";
  if (!res.headersSent) res.status(status).type("html").send(`<!doctype html><meta charset="utf-8"><title>Not connected</title><p>${escapeHtml(message)}</p>`);
}


export function createApp(app: express.Express = express()) {
  app.disable("x-powered-by");
  app.use(express.json({ limit: "1mb" }));

  const notAllowed = (_req: express.Request, res: express.Response) => {
    res.status(405).set("Allow", "POST").json({ error: "Method not allowed. MCP over streamable HTTP: POST." });
  };

  app.get("/health", (_req, res) => {
    res.json({ ok: true, servers: Object.keys(MODULES).sort() });
  });

  app.post(["/mcp", "/api/mcp"], async (req, res) => {
    try {
      await serve(req, res, publicServer("belgium", req.headers), async () => {});
    } catch (e) {
      fail(res, e);
    }
  });

  app.post("/c/:client/mcp", async (req, res) => {
    try {
      const client = findClient(req.params.client);
      if (!client) throw new HostedError(401, "Unknown client key.");
      const inner = Object.keys(client.providers).map((slug) => clientServer(client, slug));
      inner.unshift(publicServer("belgium", {}));
      const { server, close } = await combinedServer(`vandam-${client.name}`, inner);
      await serve(req, res, server, close);
    } catch (e) {
      fail(res, e);
    }
  });

  const callbackUrl = () => `${(process.env.PUBLIC_URL || "https://mcp.vandam.ai").replace(/\/$/, "")}/oauth/callback`;

  // Browser login for a client's OAuth provider. The link holds the client key, so only VANDAM and the client have it.
  app.get("/c/:client/:slug/connect", async (req, res) => {
    try {
      const client = findClient(req.params.client);
      if (!client) throw new HostedError(401, "Unknown client key.");
      const mod = moduleFor(req.params.slug);
      if (!mod.HOSTED.oauth) throw new HostedError(400, `${mod.HOSTED.slug} does not use a browser login.`);
      const cfg = redisConfigFromEnv();
      if (!cfg) throw new HostedError(503, "The token database is not configured on this host.");
      const state = crypto.randomBytes(24).toString("hex");
      await putState(cfg, state, { client: client.name, slug: mod.HOSTED.slug });
      const env = { ...hostEnv(mod), ...(client.providers[mod.HOSTED.slug] ?? {}) };
      res.redirect(mod.HOSTED.oauth.authorizeUrl(env, state, callbackUrl()));
    } catch (e) {
      page(res, e);
    }
  });

  app.get("/oauth/callback", async (req, res) => {
    try {
      const { code, state } = req.query as { code?: string; state?: string };
      const cfg = redisConfigFromEnv();
      if (!cfg) throw new HostedError(503, "The token database is not configured on this host.");
      const pending = state ? await takeState(cfg, state) : null;
      if (!code || !pending) throw new HostedError(400, "This login link has expired or was already used. Open the connect link again.");
      const client = findClientByName(pending.client);
      const mod = moduleFor(pending.slug);
      if (!client || !mod.HOSTED.oauth) throw new HostedError(400, "Unknown client or provider.");
      const env = { ...hostEnv(mod), ...(client.providers[mod.HOSTED.slug] ?? {}) };
      const tokens = await mod.HOSTED.oauth.exchangeCode(env, code, callbackUrl());
      const store = new RedisTokenStore(cfg, client.name, mod.HOSTED.slug);
      await store.withLock(() => store.write(tokens));
      res.type("html").send(`<!doctype html><meta charset="utf-8"><title>Connected</title><p>${escapeHtml(mod.HOSTED.slug)} is connected. You can close this tab.</p>`);
    } catch (e) {
      page(res, e);
    }
  });

  app.post("/c/:client/:slug/mcp", async (req, res) => {
    try {
      const client = findClient(req.params.client);
      if (!client) throw new HostedError(401, "Unknown client key.");
      const server = clientServer(client, req.params.slug);
      await serve(req, res, server, () => server.close());
    } catch (e) {
      fail(res, e);
    }
  });

  app.post("/:slug/mcp", async (req, res) => {
    try {
      const server = publicServer(req.params.slug, req.headers);
      await serve(req, res, server, () => server.close());
    } catch (e) {
      fail(res, e);
    }
  });

  app.all(["/mcp", "/c/:client/mcp", "/c/:client/:slug/mcp", "/:slug/mcp"], notAllowed);
  return app;
}
