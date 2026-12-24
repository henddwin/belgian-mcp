# @belgian-mcp/combell

MCP server for [Combell](https://www.combell.com), the Belgian hosting provider, built on the
[Combell API v2](https://api.combell.com/v2/documentation). It lets an AI agent answer questions like "which domain
names expire in the next two months", "where does the mail of this domain point", "which mailboxes are almost
full" or "which PHP version does this site run", straight from the Combell account.

* **Read-only by default.** The 18 read tools only send GET requests. `src/client.ts` refuses every other HTTP
  method before a request leaves the process unless `COMBELL_ALLOW_WRITE=1`.
* **Write tools are opt-in.** With `COMBELL_ALLOW_WRITE=1` eight extra tools appear for DNS records, mail aliases,
  mailbox auto-reply and auto-forward, and domain renewal. Their descriptions start with "Writes:".
* **Nothing that buys something.** Registering or transferring a domain, creating an account and requesting an SSL
  certificate are paid orders in the Combell API. This server has no tool for them, with or without the write flag.
  Passwords cannot be set and mailboxes, databases and hostings cannot be created or deleted through it either.
* Two transports: stdio (Claude Desktop, Claude Code, Cursor) and streamable HTTP at `/mcp` (remote connectors).
* Identical GET requests are cached (default 60 seconds) to save rate-limit budget. Any write clears the cache.

See [AGENTS.md](AGENTS.md) for what an agent should know about Combell's data before using these tools.

## Tools

| Tool | What comes back | Combell call(s) |
| --- | --- | --- |
| `combell_list_accounts` | Accounts (hosting packages): id, identifier, service pack id. Filter by asset type or identifier. | `GET /accounts` |
| `combell_get_account` | One account with its service pack and addons. | `GET /accounts/{accountId}` |
| `combell_list_servicepacks` | Service packs (package types) with id and name. | `GET /servicepacks` |
| `combell_list_domains` | All domain names with expiry date, days left and renewal state, soonest first, with counts. | `GET /domains` (all pages) |
| `combell_get_domain` | One domain: expiry, renewal, name servers, registrant. | `GET /domains/{domainName}` |
| `combell_list_dns_records` | All DNS records of a domain; filter by type, name or content. | `GET /dns/{domainName}/records` (all pages) |
| `combell_list_linux_hostings` | Linux hosting accounts. | `GET /linuxhostings` |
| `combell_get_linux_hosting` | Disk usage, IP, PHP version, FTP and SSH user names, sites with SSL state, database names; optionally cron tasks. | `GET /linuxhostings/{domainName}`, `GET /linuxhostings/{domainName}/scheduledtasks` |
| `combell_list_windows_hostings` | Windows hosting accounts. | `GET /windowshostings` |
| `combell_get_windows_hosting` | Disk usage, IP, application pool, sites and bindings, MSSQL database names. | `GET /windowshostings/{domainName}` |
| `combell_list_mailboxes` | Mailboxes of one domain with size used and allowed, fullest first. | `GET /mailboxes?domain_name=` |
| `combell_get_mailbox` | One mailbox with auto-reply and auto-forward settings. | `GET /mailboxes/{mailboxName}` |
| `combell_get_mail_zone` | Aliases, catch-all, anti-spam type, extra SMTP domains, mail accounts. | `GET /mailzones/{domainName}` |
| `combell_list_mysql_databases` | MySQL databases with host name and size used and allowed. | `GET /mysqldatabases` |
| `combell_get_mysql_database` | One database with its users, their rights and status. | `GET /mysqldatabases/{databaseName}`, `GET /mysqldatabases/{databaseName}/users` |
| `combell_list_ssl_certificates` | SSL certificates with expiry and days left, soonest first. | `GET /sslcertificates` (all pages) |
| `combell_get_ssl_certificate` | One certificate with every host name it covers. | `GET /sslcertificates/{sha1Fingerprint}` |
| `combell_get_provisioning_job` | Job status, or the created resources when it is done. | `GET /provisioningjobs/{jobId}` |

Only with `COMBELL_ALLOW_WRITE=1`:

| Tool | What it changes | Combell call(s) |
| --- | --- | --- |
| `combell_create_dns_record` | Creates a DNS record in the live zone. | `POST /dns/{domainName}/records` |
| `combell_update_dns_record` | Changes one DNS record. Reads it first and changes only the fields passed. | `GET` then `PUT /dns/{domainName}/records/{recordId}` |
| `combell_delete_dns_record` | Deletes one DNS record and returns what was deleted. | `GET` then `DELETE /dns/{domainName}/records/{recordId}` |
| `combell_set_mailbox_autoreply` | Turns the auto-reply of a mailbox on or off. When on, Combell sends the message to everyone who mails the mailbox. | `PUT /mailboxes/{mailboxName}/autoreply` |
| `combell_set_mailbox_autoforward` | Turns forwarding on or off. When on, incoming mail is sent to the given addresses. | `PUT /mailboxes/{mailboxName}/autoforward` |
| `combell_create_mail_alias` | Creates an alias that forwards to one or more addresses. | `POST /mailzones/{domainName}/aliases` |
| `combell_delete_mail_alias` | Deletes an alias. | `DELETE /mailzones/{domainName}/aliases/{emailAddress}` |
| `combell_set_domain_renewal` | Sets whether a domain renews at expiry. Renewal is invoiced by Combell; no renewal means the domain can be lost. | `PUT /domains/{domainName}/renew` |

All paths, parameters and fields come from the OpenAPI file Combell publishes at
`https://api.combell.com/v2/documentation/swagger-v2.json` (read on 15 December 2026, checked again against the
live file on 24 December 2026: every operation, query parameter, request body and schema field in
`test/fixtures/openapi-operations.json` still matches).

## Get API access (API key and secret)

The Combell API is the **reseller API**. Combell's documentation opens with "This API allows resellers to manage
their resources", and the help article is called
[How do I use the reseller's API?](https://www.combell.com/en/help/kb/how-do-i-use-the-resellers-api/).

1. You need a Combell **reseller account**. An existing customer can activate one online on
   [combell.com/en/reseller-hosting](https://www.combell.com/en/reseller-hosting). At the time of writing that page
   lists a one-time activation fee of 50 euro and a minimum of five hosting packages; check the page for the
   current conditions. If you are a customer of an agency that resells Combell, the agency holds the account and
   has to create the key.
2. Log in to the Combell control panel at [my.combell.com](https://my.combell.com) and create an **API key and
   secret**. The API documentation says "Get your api key and secret from your controlpanel" and that a leaked secret
   can be replaced there by generating a new key and secret. **Unverified:** the exact menu path. Combell's public
   pages do not show it; in the reseller control panel look for the API settings, or ask Combell support.
3. **Whitelist your IP address.** The documentation says: "Access is by default restricted for all IP addresses.
   You need to explicitly whitelist an IP or an IP range in your controlpanel." Add the public IP address of the
   machine that will run this server. Without it every call fails with `ip_address_not_whitelisted`.
4. Put the key in `COMBELL_API_KEY` and the secret in `COMBELL_API_SECRET`. Treat the secret like a password. It
   is used to sign requests and is never sent to Combell or shown in tool output.
5. For `combell_set_domain_renewal` the Combell user behind the key needs the finance role (documented on the
   endpoint).

**Unverified:** whether a regular Combell customer without a reseller account can create an API key. All of
Combell's own texts describe the API as a reseller feature.

## How requests are signed

Every request carries `Authorization: hmac <apikey>:<signature>:<nonce>:<unix timestamp>`. The signature is the
base64 HMAC-SHA256, keyed with the API secret, of this concatenation: API key, lowercased HTTP method, URL-encoded
lowercased path and query string starting with `/v2`, unix timestamp in seconds, nonce and, when there is a body,
the base64 MD5 hash of the body. The tests check the string to sign against the example in the illustration of
Combell's [Authentication chapter](https://api.combell.com/v2/documentation#section/Authentication).

The server clock must be right, because the timestamp is part of the signature.

**Unverified:** two details of the signature that the documentation and Combell's own
[PHP client](https://github.com/combell/combell-api) do not settle, and that could not be tested without a live key.
(a) The documentation says the path and query are lowercased before signing; the PHP client signs them as they
are. Both give the same result for lowercase paths, which is what this server sends for domain names and e-mail
addresses. A request whose path contains capitals (a MySQL database name, an SSL fingerprint, some record ids) is
signed the documented way. If Combell answers `authorization_hmac_invalid` on only those calls, this is the cause.
(b) The exact URL-encoding of unusual characters. The server therefore accepts only letters, digits and
`. _ @ + -` in values that end up in the URL, and refuses anything else with a clear error.

## Environment

All variables are listed in [.env.example](.env.example).

| Variable | Needed | Meaning |
| --- | --- | --- |
| `COMBELL_API_KEY` | yes | API key from the Combell control panel |
| `COMBELL_API_SECRET` | yes | API secret that belongs to the key |
| `COMBELL_ALLOW_WRITE` | no | `1` adds the write tools. Any other value keeps the server read-only. |
| `COMBELL_BASE_URL` | no | Scheme and host of the API, default `https://api.combell.com` |
| `COMBELL_CACHE_SECONDS` | no | Cache identical GET requests (default 60, 0 = off) |
| `MCP_ACCESS_KEY` | HTTP only | Shared secret, min 16 characters (`openssl rand -hex 32`) |
| `PORT` | HTTP only | Default 3000 |

## Run it locally

```bash
cd packages/combell
npm install
npm run build
npm test          # offline, synthetic answers checked against Combell's OpenAPI file, no network
```

### Claude Desktop

In `claude_desktop_config.json` (Settings > Developer > Edit Config):

```json
{
  "mcpServers": {
    "combell": {
      "command": "node",
      "args": ["/ABSOLUTE/PATH/belgian-mcp/packages/combell/dist/stdio.js"],
      "env": {
        "COMBELL_API_KEY": "your-api-key",
        "COMBELL_API_SECRET": "your-api-secret"
      }
    }
  }
}
```

Once the package is published to npm you can use `"command": "npx", "args": ["-y", "@belgian-mcp/combell"]` instead.

### Claude Code

```bash
claude mcp add combell \
  -e COMBELL_API_KEY=your-api-key \
  -e COMBELL_API_SECRET=your-api-secret \
  -- node /ABSOLUTE/PATH/belgian-mcp/packages/combell/dist/stdio.js
```

Running locally means Combell sees the public IP address of your own internet connection. Whitelist that address.
If your provider changes it, calls start failing with `ip_address_not_whitelisted` until you update the whitelist.

## Run it remote

HTTP mode serves streamable HTTP (stateless, JSON responses) at:

* `POST /mcp` with `Authorization: Bearer <MCP_ACCESS_KEY>`, or
* `POST /mcp/<MCP_ACCESS_KEY>` for clients that only accept a URL (for example a claude.ai custom connector).

It refuses to start without `MCP_ACCESS_KEY`. `GET /health` reports whether Combell and the key are configured and
whether write tools are on, without revealing any secret.

### A host with a fixed IP address (a VM, Railway, Fly.io or Render with a static outbound IP, Docker)

Because of Combell's IP whitelist, the host needs a **fixed outbound IP address**. This is the recommended way to
run the server remote.

```bash
npm install && npm run build
COMBELL_API_KEY=... COMBELL_API_SECRET=... MCP_ACCESS_KEY=$(openssl rand -hex 32) PORT=3000 npm start
```

Put it behind HTTPS, whitelist the host's outbound IP address at Combell, then add
`https://your-host/mcp/<MCP_ACCESS_KEY>` as a custom connector in Claude.

### Vercel

`vercel.json` and `api/index.js` are included: Vercel runs `npm run build` and serves the Express app from
`dist/http.js` as one function (region `fra1`, close to Belgium).

Serverless functions normally call out from changing IP addresses, and Combell refuses addresses that are not
whitelisted. On Vercel this only works when the project has fixed outbound IP addresses and those addresses are
whitelisted at Combell. **Unverified:** which Vercel plans offer fixed outbound addresses; check Vercel's
documentation. Without them, use a host with a fixed IP address.

1. Import the repository in Vercel and set **Root Directory** to `packages/combell`.
2. Add the environment variables `COMBELL_API_KEY`, `COMBELL_API_SECRET` and `MCP_ACCESS_KEY`.
3. Deploy, then open `https://<project>.vercel.app/health`: `combell_configured` and `mcp_access_key_configured`
   should both be `true`.
4. Connector URL: `https://<project>.vercel.app/mcp/<MCP_ACCESS_KEY>`.

On Vercel the server cannot refuse to boot, so without `MCP_ACCESS_KEY` every `/mcp` request answers 401.

## Hosted on mcp.vandam.ai

Use it without running anything yourself at `https://mcp.vandam.ai/combell/mcp`. Send your own Combell credentials as headers on every request:

- `X-Combell-Api-Key`: your API key
- `X-Combell-Api-Secret`: the secret that belongs to it

Nothing is stored; each request signs with the key and secret it carries. Hosted routes are read-only: the write tools are never listed there, whatever `COMBELL_ALLOW_WRITE` says.

## Errors

Nothing is retried or replaced by a weaker path. When Combell answers with an error, the tool returns it with the
HTTP status and Combell's error code and text, for example
`Combell returned HTTP 400 for POST /v2/dns/example.be/records: dns_invalid_ttl: The ttl for the record is invalid.`
On HTTP 429 the error includes the number of seconds from `Retry-After`. The full list of codes is on
[api.combell.com/v2/documentation/errorcodes](https://api.combell.com/v2/documentation/errorcodes).

**Unverified:** the JSON shape of error bodies other than HTTP 400. The OpenAPI file documents only the 400 body
(`validation_errors` with `error_code` and `error_text`). For other statuses the server reads `error_code` and
`error_text` when they are present and otherwise returns the raw body text.

## Security notes

* The API key and secret never appear in tool output or in `/health`; tests check this.
* Values that go into a URL are restricted to plain characters, so input cannot change the path that is signed.
* Tool output contains personal data from the account: registrant names and addresses, mailbox addresses, FTP and
  SSH user names. Passwords are never returned by the Combell API.
* Anyone with the MCP URL (or bearer token) can read the whole reseller account, and change DNS and mail settings
  when `COMBELL_ALLOW_WRITE=1`. Keep `MCP_ACCESS_KEY` secret and rotate it if it leaks. A leaked Combell secret is
  replaced by generating a new key and secret in the control panel.
* Turn writes on only where a person confirms each change. A wrong DNS record can take a website or all mail of a
  domain offline.
