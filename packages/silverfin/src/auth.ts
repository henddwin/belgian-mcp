#!/usr/bin/env node
// One-time local login: `npm run auth` (or `belgian-mcp-silverfin auth`).
// Starts a tiny server on SILVERFIN_REDIRECT_URI, prints the Silverfin login link, stores the tokens and the authorized firm id in TOKEN_DIR.
// Headless (remote machine): `npm run auth -- --code "<the full URL you were redirected to>"`.
import crypto from "node:crypto";
import http from "node:http";
import { clientFromEnv, defaultTokenDir } from "./client.js";

/** Accepts the full redirect URL (carries code and authorized_firm_id) or a bare code. */
function parseRedirect(input: string): { code: string; firmId?: string } {
  try {
    const q = new URL(input).searchParams;
    return { code: q.get("code") ?? input, firmId: q.get("authorized_firm_id") ?? undefined };
  } catch {
    return { code: input };
  }
}

export async function runAuth(argv = process.argv.slice(2)) {
  if (!process.env.SILVERFIN_CLIENT_ID || !process.env.SILVERFIN_CLIENT_SECRET) {
    console.error("Set SILVERFIN_CLIENT_ID and SILVERFIN_CLIENT_SECRET first (see .env.example).");
    process.exit(1);
  }
  const client = clientFromEnv();
  const redirect = new URL(process.env.SILVERFIN_REDIRECT_URI || "http://localhost:8765/callback");
  const done = async () => {
    const firm = await client.get("/user/firm");
    console.log(`Connected to firm ${firm?.name ?? ""} (id ${await client.firmId()}). Tokens stored in ${defaultTokenDir()}.`);
  };

  const i = argv.indexOf("--code");
  if (i >= 0 && argv[i + 1]) {
    const parsed = parseRedirect(argv[i + 1]);
    const firmId = parsed.firmId ?? process.env.SILVERFIN_FIRM_ID;
    if (!firmId) {
      console.error("Pass the full URL you were redirected to (it carries authorized_firm_id), or set SILVERFIN_FIRM_ID.");
      process.exit(1);
    }
    await client.exchangeCode(parsed.code, firmId, redirect.toString());
    await done();
    return;
  }

  const state = crypto.randomBytes(16).toString("hex");
  const url = client.authorizeUrl(state, redirect.toString());
  await new Promise<void>((resolve, reject) => {
    const server = http.createServer(async (req, res) => {
      const u = new URL(req.url || "/", redirect);
      if (u.pathname !== redirect.pathname) return void res.writeHead(404).end();
      const code = u.searchParams.get("code");
      const firmId = u.searchParams.get("authorized_firm_id");
      if (u.searchParams.get("state") !== state || !code || !firmId) {
        res.writeHead(400).end(`Login failed: ${u.searchParams.get("error") ?? "bad state"}`);
        return;
      }
      try {
        await client.exchangeCode(code, firmId, redirect.toString());
        res.writeHead(200, { "Content-Type": "text/plain; charset=utf-8" }).end("Silverfin connected. You can close this tab.");
        server.close();
        resolve();
      } catch (e) {
        res.writeHead(500).end(String(e));
        server.close();
        reject(e);
      }
    });
    server.listen(Number(redirect.port || 80), redirect.hostname, () => {
      console.log(`Open this link and log in to Silverfin:\n\n  ${url}\n\nWaiting for the redirect to ${redirect} ...`);
      console.log(`(On a remote machine: copy the URL you land on and run \`npm run auth -- --code "<url>"\`.)`);
    });
  });
  await done();
}

if (process.argv[1]?.endsWith("/auth.js") || process.argv[1]?.endsWith("/auth.ts")) {
  runAuth().catch((e) => {
    console.error(e instanceof Error ? e.message : e);
    process.exit(1);
  });
}
