#!/usr/bin/env node
// One-time login: `npm run auth` (or `belgian-mcp-lightspeed auth`).
// Lightspeed only accepts https redirect URIs, so there is no local callback server. The flow is:
//   1. this prints the Lightspeed login link;
//   2. you log in and approve, and the browser is sent to LIGHTSPEED_REDIRECT_URI (default https://localhost)
//      with ?code=... in the address bar. That page does not need to load;
//   3. you paste that full URL here (or pass it with `--code "<url>"`), and the tokens are stored in TOKEN_DIR.
import crypto from "node:crypto";
import readline from "node:readline/promises";
import { clientFromEnv, defaultTokenDir } from "./client.js";

function parseRedirect(input: string): { code: string; state?: string } {
  const trimmed = input.trim();
  try {
    const u = new URL(trimmed);
    const error = u.searchParams.get("error");
    if (error) throw new Error(`Lightspeed refused the login: ${error} ${u.searchParams.get("error_description") ?? ""}`.trim());
    const code = u.searchParams.get("code");
    if (!code) throw new Error("That URL has no ?code= parameter. Copy the full address you were redirected to.");
    return { code, state: u.searchParams.get("state") ?? undefined };
  } catch (e) {
    if (e instanceof TypeError) return { code: trimmed }; // not a URL: treat it as the bare code
    throw e;
  }
}

export async function runAuth(argv = process.argv.slice(2)) {
  if (!process.env.LIGHTSPEED_CLIENT_ID || !process.env.LIGHTSPEED_CLIENT_SECRET) {
    console.error("Set LIGHTSPEED_CLIENT_ID and LIGHTSPEED_CLIENT_SECRET first (see .env.example).");
    process.exit(1);
  }
  const client = clientFromEnv();
  const redirect = process.env.LIGHTSPEED_REDIRECT_URI || "https://localhost";

  const finish = async (code: string) => {
    await client.exchangeCode(code, redirect);
    const scopes = await client.grantedScopes();
    console.log(`Lightspeed connected (${client.environment}). Tokens stored in ${defaultTokenDir()}.`);
    if (scopes) console.log(`Granted scopes: ${scopes.join(" ")}`);
  };

  const i = argv.indexOf("--code");
  if (i >= 0 && argv[i + 1]) {
    await finish(parseRedirect(argv[i + 1]).code);
    return;
  }

  const state = crypto.randomBytes(16).toString("hex");
  console.log(`Open this link and log in to Lightspeed (${client.environment}):\n\n  ${client.authorizeUrl(state, redirect)}\n`);
  console.log(`After you approve, the browser goes to ${redirect}/?...code=... The page may fail to load; that is expected.`);
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  let pasted: string;
  try {
    pasted = await rl.question("Paste the full URL from the address bar here: ");
  } finally {
    rl.close();
  }
  const parsed = parseRedirect(pasted);
  if (parsed.state && parsed.state !== state) {
    throw new Error("The state in that URL does not match this login attempt. Run the login again and use the new link.");
  }
  await finish(parsed.code);
}

if (process.argv[1]?.endsWith("/auth.js") || process.argv[1]?.endsWith("/auth.ts")) {
  runAuth().catch((e) => {
    console.error(e instanceof Error ? e.message : e);
    process.exit(1);
  });
}
