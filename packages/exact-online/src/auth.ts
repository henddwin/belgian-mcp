#!/usr/bin/env node
// One-time login: `npm run auth` (or `belgian-mcp-exact-online auth`).
// Exact requires the redirect URI to be a public HTTPS URL and does not accept localhost ("Step 1. Get Client ID and
// Client Secret" and "Step 2. Set up authorization requests", support.exactonline.com). So this command prints the
// login link; after logging in you copy the URL you were redirected to (the page itself does not need to load) and run
// `npm run auth -- --code "<that URL>"`. The authorization code is valid for three minutes and can be used once.
import crypto from "node:crypto";
import { clientFromEnv, defaultTokenDir } from "./client.js";

/** Takes the full redirect URL or the bare code, and returns the decoded code (Exact: "%21 should be changed to !"). */
export function codeFrom(input: string): string {
  const raw = input.trim();
  try {
    const code = new URL(raw).searchParams.get("code");
    if (code) return code;
  } catch {
    /* not a URL: a bare code */
  }
  return raw.includes("%") ? decodeURIComponent(raw) : raw;
}

export function checkRedirectUri(value: string | undefined): URL {
  if (!value) {
    throw new Error(
      "Set EXACT_ONLINE_REDIRECT_URI to the redirect URI registered on your Exact Online app. Exact requires a public https URL (no localhost).",
    );
  }
  const url = new URL(value);
  if (url.protocol !== "https:" || ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)) {
    throw new Error(
      `EXACT_ONLINE_REDIRECT_URI must be a public https URL; Exact rejects ${value} (localhost and http are not allowed).`,
    );
  }
  return url;
}

export async function runAuth(argv = process.argv.slice(2)) {
  if (!process.env.EXACT_ONLINE_CLIENT_ID || !process.env.EXACT_ONLINE_CLIENT_SECRET) {
    console.error("Set EXACT_ONLINE_CLIENT_ID and EXACT_ONLINE_CLIENT_SECRET first (see .env.example).");
    process.exit(1);
  }
  const redirect = checkRedirectUri(process.env.EXACT_ONLINE_REDIRECT_URI).toString();
  const client = clientFromEnv();

  const i = argv.indexOf("--code");
  if (i >= 0 && argv[i + 1]) {
    await client.exchangeCode(codeFrom(argv[i + 1]), redirect);
    const me = await client.me();
    console.log(
      `Connected as ${me.FullName ?? ""} <${me.Email ?? ""}>, current division ${me.CurrentDivision}. Tokens stored in ${defaultTokenDir()}.`,
    );
    return;
  }

  const state = crypto.randomBytes(16).toString("hex");
  console.log(`Open this link and log in to Exact Online:\n\n  ${client.authorizeUrl(state, redirect)}\n`);
  console.log(
    `You are then sent to ${redirect}?code=... (the page does not need to load). Within three minutes, copy that full URL and run:\n\n  npm run auth -- --code "<url>"\n`,
  );
}

if (process.argv[1]?.endsWith("/auth.js") || process.argv[1]?.endsWith("/auth.ts")) {
  runAuth().catch((e) => {
    console.error(e instanceof Error ? e.message : e);
    process.exit(1);
  });
}
