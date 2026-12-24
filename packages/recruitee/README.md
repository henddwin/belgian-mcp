# @belgian-mcp/recruitee

MCP server for [Tellent Recruitee](https://recruitee.com), the applicant tracking system (ATS) from Tellent that
Belgian SMEs and agencies use for job posts, candidate pipelines and hiring teams. It lets an AI agent answer
questions like "which jobs are open and how many candidates does each have" or "who is in the interview stage for the
Gent vacancy", straight from Recruitee.

* **Read-only by default.** Without extra settings the server only exposes lookup tools, and `src/client.ts` refuses
  every request that is not a GET before it leaves the process.
* **The write tool is opt-in** with `RECRUITEE_ALLOW_WRITE=1`. Its description starts with "Writes:".
* Two transports: stdio (Claude Desktop, Claude Code, Cursor) and streamable HTTP at `/mcp` (remote connectors).
* Not supported: moving candidates between stages, notes, evaluations, interviews, emails, uploading CV files,
  creating or changing offers, custom profile fields, requisitions, the Careers Site API and the Partner API. The ATS
  reference documents only a few endpoints (it calls itself work in progress), and this server wraps only documented
  ones.

See [AGENTS.md](AGENTS.md) for what an agent should know about Recruitee's data before using these tools.

Everything was built from the official [Recruitee API reference](https://docs.recruitee.com/reference/getting-started)
and Tellent's [/offers refactor and rate limiting document](https://www.tellent.com/hubfs/API%20Changes_Offers%20and%20Rate%20Limiting.pdf)
(linked from [this support article](https://support.recruitee.com/en/articles/12087172-upcoming-changes-to-your-custom-api-integrations)),
first read on 24 December 2026 and checked again endpoint by endpoint the same day. It was not run against a live
account; see [Unverified](#unverified).

### Other Recruitee MCP servers

Tellent publishes no official MCP server for Recruitee (no server on Tellent's or Recruitee's own pages and none in the
official MCP registry, checked 24 December 2026). A community server by appunite exists
([directory/recruitee-appunite.json](../../directory/recruitee-appunite.json),
[repo](https://github.com/appunite/recruitee-mcp-server)); it has no licence file and was last pushed in August 2025.
This server differs in that it follows the current `/offers` parameters from the 2025 refactor, keeps writes behind
`RECRUITEE_ALLOW_WRITE`, and runs hosted read-only on mcp.vandam.ai.

## Tools

### Read tools (always available)

| Tool | What comes back | Call |
| --- | --- | --- |
| `recruitee_check_connection` | Whether the token and company id work, number of departments, whether writes are on | `GET /c/{company_id}/departments` |
| `recruitee_list_offers` | Jobs and talent pools by status, department, location, recruiter or hiring manager; optional counters, description, salary | `GET /c/{company_id}/offers` |
| `recruitee_get_offer` | One job with its full record and its pipeline stages | `GET /c/{company_id}/offers/{id}` |
| `recruitee_search_candidates` | Candidates by free text or filters, with jobs, current stage, disqualification and GDPR retention date | `GET /c/{company_id}/search/new/candidates` |
| `recruitee_list_departments` | Departments with id, name and number of offers | `GET /c/{company_id}/departments` |
| `recruitee_list_locations` | Office locations with address and country code | `GET /c/{company_id}/locations` |

### Write tools (only with `RECRUITEE_ALLOW_WRITE=1`)

| Tool | What it does | Call |
| --- | --- | --- |
| `recruitee_create_candidate` | Writes: adds a candidate by hand (name, emails, phones, links, cover letter, CV link), optionally on jobs in their default stage | `POST /c/{company_id}/candidates` |

## Get API access

Any Recruitee user can make a personal API token; the pages below name no plan restriction.

1. Sign in to Recruitee with the user whose rights the agent should have. The token has exactly that user's
   permissions in that one company ([getting started](https://docs.recruitee.com/reference/getting-started)). A
   read-only reviewer role gives a token that can see less than an admin's.
2. Open Settings > Apps and plugins > Personal API tokens and click the new token button. Give it a label such as
   "belgian-mcp" ([FAQ API](https://support.recruitee.com/en/articles/8213076-faq-api)). The first time, Recruitee asks
   for your password ([getting started](https://docs.recruitee.com/reference/getting-started)).
3. Copy the token into `RECRUITEE_API_TOKEN`. Tokens do not expire unless revoked
   ([FAQ API](https://support.recruitee.com/en/articles/8213076-faq-api)).
4. Copy the company id shown on the same page into `RECRUITEE_COMPANY_ID`. The reference says the company subdomain
   also works ([offers reference](https://docs.recruitee.com/reference/offers-get)).

A team member without admin rights needs the "Manage API tokens" permission in their hiring role (Settings > Company >
Hiring Roles) to create tokens ([FAQ API](https://support.recruitee.com/en/articles/8213076-faq-api)). There is no
sandbox: every call, including the documentation's "Try It" button, runs on the real account.

## Environment

All variables are listed in [.env.example](.env.example).

| Variable | Needed | Meaning |
| --- | --- | --- |
| `RECRUITEE_API_TOKEN` | yes | Personal API token from Settings > Apps and plugins > Personal API tokens |
| `RECRUITEE_COMPANY_ID` | yes | Company id (or subdomain) shown on the API tokens page |
| `RECRUITEE_ALLOW_WRITE` | no | `1` adds the write tool. Default off. |
| `MCP_ACCESS_KEY` | HTTP only | Shared secret, min 16 characters (`openssl rand -hex 32`) |
| `PORT` | HTTP only | Default 3000 |

The API host is fixed at `https://api.recruitee.com`; there is no URL variable.

## Run it locally

```bash
cd packages/recruitee
npm install
npm run build
npm test          # offline, documented sample responses, no network
```

### Claude Desktop

In `claude_desktop_config.json` (Settings > Developer > Edit Config):

```json
{
  "mcpServers": {
    "recruitee": {
      "command": "node",
      "args": ["/ABSOLUTE/PATH/belgian-mcp/packages/recruitee/dist/stdio.js"],
      "env": { "RECRUITEE_API_TOKEN": "your-token", "RECRUITEE_COMPANY_ID": "your-company-id" }
    }
  }
}
```

### Claude Code

```bash
claude mcp add recruitee \
  -e RECRUITEE_API_TOKEN=your-token -e RECRUITEE_COMPANY_ID=your-company-id \
  -- node /ABSOLUTE/PATH/belgian-mcp/packages/recruitee/dist/stdio.js
```

## Run it remote

HTTP mode serves streamable HTTP (stateless, JSON responses) at `POST /mcp` with
`Authorization: Bearer <MCP_ACCESS_KEY>`, or `POST /mcp/<MCP_ACCESS_KEY>` for clients that only accept a URL. It
refuses to start without `MCP_ACCESS_KEY`. `GET /health` reports what is configured without revealing any secret.

```bash
npm install && npm run build
RECRUITEE_API_TOKEN=... RECRUITEE_COMPANY_ID=... MCP_ACCESS_KEY=$(openssl rand -hex 32) PORT=3000 npm start
```

Put it behind HTTPS, then add `https://your-host/mcp/<MCP_ACCESS_KEY>` as a custom connector in Claude.

## Hosted on mcp.vandam.ai

URL: `https://mcp.vandam.ai/recruitee/mcp`. Send your own credentials as headers on every request:
`X-Recruitee-Api-Token` and `X-Recruitee-Company-Id` (both required). Nothing is stored. Hosted routes are read-only:
the write tool is never offered there.

## Errors

When Recruitee answers with an error, the tool returns it as is: the HTTP status, Recruitee's `error` text, and a
hint for 401, 403, 404 and 429 (with the `x-ratelimit` header when present). An answer without the documented
array or object is reported as an error too. There is no cached, empty or partial answer in place of an error.

## Security notes

* The token is sent only in the `Authorization` header, never in a URL, a tool result or `/health`. Tests check this.
* The token acts as the user who made it, with all of that user's rights, and Recruitee cannot narrow its scope
  ([getting started](https://docs.recruitee.com/reference/getting-started)). Make it with a user whose role fits.
* The company id is checked (digits, letters and hyphens only) before it goes into the path, so it cannot point a
  request elsewhere.
* Candidate records are personal data under the GDPR. Anyone with the MCP URL can read them: keep `MCP_ACCESS_KEY`
  secret and rotate it if it leaks.
* Turn on `RECRUITEE_ALLOW_WRITE` only where a person confirms each write.

## Unverified

* No request in this package was run against a live account. Requests and response fields follow the reference
  samples and the Tellent document.
* The new `GET /offers` has no response sample on the reference page, which still shows only the legacy parameters.
  The filters (`statuses[]`, `department_ids[]`, `location_ids[]`, `recruiter_ids[]`, `hiring_manager_ids[]`,
  `offer_ids[]`), `include[]`, `page`, `limit` and the response fields come from Tellent's refactor document. That
  `include[]=location_ids` is a valid keyword is inferred from the document's "alternatives" slide, not its include
  table. The `offers.json` fixture is made by hand. The largest accepted `limit` for `/offers` is not documented; the
  tool caps it at 1000, the documented default.
* That `statuses[]` takes the same values as an offer's `status` field (draft, internal, published, closed, archived,
  from the `/offers/:id` reference) is an inference; the refactor document gives no list.
* The candidate search status filter: the reference table lists "Qualified", "Disqualified", "New" but its example
  uses lower-case `qualified`. Which case Recruitee accepts was not confirmed.
* The tool caps `recruitee_search_candidates` at 500 per page; the documented maximum is 10 000.
* Error bodies other than the 401 and 422 samples (403, 404, 429) are not documented; the server shows whatever text
  comes back.
* No plan restriction for API tokens was found on Recruitee's pages; whether every plan includes API access is not
  stated outright.
