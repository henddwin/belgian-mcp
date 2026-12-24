// One-time login for local (stdio) use: `npx @belgian-mcp/douano auth` or `npm run auth`.
// Starts a tiny server on localhost, prints the Douano authorize URL, waits for the redirect,
// exchanges the code and stores tokens in TOKEN_DIR/tokens.json.

import crypto from "node:crypto";
import http from "node:http";
import { DouanoClient } from "./client.js";

export function localRedirectUri(env: NodeJS.ProcessEnv = process.env): string {
  if (env.DOUANO_REDIRECT_URI) return env.DOUANO_REDIRECT_URI;
  const port = Number(env.DOUANO_AUTH_PORT || 8765);
  return `http://localhost:${port}/oauth/callback`;
}

export async function runAuthFlow(client: DouanoClient, redirectUri = localRedirectUri()): Promise<void> {
  const redirect = new URL(redirectUri);
  const state = crypto.randomBytes(16).toString("hex");
  const url = client.authorizationUrl(redirectUri, state);

  await new Promise<void>((resolve, reject) => {
    const server = http.createServer(async (req, res) => {
      const u = new URL(req.url || "/", redirect.origin);
      if (u.pathname !== redirect.pathname) {
        res.writeHead(404).end();
        return;
      }
      const code = u.searchParams.get("code");
      if (!code || u.searchParams.get("state") !== state) {
        res.writeHead(400, { "Content-Type": "text/plain" }).end("Invalid callback (missing code or wrong state).");
        return;
      }
      try {
        await client.exchangeCode(code, redirectUri);
        res.writeHead(200, { "Content-Type": "text/plain" }).end("Douano connected. You can close this tab.");
        server.close();
        resolve();
      } catch (e) {
        res.writeHead(500, { "Content-Type": "text/plain" }).end("Token exchange failed. See the terminal.");
        server.close();
        reject(e);
      }
    });
    server.on("error", reject);
    server.listen(Number(redirect.port || 80), "127.0.0.1", () => {
      process.stderr.write(
        `\nOpen this URL in your browser and approve access:\n\n${url}\n\n` +
          `Waiting for Douano to redirect to ${redirectUri} …\n`
      );
    });
  });

  process.stderr.write(`Tokens stored in ${client.fileStore.file}\n`);
}
