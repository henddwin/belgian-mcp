#!/usr/bin/env node
// One-time local OAuth login: `npm run auth` (or `belgian-mcp-officient auth`).
// Starts a tiny server on OFFICIENT_REDIRECT_URI, prints the Officient authorize link, stores the tokens in TOKEN_DIR.
// Headless (remote machine): `npm run auth -- --code "<the full URL you were redirected to>"`.
// Not needed when you use a temporary token from the developer page (OFFICIENT_ACCESS_TOKEN).
import crypto from "node:crypto";
import http from "node:http";
import { clientFromEnv, defaultTokenDir } from "./client.js";

function codeFrom(input: string): string {
  try {
    return new URL(input).searchParams.get("code") ?? input;
  } catch {
    return input;
  }
}

export async function runAuth(argv = process.argv.slice(2)) {
  if (!process.env.OFFICIENT_CLIENT_ID || !process.env.OFFICIENT_CLIENT_SECRET) {
    console.error("Set OFFICIENT_CLIENT_ID and OFFICIENT_CLIENT_SECRET first (see .env.example).");
    process.exit(1);
  }
  // the login must produce OAuth tokens, so ignore a static token here
  const client = clientFromEnv({ staticToken: undefined });
  const redirect = new URL(process.env.OFFICIENT_REDIRECT_URI || "http://localhost:8765/callback");
  const done = async () => {
    const me = await client.get("/account");
    console.log(`Connected to ${me?.data?.company_name ?? "Officient"} (company ${me?.data?.company_id}). Tokens stored in ${defaultTokenDir()}.`);
  };

  const i = argv.indexOf("--code");
  if (i >= 0 && argv[i + 1]) {
    await client.exchangeCode(codeFrom(argv[i + 1]));
    await done();
    return;
  }

  const state = crypto.randomBytes(16).toString("hex");
  const url = client.authorizeUrl(state);
  await new Promise<void>((resolve, reject) => {
    const server = http.createServer(async (req, res) => {
      const u = new URL(req.url || "/", redirect);
      if (u.pathname !== redirect.pathname) return void res.writeHead(404).end();
      const code = u.searchParams.get("code");
      if (u.searchParams.get("state") !== state || !code) {
        res.writeHead(400).end(`Login failed: ${u.searchParams.get("error") ?? "missing code or wrong state"}`);
        return;
      }
      try {
        await client.exchangeCode(code);
        res.writeHead(200, { "Content-Type": "text/plain; charset=utf-8" }).end("Officient connected. You can close this tab.");
        server.close();
        resolve();
      } catch (e) {
        res.writeHead(500).end(String(e));
        server.close();
        reject(e);
      }
    });
    server.listen(Number(redirect.port || 80), redirect.hostname, () => {
      console.log(`Open this link and approve access in Officient:\n\n  ${url}\n\nWaiting for the redirect to ${redirect} ...`);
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
