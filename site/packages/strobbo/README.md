# Strobbo MCP server

An MCP server for [Strobbo](https://strobbo.com), the staff planning, time registration and Dimona tool that Belgian
restaurants, bars, hotels, event venues and shops use. Strobbo is based in Lommel and is part of the Protime group
([strobbo.com](https://strobbo.com/be-nl/api/), footer).

It lets an AI agent (Claude, ChatGPT, Cursor, ...) read the planning, open shifts, clockings, absences, payroll export
lines, labour cost and the reporting module of one Strobbo account. It is **read-only by default**. With
`STROBBO_ALLOW_WRITE=1` it can also create and delete open shifts and import a day's revenue.

National register numbers (INSZ/NISS), bank accounts, birth data and GPS clock-in locations are replaced with
`[hidden]` in every answer unless the operator sets `STROBBO_INCLUDE_SENSITIVE=1`.

Read [AGENTS.md](AGENTS.md) for how Strobbo's data fits together and what to ask first.

Every endpoint, parameter, header and response field here comes from Strobbo's public OpenAPI document
(`owr-public-services` 1.104.0), published at <https://services.strobbo.com/api/documentation> and read on
24 December 2026. Points that document does not settle are marked **unverified** below.

## Tools

| Tool | What it returns | Strobbo endpoint | Writes |
| --- | --- | --- | --- |
| `strobbo_check_connection` | Whether the key is accepted, API host, auth mode | `GET /system` | no |
| `strobbo_list_workspaces` | Locations with id, external number, name | `GET /workspaces` | no |
| `strobbo_list_statutes` | Statutes (set per company, e.g. Student) with contract type and default hours | `GET /statutes` | no |
| `strobbo_list_employees` | Employees as compact rows; filter by text, workspace, active, changed since | `GET /employees` | no |
| `strobbo_get_employee` | One employee's full record | `GET /employees/{employeeCompanyId}` | no |
| `strobbo_list_employments` | One employee's agreements over time | `GET /employees/{employeeCompanyId}/employments` | no |
| `strobbo_list_planning` | Planned shifts with planned hours per day and per employee | `GET /planning` | no |
| `strobbo_list_open_shifts` | Shifts that still need people | `GET /planning/open-worktimes` | no |
| `strobbo_get_staffing_report` | Requested versus actual people per 15/30/60 minutes | `GET /planning/report` | no |
| `strobbo_list_time_registrations` | Clockings with worked hours, open, unvalidated and manual counts | `GET /clock/registered` | no |
| `strobbo_get_worked_hours_totals` | Clocked hours grouped by paygrade, statute, user group | `GET /timeclock-aggregation` | no |
| `strobbo_list_absences` | Leave and absences by status | `GET /absences` | no |
| `strobbo_get_payroll_data` | Payroll lines for the social secretariat, totalled per wage code | `GET /payroll` | no |
| `strobbo_list_payroll_closures` | Closed payroll periods | `GET /payroll/closures` | no |
| `strobbo_get_cost_overview` | Hours worked and labour cost per workspace | `GET /cost-overview` | no |
| `strobbo_get_report` | Reporting module: planned-vs-clocked, revenue, wages, illness, payroll, leave-balance, hourly-revenue | `GET /reporting/*` | no |
| `strobbo_create_open_shift` | Creates an open shift; returns its id | `POST /planning/open-worktimes` | **yes** |
| `strobbo_delete_open_shift` | Deletes an open shift | `DELETE /planning/open-worktimes/{openWorktimeId}` | **yes** |
| `strobbo_import_daily_revenue` | Sends one day's revenue and costs for a workspace | `POST /revenue/daily` | **yes** |

The three write tools are not registered at all unless `STROBBO_ALLOW_WRITE=1`. The client also refuses any Strobbo
operation that is not on its allowlist, so creating or changing employees, clocking in, importing absences and
webhooks cannot be reached through this server.

## Get API access

Strobbo's API uses a key in the `ApiKey` HTTP header. Integration partners can instead use a tenant pool key in
`TenantPoolApiKey` together with the company's `CompanyExternalIdentifier` (OpenAPI document, `securitySchemes`).
There is no self-service sign-up page for keys.

1. You need a Strobbo account for your company. The public price page (<https://strobbo.com/be-nl/prijzen/>) lists the
   plans Time, Flexi, Essential and Ultimate; only Ultimate lists "Rapportage" and "BI-koppeling", and no plan names
   the API. Ask your Strobbo contact whether API access is included in your plan (**unverified**: price and plan
   conditions).
2. Fill in the API request form at <https://strobbo.com/be-nl/api/> ("API-aanvraag"; French:
   <https://strobbo.com/be-fr/api/>). The page is written for products that want to integrate with Strobbo; a company
   that wants to read its own data uses the same form (**unverified**: Strobbo does not say so explicitly). The form asks
   for first name, last name, e-mail, company, phone number and the purpose of the request;
   say which data you need (for example "read planning, clockings, absences and payroll lines for our own reporting").
   You can also write to [hello@strobbo.com](mailto:hello@strobbo.com).
3. Strobbo gives you an API key (**unverified**: whether Strobbo issues it or an admin can create it in the Strobbo
   settings; a check of the public help centre found no article about API keys (<https://help.strobbo.com/nl>), only one on
   webhooks, which an admin cannot switch on without Strobbo support).
4. Put it in `STROBBO_API_KEY`. Run `strobbo_check_connection` to test it.
5. The reporting tools (`strobbo_get_report`) only work when the "new reporting" module is enabled for your company;
   Strobbo answers 403 otherwise (OpenAPI document, tag "Reporting (NEW)").

## Run it locally (stdio)

```bash
cd packages/strobbo
npm install
npm run build
```

Claude Desktop (`claude_desktop_config.json`) or Cursor:

```json
{
  "mcpServers": {
    "strobbo": {
      "command": "node",
      "args": ["/absolute/path/to/belgian-mcp/packages/strobbo/dist/stdio.js"],
      "env": { "STROBBO_API_KEY": "your-key" }
    }
  }
}
```

Claude Code:

```bash
claude mcp add strobbo --env STROBBO_API_KEY=your-key -- node /absolute/path/to/belgian-mcp/packages/strobbo/dist/stdio.js
```

## Run it remote (streamable HTTP)

`src/http.ts` serves MCP at `POST /mcp`. It refuses to start without `MCP_ACCESS_KEY` (at least 16 characters).
Clients send it as `Authorization: Bearer <key>`, or use `/mcp/<key>` when they only accept a URL.

```bash
export STROBBO_API_KEY=your-key
export MCP_ACCESS_KEY=$(openssl rand -hex 32)
npm run build && npm start   # listens on PORT, default 3000
```

On Vercel, `vercel.json` and `api/index.js` serve the same app as one function; set the same environment variables
in the project. `GET /health` shows whether Strobbo and the access key are configured, without showing either.

## Hosted on mcp.vandam.ai

The server also runs at `https://mcp.vandam.ai/strobbo/mcp` with your own Strobbo credentials, sent as headers on every request (nothing is stored): either `X-Strobbo-Api-Key`, or `X-Strobbo-Tenant-Pool-Api-Key` together with `X-Strobbo-Company-External-Identifier`. Hosted routes are read-only: the write tools are never registered there, and sensitive fields stay hidden.

## Configuration

See [.env.example](.env.example). `STROBBO_API_KEY` is required. `STROBBO_ALLOW_WRITE=1` adds the write tools.
`STROBBO_INCLUDE_SENSITIVE=1` shows hidden identifiers. `STROBBO_CACHE_SECONDS` (default 60) caches identical reads;
any write clears the cache. `STROBBO_BASE_URL` overrides the default `https://services.strobbo.com/api`.

## Unverified

- How a key is issued (by Strobbo after the form, or by an admin in the settings), and whether API access costs extra.
- Rate limits: the OpenAPI document mentions none.
- `GET /absences`: the document describes the answer as one absence object; the server accepts a list, `{items: [...]}`
  or a single absence, and reports any other shape as an error.
- `GET /employees/{employeeCompanyId}/employments`: the document points to a schema (`EmployeeAgreementOutput`) that it
  does not include, so the answer is passed through as Strobbo sends it.
- Whether `employee.id` in planning, clockings and absences equals `employeeCompanyId`, and which id the `employeeId`
  filter on `GET /clock/registered` expects.
- The reporting endpoints give their date format as `date, YYYY-MM-DDTHH:mm:ss.sssZ`; the server sends full UTC
  timestamps of Belgian midnight. If Strobbo reads only the date part, a period would start one day early.
- Whether `dateTo` on `GET /timeclock-aggregation` is inclusive.
- The body of a 409 answer: the document's only error schema is `ExtErrorDto` (`code`, `message`) but it is not linked
  to the 409 responses.
- The meaning and currency of `net`, `tax` and `gross` in `POST /revenue/daily` (likely net excluding VAT, gross
  including VAT, in euro).
- The default page size of `GET /absences` and `GET /cost-overview`.
- The unit of `amount` on payroll lines (`GET /payroll`); it looks like hours but the document does not say.
- Whether a second `POST /revenue/daily` for the same day and workspace replaces or adds to the first.

## Develop

```bash
npm run typecheck
npm test          # offline: synthetic fixtures, every request checked against the OpenAPI operation list
```

## Licence

MIT. Not affiliated with Strobbo or Protime.
