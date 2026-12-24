# @belgian-mcp/yuki

Read-only MCP server for [Yuki](https://www.yuki.be), the online bookkeeping platform used by many Belgian
(and Dutch) companies and their accountants. It lets an AI agent answer questions like "who still owes us money",
"what did we pay this supplier in October" or "what is the accountant still waiting for", straight from Yuki.

* **Read-only.** There are no write tools. On top of that, `src/client.ts` holds an allowlist
  (`READ_ONLY_METHODS`) of the SOAP methods this server may call; anything else (booking journals, updating
  contacts, uploading documents) is refused before a request leaves the process.
* Belgian host `api.yukiworks.be` by default, Dutch host with `YUKI_REGION=nl`.
* Two transports: stdio (Claude Desktop, Claude Code, Cursor) and streamable HTTP at `/mcp` (remote connectors).
* Identical calls are cached (default 5 minutes) to stay well within Yuki's daily call budget.

See [AGENTS.md](AGENTS.md) for what an agent should know about Yuki's data before using these tools.

## Tools

| Tool | What comes back | Yuki call(s) |
| --- | --- | --- |
| `yuki_get_administration` | The company the key reads from: name, address, VAT number, domain. Use first to test the connection. | Accounting.Administrations |
| `yuki_list_open_receivables` | Unpaid sales invoices with total, aging buckets and top customers, optionally as of a past date. | Accounting.OutstandingDebtorItems(ByDateOutstanding) |
| `yuki_list_open_payables` | Unpaid purchase invoices with total, aging buckets and top suppliers, optionally as of a past date. | Accounting.OutstandingCreditorItems(ByDateOutstanding) |
| `yuki_check_invoice_status` | Whether one invoice number or payment reference is still open, and for how much. | Accounting.CheckOutstandingItemAdmin |
| `yuki_get_gl_balances` | Balance per ledger account on a date, commercial or fiscal, filter by code prefix. | Accounting.GLAccountBalance(Fiscal) |
| `yuki_list_gl_transactions` | Bookings on one ledger account in a period; `detailed` adds document, VAT and contact. | Accounting.GLAccountTransactions, AccountingInfo.GetTransactions |
| `yuki_list_bank_transactions` | Money in and out on the bank accounts (class 55) with totals. | AccountingInfo.GetGLAccountScheme + Accounting.GLAccountTransactions |
| `yuki_list_gl_accounts` | The chart of accounts, searchable by text or code prefix. | AccountingInfo.GetGLAccountScheme |
| `yuki_get_net_revenue` | Net revenue as Yuki calculates it between two dates. | Accounting.NetRevenue |
| `yuki_search_contacts` | Customers and suppliers by name, VAT number, city, email, ... | Contact.SearchContacts |
| `yuki_search_documents` | Invoices, receipts and statements in the Yuki archive. | Archive.SearchDocuments |
| `yuki_list_document_folders` | Archive folders with their IDs. | Archive.DocumentFolders |
| `yuki_get_document` | One archive document plus a temporary download link. | Archive.FindDocument + Archive.DocumentDownloadUrl |
| `yuki_list_open_questions` | Questions the accountant or Yuki back office still has. | Backoffice.GetOutstandingQuestions |

## Get API access (webservice access key)

Yuki calls its API key a *webservice access key*. You need the key and the *administration ID* of the company.
Yuki's own guides: [Set up web services in domain and/or administration](https://support.yuki.nl/en/support/solutions/articles/80000787845-set-up-web-services-in-domain-and-or-administration)
and [Where can I find the API key and Administration ID](https://support.yuki.nl/en/support/solutions/articles/80000786451-where-can-i-find-the-api-key-and-administration-id-in-yuki-).

1. Log in to Yuki with a user that has the **Management** (or Backoffice / Portal administrator) role. If you are not
   allowed to create keys, ask your accountant: they usually manage the Yuki domain.
2. Open the web services screen: click the **Settings** icon in the navigation bar, then **Web services**
   (or: **Home** > **My domain** > the administration name > **Web services**).
3. Click **+** to create a key.
4. Choose the level: **Administration** (one company, recommended) or **Domain** (all administrations in the domain).
5. Tick **only the read web services** you need: Accounting, AccountingInfo, Archive, Contact, Backoffice.
   Leave Sales / Purchase / upload services unticked. This is a second lock next to the server's own allowlist.
6. Save. Copy the **access key** and the **administration ID** (a GUID shown on the same screen).
7. Put them in `YUKI_ACCESS_KEY` and `YUKI_ADMINISTRATION_ID`. Treat the key like a password.

Belgian administrations live on `api.yukiworks.be` (the default). If you get "Domain has no active database",
you are on the wrong region: set `YUKI_REGION=nl` for a Dutch administration.

## Environment

All variables are listed in [.env.example](.env.example).

| Variable | Needed | Meaning |
| --- | --- | --- |
| `YUKI_ACCESS_KEY` | yes | Webservice access key |
| `YUKI_ADMINISTRATION_ID` | yes | Administration GUID |
| `YUKI_REGION` | no | `be` (default) or `nl` |
| `YUKI_BASE_URL` | no | Full override of the webservice URL |
| `YUKI_DOMAIN_ID` | no | Domain for the contacts service; read automatically otherwise |
| `YUKI_CACHE_SECONDS` | no | Cache identical calls (default 300, 0 = off) |
| `MCP_ACCESS_KEY` | HTTP only | Shared secret, min 16 characters (`openssl rand -hex 32`) |
| `PORT` | HTTP only | Default 3000 |

## Run it locally

```bash
cd packages/yuki
npm install
npm run build
npm test          # offline, recorded/documented SOAP samples, no network
```

### Claude Desktop

In `claude_desktop_config.json` (Settings > Developer > Edit Config):

```json
{
  "mcpServers": {
    "yuki": {
      "command": "node",
      "args": ["/ABSOLUTE/PATH/belgian-mcp/packages/yuki/dist/stdio.js"],
      "env": {
        "YUKI_ACCESS_KEY": "your-access-key",
        "YUKI_ADMINISTRATION_ID": "your-administration-guid",
        "YUKI_REGION": "be"
      }
    }
  }
}
```

Once the package is published to npm you can use `"command": "npx", "args": ["-y", "@belgian-mcp/yuki"]` instead.

### Claude Code

```bash
claude mcp add yuki \
  -e YUKI_ACCESS_KEY=your-access-key \
  -e YUKI_ADMINISTRATION_ID=your-administration-guid \
  -e YUKI_REGION=be \
  -- node /ABSOLUTE/PATH/belgian-mcp/packages/yuki/dist/stdio.js
```

## Run it remote

HTTP mode serves streamable HTTP (stateless, JSON responses) at:

* `POST /mcp` with `Authorization: Bearer <MCP_ACCESS_KEY>`, or
* `POST /mcp/<MCP_ACCESS_KEY>` for clients that only accept a URL (for example a claude.ai custom connector).

It refuses to start without `MCP_ACCESS_KEY`. `GET /health` reports whether Yuki and the key are configured,
without revealing them.

### Any Node host (Railway, Fly.io, Render, a VM, Docker)

```bash
npm install && npm run build
YUKI_ACCESS_KEY=... YUKI_ADMINISTRATION_ID=... MCP_ACCESS_KEY=$(openssl rand -hex 32) PORT=3000 npm start
```

Put it behind HTTPS. Then add `https://your-host/mcp/<MCP_ACCESS_KEY>` as a custom connector in Claude.

### Vercel

`vercel.json` and `api/index.js` are included: Vercel runs `npm run build` and serves the Express app from
`dist/http.js` as one function (region `fra1`, close to Belgium).

1. Import the repository in Vercel and set **Root Directory** to `packages/yuki`.
2. Add the environment variables `YUKI_ACCESS_KEY`, `YUKI_ADMINISTRATION_ID`, `MCP_ACCESS_KEY` (and `YUKI_REGION`
   if not Belgian).
3. Deploy, then open `https://<project>.vercel.app/health`: `yuki_configured` and `mcp_access_key_configured`
   should both be `true`.
4. Connector URL: `https://<project>.vercel.app/mcp/<MCP_ACCESS_KEY>`.

On Vercel the server cannot refuse to boot, so without `MCP_ACCESS_KEY` every `/mcp` request answers 401.

## Hosted on mcp.vandam.ai

Use `https://mcp.vandam.ai/yuki/mcp` without running anything yourself. Send your own Yuki credentials as headers on every request; nothing is stored:

- `X-Yuki-Access-Key` (required)
- `X-Yuki-Administration-Id` (required)
- `X-Yuki-Region` (optional, `be` or `nl`, default `be`)
- `X-Yuki-Domain-Id` (optional)

Hosted routes are read-only. `YUKI_BASE_URL` is not accepted there; pick the region instead.

## Security notes

* The access key never appears in tool output or in `/health`; tests check this.
* User input is XML-escaped before it goes into a SOAP envelope.
* Anyone with the MCP URL (or bearer token) can read the company's books. Keep `MCP_ACCESS_KEY` secret and rotate it
  if it leaks; you can also revoke the Yuki key on the Web services screen at any time.

## Credits

Adapted MIT code and fixtures are credited in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
