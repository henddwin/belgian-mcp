#!/usr/bin/env node
// One-time local OpenID Connect login (not needed when CLEARFACTS_ACCESS_TOKEN holds a personal access token): `npm run auth` (or `belgian-mcp-clearfacts auth`).
// Starts a tiny server on CLEARFACTS_REDIRECT_URI, prints the ClearFacts login link, stores the tokens in TOKEN_DIR.
// Headless (remote machine): `npm run auth -- --code "<the full URL you were redirected to>"`.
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
  if (process.env.CLEARFACTS_ACCESS_TOKEN) {
    console.error("CLEARFACTS_ACCESS_TOKEN is set: the server uses that personal access token and needs no login. Unset it to use OpenID Connect.");
    process.exit(1);
  }
  if (!process.env.CLEARFACTS_CLIENT_ID || !process.env.CLEARFACTS_CLIENT_SECRET) {
    console.error("Set CLEARFACTS_CLIENT_ID and CLEARFACTS_CLIENT_SECRET first (see .env.example).");
    process.exit(1);
  }
  const client = clientFromEnv();
  const redirect = new URL(process.env.CLEARFACTS_REDIRECT_URI || "http://localhost:8765/callback");
  const done = async () => {
    const me = await client.userinfo();
    console.log(`Connected as ${me.username ?? me.email ?? me.sub}. Tokens stored in ${defaultTokenDir()}.`);
  };

  const i = argv.indexOf("--code");
  if (i >= 0 && argv[i + 1]) {
    await client.exchangeCode(codeFrom(argv[i + 1]), redirect.toString());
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
      if (u.searchParams.get("state") !== state || !code) {
        res.writeHead(400).end(`Login failed: ${u.searchParams.get("error") ?? "bad state"}`);
        return;
      }
      try {
        await client.exchangeCode(code, redirect.toString());
        res.writeHead(200, { "Content-Type": "text/plain; charset=utf-8" }).end("ClearFacts connected. You can close this tab.");
        server.close();
        resolve();
      } catch (e) {
        res.writeHead(500).end(String(e));
        server.close();
        reject(e);
      }
    });
    server.listen(Number(redirect.port || 80), redirect.hostname, () => {
      console.log(`Open this link and log in to ClearFacts:\n\n  ${url}\n\nWaiting for the redirect to ${redirect} ...`);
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
