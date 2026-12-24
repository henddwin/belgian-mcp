#!/usr/bin/env node
// Connection check: `npm run auth` (or `belgian-mcp-winbooks auth`).
// WinBooks on Web has no browser login for integrations. A licence admin grants access in the application and the
// exchange token arrives by e-mail. This command trades it for an access token, stores the tokens in TOKEN_DIR and,
// when WINBOOKS_FOLDER is set, reads one book period to prove the folder is reachable.
import { clientFromEnv, defaultTokenDir, typeName } from "./client.js";

export async function runAuth() {
  const client = clientFromEnv();
  await client.accessToken(true);
  console.log(`Connected to ${client.hostUrl}. Tokens stored in ${defaultTokenDir()}.`);
  if (process.env.WINBOOKS_FOLDER) {
    const periods = await client.query("BookPeriod", { entityType: typeName("Accounting", "BookPeriod"), maxResult: 1 });
    console.log(`Folder ${process.env.WINBOOKS_FOLDER} is reachable (${periods.length ? "a book period was read" : "no book periods yet"}).`);
  } else {
    console.log("Set WINBOOKS_FOLDER to the folder code you want to read by default.");
  }
}

if (process.argv[1]?.endsWith("/auth.js") || process.argv[1]?.endsWith("/auth.ts")) {
  runAuth().catch((e) => {
    console.error(e instanceof Error ? e.message : e);
    process.exit(1);
  });
}
