# @belgian-mcp/clearfacts

An MCP server for [ClearFacts](https://www.clearfacts.be), the pre-accounting platform that Belgian accounting firms
give their clients to deliver purchase invoices, sales invoices and other documents. Your AI assistant (Claude, Cursor,
ChatGPT connectors and others) can list the administrations you have access to, read their journals, customers and
archive categories, read monthly document statistics, and check a document you uploaded.

It is **read-only by default**. Write tools (upload a document to the inbox, upload a file to the archive, add or edit
a staff login at the accounting firm) only appear when you set `CLEARFACTS_ALLOW_WRITE=1`.

The ClearFacts API is small, and this server does not pretend otherwise. The API **cannot list or search documents**,
and it exposes no invoice amounts, no suppliers and no bookings. The developer documentation states that an endpoint
that is not described there is not available. What the API does well is the delivery side: who the administrations
are, where documents go, and getting a file into the right inbox or archive.

> **Official MCP server?** As of December 2026 ClearFacts does not publish its own MCP server on its developer site.
> If it releases one, prefer it.

## Tools

| Tool | What it returns | Writes |
| --- | --- | --- |
| `clearfacts_get_current_user` | The user the token belongs to (username, email). Use it to check the connection. | |
| `clearfacts_get_accountant` | The accounting firm behind the platform: name, company number, email, address. | |
| `clearfacts_list_administrations` | Administrations (client companies) you can access, filtered by name, number or account manager. | |
| `clearfacts_get_administration` | One administration with address, account manager and the delivery email addresses per document type. | |
| `clearfacts_list_journals` | Journals of an administration: type, credit-note flag, default flag, last document number. | |
| `clearfacts_list_customers` | Customers of an administration: id, name, company number, email, phone, address. | |
| `clearfacts_get_document` | One uploaded document by id: date, comment, file name, pages, invoice type and payment state. | |
| `clearfacts_list_archive_categories` | Archive categories of an administration, for the various and the permanent archive. | |
| `clearfacts_get_company_statistics` | Monthly counts per administration: documents processed, or invoices recognised automatically (AIR). | |
| `clearfacts_list_associates` | Staff of the accounting firm on ClearFacts: name, email, role, active, groups. | |
| `clearfacts_list_associate_groups` | Associate groups (teams) of the accounting firm. | |
| `clearfacts_upload_document` | Upload a purchase invoice, sales invoice or various document to the inbox of an administration. | yes |
| `clearfacts_upload_archive_file` | Upload a file into the various or permanent archive of an administration, under a category. | yes |
| `clearfacts_add_associate` | Create a staff login at the accounting firm. Sends an activation email by default. | yes |
| `clearfacts_edit_associate` | Change a staff login: name, email, role, language, groups, active. | yes |

Nothing here deletes data or moves money. The two upload tools deliver a file to the accounting firm or to the
client's archive, and the API has no call to take an upload back. `clearfacts_add_associate` makes ClearFacts send an
email to the new person unless you switch that off. The `updateAppInfo` mutation of the API is not wrapped, because it
only applies to partner apps that ClearFacts support has connected.

The associate tools and the statistics are meant for users of the accounting firm. A client user will normally get a
permission error on them.

## Get API access

The [developer documentation](https://developer.clearfacts.be/#introduction) says the API is "available to all our
users, partners, and app developers". You need a ClearFacts login. Clients get one from their accountant; a developer
without one has to
[ask an accountant for an account](https://developer.clearfacts.be/#personal-access-token). Developer support is
reachable at dev-support at clearfacts dot be.

### Option 1: personal access token (simplest, about 2 minutes)

Steps as documented under [Personal Access Token](https://developer.clearfacts.be/#personal-access-token):

1. Log in to the ClearFacts web platform (your accountant's ClearFacts address).
2. In the top right corner, click your profile and choose **Integrations**.
3. Click **Create new token** and give it a name, for example "AI assistant".
4. Select the scopes (see the table below). For read-only use, select every read scope and leave out
   `upload_document`, `archive_actions` and `associate_actions`.
5. Save, and copy the token at once. It is shown only one time. It is 80 characters long and does not expire.
6. Put it in `.env`:

   ```sh
   cp .env.example .env
   # fill CLEARFACTS_ACCESS_TOKEN
   ```

Treat the token like a password. If it leaks, revoke it on the same Integrations page and create a new one.

### Option 2: OpenID Connect (for a shared or hosted setup)

Steps as documented under [OpenID Connect](https://developer.clearfacts.be/#openid-connect):

1. In ClearFacts, open your profile, choose **Integrations** and click **Create new application**.
2. Give it a name and fill in the redirect URI `http://localhost:8765/callback` (or your own, then set
   `CLEARFACTS_REDIRECT_URI` to the same value). For HTTP mode on a server use `https://<your-host>/oauth/callback`.
3. Save, and copy the client id and client secret. They are shown only one time.
4. Put them in `.env` as `CLEARFACTS_CLIENT_ID` and `CLEARFACTS_CLIENT_SECRET`, and leave `CLEARFACTS_ACCESS_TOKEN` empty.
5. Log in once:

   ```sh
   npm install
   npm run auth
   ```

   Open the printed link, approve, and you land back on localhost. The tokens are saved in `TOKEN_DIR`
   (default `~/.belgian-mcp/clearfacts/clearfacts-tokens.json`, mode 0600). On a remote machine without a browser,
   open the link on your laptop, copy the URL you are redirected to, and run `npm run auth -- --code "<that URL>"`.

The server always requests the `offline_access` scope. ClearFacts then issues an access token that is valid for one
hour and a refresh token that is valid for 30 days, and every refresh returns a new refresh token and revokes the old
pair at once, with no grace period ([Refresh Tokens](https://developer.clearfacts.be/#refresh-tokens),
[Refresh Token FAQ](https://developer.clearfacts.be/#refresh-token-faq)). Token requests go to the login domain
(`login.clearfacts.be`, or the domain in `CLEARFACTS_LOGIN_URL`); the FAQ says not to use `api.clearfacts.be` for
them. The server writes the token file atomically and locks it during a refresh, so only one refresh runs at a time. If the server is not used for 30 days the refresh token expires and you run `npm run auth`
again. A personal access token has none of this, which is why it is the simpler choice for one person.

ClearFacts keeps at most 35 non-revoked access tokens per user, application and set of scopes, and revokes the least
recently used one when a new login goes over that limit. Each `npm run auth` takes a slot; a refresh does not. The FAQ
also says OpenID Connect access tokens issued after 1 May 2027 will no longer be long-lived, so the refresh-token
setup here is the one that keeps working.

To show your accountant's own login page instead of the generic one, set `CLEARFACTS_LOGIN_URL` to their domain, for
example `https://acme.clearfacts.be`
([Auto Discovery](https://developer.clearfacts.be/#openid-connect)).

### Scopes

From the [Scopes and Claims](https://developer.clearfacts.be/#scopes-and-claims) table:

| Scope | Needed for |
| --- | --- |
| `openid`, `email`, `profile` | `clearfacts_get_current_user` (OpenID Connect logins must always request `openid`) |
| `offline_access` | Refresh tokens (OpenID Connect only) |
| `accountant` | `clearfacts_get_accountant` |
| `read_administrations` | `clearfacts_list_administrations`, `clearfacts_get_administration` |
| `journal_read` | `clearfacts_list_journals` |
| `contact_read` | `clearfacts_list_customers` |
| `archive_read` | `clearfacts_list_archive_categories` |
| `statistics` | `clearfacts_get_company_statistics` |
| `associate_read` | `clearfacts_list_associates`, `clearfacts_list_associate_groups` |
| `upload_document` | `clearfacts_upload_document` |
| `archive_actions` | `clearfacts_upload_archive_file` |
| `associate_actions` | `clearfacts_add_associate`, `clearfacts_edit_associate` |

With OpenID Connect the server requests all read scopes, and adds the three write scopes only when
`CLEARFACTS_ALLOW_WRITE=1` is set at login time. Set `CLEARFACTS_SCOPES` to request a narrower list. If you turn
writes on later, log in again so the token gets the write scopes.

## Run it locally (stdio)

```sh
npm install
npm run build
```

Claude Code:

```sh
claude mcp add clearfacts -e CLEARFACTS_ACCESS_TOKEN=... -- node /path/to/belgian-mcp/packages/clearfacts/dist/cli.js
```

Claude Desktop or Cursor (`claude_desktop_config.json` / `.cursor/mcp.json`):

```json
{
  "mcpServers": {
    "clearfacts": {
      "command": "node",
      "args": ["/path/to/belgian-mcp/packages/clearfacts/dist/cli.js"],
      "env": {
        "CLEARFACTS_ACCESS_TOKEN": "...",
        "CLEARFACTS_ALLOW_WRITE": "0"
      }
    }
  }
}
```

Once published to npm, `npx -y @belgian-mcp/clearfacts` replaces the `node .../dist/cli.js` path
(`belgian-mcp-clearfacts auth` for the OpenID Connect login).

In stdio mode the upload tools accept `file_path`, a path on your own machine. The server reads that one file and
sends it to ClearFacts.

## Run it remote (streamable HTTP)

```sh
export MCP_ACCESS_KEY=$(openssl rand -hex 32)   # required, the server refuses to start without it
export CLEARFACTS_ACCESS_TOKEN=...              # or the OpenID Connect variables plus PUBLIC_URL
npm run build && npm run start:http             # or: belgian-mcp-clearfacts http
```

- MCP endpoint: `POST /mcp` with `Authorization: Bearer <MCP_ACCESS_KEY>`, or `POST /mcp/<MCP_ACCESS_KEY>` for clients
  that only take a URL.
- With OpenID Connect, log in on the server by opening `https://<host>/auth/<MCP_ACCESS_KEY>` in a browser (needs
  `PUBLIC_URL` and the `/oauth/callback` redirect URI on your application), or run `npm run auth` elsewhere and seed
  the server with `CLEARFACTS_REFRESH_TOKEN` (used once, when no token file exists). Put `TOKEN_DIR` on a persistent
  volume, because the refresh token rotates and must survive restarts.
- In HTTP mode the upload tools do not read files from the server's disk. The file is sent as `content_base64`.
  Files up to 25 MB are accepted; that limit is this server's, since ClearFacts documents none.
- `GET /health` reports liveness.

## Hosted on mcp.vandam.ai

Use `https://mcp.vandam.ai/clearfacts/mcp` with your own account by sending the header
`X-Clearfacts-Access-Token: <personal access token>` on every request (add `X-Clearfacts-Login-Url` for an
accountant's own login domain). The token is only used for that request and nothing is stored. Hosted routes are
read-only: the write tools are never registered there. VANDAM client links connect through OpenID Connect instead,
and the rotating refresh token is kept in an encrypted token database.

## Environment

See [`.env.example`](.env.example). Secrets only come from the environment, never from files in the repo.

## Errors

The server never returns a partial or made-up answer. When ClearFacts refuses a call, the tool returns an error with
the HTTP status and ClearFacts' own message. ClearFacts reports most errors, including a missing, expired or revoked token, as
HTTP 200 with a GraphQL `errors` array, so the status in the message is often 200. An expired access token comes back
as "The resource owner or authorization server denied the request. Access token is expired"
([Refresh Token FAQ](https://developer.clearfacts.be/#refresh-token-faq)); in OpenID Connect mode the server then
refreshes once and repeats the call. Queries are retried on HTTP 429, on
5xx and on network errors. Uploads and other mutations are never retried, so a file cannot arrive twice.

## Not confirmed on the vendor documentation (unverified)

- **Company number format.** The recipes use `0123123123` and the schema reference gives `BE0123456789` as the
  example. The server removes spaces, dots and dashes and otherwise sends the number as you give it. Whether both
  forms are accepted by every query is unverified. If one form returns nothing, try the other.
- **Scope per query.** The documentation lists scopes with a short description but does not map them to queries. The
  table above follows those descriptions. The scope that `clearfacts_get_document` needs is unverified
  (`upload_document` is the likely one).
- **Authorization code exchange.** The documentation shows the refresh request but not the code exchange. The server
  posts `client_id`, `client_secret`, `grant_type=authorization_code`, `code` and `redirect_uri` to the
  `token_endpoint` of the
  [discovery document](https://login.clearfacts.be/.well-known/openid-configuration), which declares
  `client_secret_post`. That the code exchange answers with the same fields as the documented migration response
  (`token_type`, `expires_in`, `access_token`, `refresh_token`) is assumed from the OAuth 2.0 standard.
- **Page size of `administrations`.** The `first` argument has no documented maximum. The server asks for 100 and
  keeps paging until an empty page, so it is correct whatever the cap is.
- **`processing` statistics paging.** The `offset` argument exists, but the page size is not documented. The tool
  passes `offset` through and does not page by itself.
- **Statistics query name.** The recipe calls it `getCompanyStatistics` and the schema reference calls it
  `companyStatistics`. The live endpoint accepts both names; the server uses the one from the schema reference.
- **Rate limits.** None are documented.
- **File size limit for uploads.** None is documented.

All 14 GraphQL documents this server sends were checked for schema validity against the live endpoint without a
token (24 December 2026), and every type, field and argument was compared with the schema reference. No call was made with a real account, so response contents are tested only against the
documented samples.

## Development

```sh
npm test        # offline: vitest with a fake ClearFacts API, no network
npm run build
```

Queries follow the official documentation at <https://developer.clearfacts.be/> and the schema reference at
<https://assets-prod.cdn.clearfacts.be/doc/index.html>. See [AGENTS.md](AGENTS.md) for what an AI agent should know
about ClearFacts' data.

## Licence

MIT. Not affiliated with or endorsed by ClearFacts.
