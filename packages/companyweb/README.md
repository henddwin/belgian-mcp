# @belgian-mcp/companyweb

MCP server for [Companyweb](https://www.companyweb.be), the Belgian company information service. With a Companyweb
subscription and API access, an AI agent can answer questions like "is this new customer financially healthy",
"who are the directors of this supplier", "what was their equity over the last three years" or "which customers on
our alert list changed this week".

* **Read-only by default.** The one tool that changes state, `companyweb_confirm_alert_changes`, exists only when
  `COMPANYWEB_ALLOW_WRITE=1`. On top of that, `src/client.ts` holds an allowlist of four of the six SOAP operations in
  the public WSDL, refuses a confirmation (`Alerts_FetchBulk` with `ConfirmedCompanies`) before a request leaves the
  process unless writes are enabled, and never sends `Alerts_AddCompany` or `Alerts_AddListOfCompanies`.
* **No tool adds companies to the alert list.** The WSDL has `Alerts_AddCompany` and `Alerts_AddListOfCompanies`, but
  both need an `IdentifierType` whose allowed values are not published anywhere public, so a tool would have to guess.
  Add companies to the alert list in the Companyweb web app.
* It talks to Companyweb's "à la carte" SOAP service, version 2.0, at
  `https://connect.companyweb.be/V2.0/alacarteService.asmx`. Every operation, request element and response field in
  this server comes from the public [WSDL](https://connect.companyweb.be/V2.0/alacarteService.asmx?WSDL)
  (read 15 December 2026, re-checked 24 December 2026).
* One company lookup returns every section of the customer's package. The server caches it (default 15 minutes), so
  asking for the profile, the directors and the group structure of the same company costs one API call.
* Two transports: stdio (Claude Desktop, Claude Code, Cursor) and streamable HTTP at `/mcp` (remote connectors).

See [AGENTS.md](AGENTS.md) for what an agent should know about the data before using these tools.

## Tools

| Tool | What comes back | Companyweb operation |
| --- | --- | --- |
| `companyweb_search_companies` | Companies matching a name, optionally narrowed by postal code or city: registration number, address, active or not. | SearchCompanies |
| `companyweb_get_company` | Profile of one company: name, legal form, VAT number, VAT liability, address, phone, email, website, status, dates, main activity, score and credit limit. | GetCompanyByVat / GetCompanyByRegistrationNumber |
| `companyweb_get_financial_health` | Health score, advised credit limit, payment behaviour, warnings, radar, bankruptcy, judicial reorganisation, RSZ/ONSS summonses, curators. | same lookup |
| `companyweb_get_annual_accounts` | Filed annual accounts per fiscal year (period, deposit date, type) with the figures as key/value pairs, newest first. | same lookup |
| `companyweb_list_directors` | Directors and other mandate holders with function and dates, and mandates the company holds elsewhere. | same lookup |
| `companyweb_get_group_structure` | Parent companies, subsidiaries with share percentages, declarations of liability, KYC linked companies and persons. | same lookup |
| `companyweb_list_establishments` | Establishment units, activity codes, joint committees, social security registration. | same lookup |
| `companyweb_list_publications` | Official publications with type, date, title and link, newest first. | same lookup |
| `companyweb_get_einvoicing_identifiers` | Peppol participant IDs with the document types the company can receive, LEI records, VAT liability. | same lookup |
| `companyweb_get_report_links` | Links to the Companyweb detail page, full report, custom report, annual accounts and KYC report. | same lookup |
| `companyweb_list_available_sections` | Which sections the package includes and which it does not. Use first to test the connection. | same lookup |
| `companyweb_list_alert_changes` | The next page of changed companies on the alert list and how many changes remain. Sends no confirmations (that this leaves the changes in place is unverified). | Alerts_FetchBulk |
| `companyweb_confirm_alert_changes` | Writes (only with `COMPANYWEB_ALLOW_WRITE=1`): mark changes as processed and get the next page (confirm behaviour unverified). | Alerts_FetchBulk with ConfirmedCompanies |

A section that is not part of the customer's contract comes back under `notIncludedInYourPackage`. That is different
from a section that is included but empty (an empty list or `null`).

## Get API access

Companyweb's API is not self-service. The service description (WSDL) is public, but the developer documentation at
[docs.companyweb.be](https://docs.companyweb.be) sits behind a login, and API access is granted on request.

1. Have a Companyweb subscription. Plans are on the [prices page](https://www.companyweb.be/en/order), which lists
   "Custom integrations" as an optional add-on. The login and password of a user on that subscription go into `COMPANYWEB_LOGIN` and `COMPANYWEB_PASSWORD`.
2. Ask Companyweb for API access through the
   [integrations contact form](https://www.companyweb.be/en/integrations/contact). The
   [custom integrations page](https://www.companyweb.be/en/integrations/build) says: "Contact us for access to our API,
   additional information, support or a demo", and that Companyweb provides "guidelines and test cases".
3. Companyweb then issues an integrator name (the WSDL element `ServiceIntegrator`) and a secret that belongs to it
   (unverified: no public Companyweb page describes this step). The integrator seems to identify the integrating software
   rather than the end user: the OCA Odoo connector ships one integrator name and secret for all its users, with a comment
   that Companyweb agreed to that. Put yours in `COMPANYWEB_SERVICE_INTEGRATOR` and `COMPANYWEB_INTEGRATOR_SECRET`.
   Ask at the same time which data sections your API package includes and whether lookups and alerts are billed per
   call.
4. Ask Companyweb to confirm how `LoginHash` is computed (see below).

### What is unverified

These points are not confirmed on a public Companyweb source. Check them with Companyweb before you rely on them.

* **LoginHash formula (unverified).** The WSDL requires a `LoginHash` but does not say how to compute it. This server
  uses SHA-1 (hex) of the lower-cased string `YYYYMMDD + login + password + integrator secret`, with today's date in
  Belgian time. That is the formula in the open-source OCA Odoo connector
  ([companyweb_base](https://github.com/OCA/l10n-belgium/tree/18.0/companyweb_base), `_cweb_create_hash`), which
  targets an earlier version of the service. No code was copied from it. If Companyweb rejects the hash, the error
  shows its status code and message.
* **Language codes (unverified).** The WSDL types `Language` as a free string. `NL`, `FR` and `EN` are the values the
  OCA connector sends.
* **Status codes (unverified).** Any non-zero `StatusCode` is shown as an error with Companyweb's `StatusMessage`. The
  OCA connector treats 101 and 302 as wrong credentials; other codes are not publicly documented.
* **Alert identifier types (unknown).** `IdentifierType` is a free string in the WSDL and its allowed values are not
  public. That is why this server has no tool to add companies to the alert list.
* **Alert list behaviour (unverified).** The WSDL has `Alerts_FetchBulk` with an optional `ConfirmedCompanies` list
  and a `RemainingChanges` count, but does not describe what they do. This server assumes that a fetch without
  `ConfirmedCompanies` changes nothing (so `companyweb_list_alert_changes` is marked read-only) and that confirming a
  company stops its current changes from coming back. Both are inferred from the element names.
* **Date format (unverified).** Dates are `xsd:int` in the WSDL. The server reads them as `YYYYMMDD`, as the OCA
  connector does, and shows any other value as `null`.
* **Annual account figure names (unverified).** Figures arrive as key/value pairs; the keys are passed through
  exactly as Companyweb names them. Their meaning is in the closed documentation.
* **Billing and rate limits (unverified).** Not published. Assume every uncached lookup and every alert counts.

## Environment

All variables are listed in [.env.example](.env.example).

| Variable | Needed | Meaning |
| --- | --- | --- |
| `COMPANYWEB_LOGIN` | yes | Login of a user on your Companyweb subscription |
| `COMPANYWEB_PASSWORD` | yes | That user's password |
| `COMPANYWEB_SERVICE_INTEGRATOR` | yes | Integrator name issued by Companyweb |
| `COMPANYWEB_INTEGRATOR_SECRET` | yes | Secret for that integrator, used only to compute the login hash |
| `COMPANYWEB_LANGUAGE` | no | `NL`, `FR` or `EN` (default `EN`) for descriptions in answers |
| `COMPANYWEB_ALLOW_WRITE` | no | `1` adds `companyweb_confirm_alert_changes` |
| `COMPANYWEB_CACHE_SECONDS` | no | Cache identical lookups (default 900, `0` = off) |
| `COMPANYWEB_BASE_URL` | no | Override of the service URL |
| `MCP_ACCESS_KEY` | HTTP only | Shared secret, min 16 characters (`openssl rand -hex 32`) |
| `PORT` | HTTP only | Default 3000 |

## Run it locally

```bash
cd packages/companyweb
npm install
npm run build
npm test          # offline, synthetic SOAP samples shaped after the WSDL, no network
```

### Claude Desktop

In `claude_desktop_config.json` (Settings > Developer > Edit Config):

```json
{
  "mcpServers": {
    "companyweb": {
      "command": "node",
      "args": ["/ABSOLUTE/PATH/belgian-mcp/packages/companyweb/dist/stdio.js"],
      "env": {
        "COMPANYWEB_LOGIN": "your-login",
        "COMPANYWEB_PASSWORD": "your-password",
        "COMPANYWEB_SERVICE_INTEGRATOR": "your-integrator-name",
        "COMPANYWEB_INTEGRATOR_SECRET": "your-integrator-secret",
        "COMPANYWEB_LANGUAGE": "NL"
      }
    }
  }
}
```

Once the package is published to npm you can use `"command": "npx", "args": ["-y", "@belgian-mcp/companyweb"]`.

### Claude Code

```bash
claude mcp add companyweb \
  -e COMPANYWEB_LOGIN=your-login \
  -e COMPANYWEB_PASSWORD=your-password \
  -e COMPANYWEB_SERVICE_INTEGRATOR=your-integrator-name \
  -e COMPANYWEB_INTEGRATOR_SECRET=your-integrator-secret \
  -- node /ABSOLUTE/PATH/belgian-mcp/packages/companyweb/dist/stdio.js
```

## Run it remote

HTTP mode serves streamable HTTP (stateless, JSON responses) at:

* `POST /mcp` with `Authorization: Bearer <MCP_ACCESS_KEY>`, or
* `POST /mcp/<MCP_ACCESS_KEY>` for clients that only accept a URL (for example a claude.ai custom connector).

It refuses to start without `MCP_ACCESS_KEY`. `GET /health` reports whether Companyweb and the key are configured,
without revealing them.

### Any Node host (Railway, Fly.io, Render, a VM, Docker)

```bash
npm install && npm run build
COMPANYWEB_LOGIN=... COMPANYWEB_PASSWORD=... COMPANYWEB_SERVICE_INTEGRATOR=... COMPANYWEB_INTEGRATOR_SECRET=... \
MCP_ACCESS_KEY=$(openssl rand -hex 32) PORT=3000 npm start
```

Put it behind HTTPS, then add `https://your-host/mcp/<MCP_ACCESS_KEY>` as a custom connector in Claude.

### Vercel

`vercel.json` and `api/index.js` are included: Vercel runs `npm run build` and serves the Express app from
`dist/http.js` as one function (region `fra1`).

1. Import the repository in Vercel and set **Root Directory** to `packages/companyweb`.
2. Add the four `COMPANYWEB_*` credentials and `MCP_ACCESS_KEY` as environment variables.
3. Deploy, then open `https://<project>.vercel.app/health`: `companyweb_configured` and `mcp_access_key_configured`
   should both be `true`.
4. Connector URL: `https://<project>.vercel.app/mcp/<MCP_ACCESS_KEY>`.

On Vercel the server cannot refuse to boot, so without `MCP_ACCESS_KEY` every `/mcp` request answers 401. The cache
lives per function instance, so it saves fewer calls there than on a long-running host.

## Hosted on mcp.vandam.ai

URL: `https://mcp.vandam.ai/companyweb/mcp`

Send your own Companyweb credentials as headers on every request; nothing is stored:

- `X-Companyweb-Login`
- `X-Companyweb-Password`
- `X-Companyweb-Service-Integrator`
- `X-Companyweb-Integrator-Secret`
- `X-Companyweb-Language` (optional: NL, FR or EN)

Hosted routes are read-only: `companyweb_confirm_alert_changes` is never registered there, whatever you send.

## Security notes

* The password and integrator secret are sent only inside the SOAP request over HTTPS; they never appear in tool
  output, errors or `/health`. Tests check that errors and tool output do not contain them.
* User input is XML-escaped before it goes into a SOAP envelope. Belgian enterprise numbers are checked (mod 97)
  before anything is sent.
* Anyone with the MCP URL can spend your Companyweb lookups. Keep `MCP_ACCESS_KEY` secret and rotate it if it leaks.
* Companyweb data is personal data where it concerns directors and sole traders. Use it for the purpose your contract
  allows (credit checks, KYC, keeping customer records up to date), not for direct marketing against the
  `directMarketing.optOut` flag.
