# @belgian-mcp/flexmail

MCP server for [Flexmail](https://flexmail.be), the Belgian email marketing platform. It lets an AI agent answer
questions like "is this person on our mailing list and for which topics", "how many contacts does each segment have"
or "which fields does our sign-up form ask for", straight from the Flexmail account.

* **Read-only by default.** The write tools exist only when `FLEXMAIL_ALLOW_WRITE=1` is set, and their description
  starts with "Writes:". On top of that, `src/client.ts` refuses every request that is not a GET while writing is off.
* **Contact management only.** Flexmail's REST API covers contacts, interests, segments, sources, custom fields,
  opt-in forms and webhooks. It has no endpoints for campaigns, email content or statistics; Flexmail's documentation
  refers to its older [SOAP services](https://soap.flexmail.eu/documentation) for those, and this server does not use them.
* Two transports: stdio (Claude Desktop, Claude Code, Cursor) and streamable HTTP at `/mcp` (remote connectors).

Every endpoint, parameter and field in this package was taken from Flexmail's own API documentation
([api.flexmail.eu/documentation](https://api.flexmail.eu/documentation/), OpenAPI version 1.6.0, checked against the published document on 24 December 2026).
See [AGENTS.md](AGENTS.md) for what an agent should know about Flexmail's data before using these tools.

## Tools

### Read tools (always available)

| Tool | What comes back | Flexmail call(s) |
| --- | --- | --- |
| `flexmail_get_account` | The user behind the token and the account's contact languages. Use first to test the connection. | `GET /`, `GET /account-contact-languages` |
| `flexmail_list_contacts` | A page of contacts with the total count, optionally only those subscribed to one interest. | `GET /contacts` |
| `flexmail_get_contact` | One contact by id or email, with interests and sources. | `GET /contacts/{id}` or `GET /contacts?email=`, `GET /contacts/{id}/interest-subscriptions`, `GET /contacts/{id}/sources`, `GET /contacts/{id}/preferences` |
| `flexmail_list_interests` | The account's interests, searchable by name and visibility. | `GET /interests` |
| `flexmail_get_interest` | One interest: name, visibility, label, description. | `GET /interests/{id}` |
| `flexmail_get_interest_translations` | Label and description of one interest per contact language. | `GET /interests/{id}/translations` |
| `flexmail_list_segments` | Active segments with number of contacts and last campaign date. | `GET /segments` |
| `flexmail_list_sources` | Sources: where contacts came from. | `GET /sources` |
| `flexmail_list_custom_fields` | Custom contact fields with type, placeholder and options. | `GET /custom-fields` |
| `flexmail_list_opt_in_forms` | Active opt-in forms. | `GET /opt-in-forms` |
| `flexmail_get_opt_in_form` | One opt-in form with fields, confirmation email settings and interests. | `GET /opt-in-forms/{id}` |
| `flexmail_list_preferences` | Preferences, the deprecated model that came before interests. | `GET /preferences` |
| `flexmail_list_webhooks` | Configured webhooks: event, target URL, enabled. The verification token is left out. | `GET /webhooks` |
| `flexmail_list_webhook_events` | Event names a webhook can subscribe to on this account. | `GET /webhook-events` |
| `flexmail_get_contact_import` | Status and report of one bulk contact import. | `GET /contacts/imports/{id}` |

### Write tools (only with `FLEXMAIL_ALLOW_WRITE=1`)

| Tool | What it does | Flexmail call(s) |
| --- | --- | --- |
| `flexmail_create_contact` | Creates one contact without a confirmation email. | `POST /contacts` |
| `flexmail_update_contact` | Changes names, language or custom fields of one contact. | `PATCH /contacts/{id}` |
| `flexmail_unsubscribe_contact` | Unsubscribes one contact from all communication. The contact can only come back through a new opt-in. | `POST /contacts/{id}/unsubscribe` |
| `flexmail_add_contact_interest` | Subscribes one contact to one interest. | `POST /contacts/{id}/interest-subscriptions` |
| `flexmail_remove_contact_interest` | Removes one contact from one interest. | `DELETE /contacts/{id}/interest-subscriptions/{interest_id}` |
| `flexmail_submit_opt_in` | Starts a double opt-in. **Flexmail sends a confirmation email to the address.** | `POST /opt-ins` |
| `flexmail_import_contacts` | Creates or updates up to 1000 contacts in one bulk import. | `POST /contacts/imports`, `POST /contacts/imports/{id}/records`, `POST /contacts/imports/{id}/start` |
| `flexmail_create_interest` | Creates an interest. | `POST /interests` |
| `flexmail_update_interest` | Changes name, visibility, label or description of an interest. | `PATCH /interests/{id}` |
| `flexmail_create_webhook` | Creates a webhook. **Flexmail then sends contact events to the target URL.** | `POST /webhooks` |
| `flexmail_delete_webhook` | Deletes a webhook. | `DELETE /webhooks/{id}` |

Not wrapped on purpose: deleting an interest, replacing a contact with `PUT`, replacing interest translations, changing
a webhook's target URL, reading or setting a contact's open tracking consent history
(`/contacts/{id}/open-tracking-consent`), and the deprecated interest-label and preference-subscription endpoints.
Flexmail's separate transactional email API (described in its
[support article](https://en.support.flexmail.eu/article/1242-getting-started-with-the-transactional-api)) is not
covered either.

## Get API access (account ID and personal access token)

Flexmail authenticates API requests with HTTP Basic: the **account ID** is the username and a
**personal access token** is the password
([Flexmail API documentation, section Authentication](https://api.flexmail.eu/documentation/)).

1. Log in to Flexmail with a user that may manage API settings.
2. Go to **Settings > API > Personal access tokens**. Flexmail names this path in its
   [API documentation](https://api.flexmail.eu/documentation/) and in the manual article
   [Integrate via Zapier or build your own integration](https://en.support.flexmail.eu/article/1193-integrate-via-zapier-or-build-your-own-integration).
3. Create a new token and give it a name that says what it is for. Copy it immediately: according to Flexmail's
   [transactional API guide](https://en.support.flexmail.eu/article/1242-getting-started-with-the-transactional-api),
   which uses the same screen, a token is shown only once.
4. Note your account ID. It is a number, not your email address
   ([troubleshooting article](https://en.support.flexmail.eu/article/1373-transactional-email-troubleshooting)).
   **Unverified:** Flexmail's documentation does not say on which screen the account ID is shown; ask Flexmail
   support if you cannot find it.
5. Put the two values in `FLEXMAIL_ACCOUNT_ID` and `FLEXMAIL_PERSONAL_ACCESS_TOKEN`. Treat the token like a password.
6. Test it: `curl -u <account_id>:<personal_access_token> -i https://api.flexmail.eu` should answer `200` (this is
   the example from Flexmail's documentation).

The number of API requests per month depends on the plan. Flexmail's [pricing page](https://flexmail.be/en/pricing)
lists an "API calls" amount per plan. Some resources answer `403` when they are not part of the account's plan.

## Environment

All variables are listed in [.env.example](.env.example).

| Variable | Needed | Meaning |
| --- | --- | --- |
| `FLEXMAIL_ACCOUNT_ID` | yes | Numeric account ID (Basic auth username) |
| `FLEXMAIL_PERSONAL_ACCESS_TOKEN` | yes | Personal access token (Basic auth password) |
| `FLEXMAIL_BASE_URL` | no | Override of `https://api.flexmail.eu`; must be https |
| `FLEXMAIL_ALLOW_WRITE` | no | `1` adds the write tools. Anything else keeps the server read-only |
| `MCP_ACCESS_KEY` | HTTP only | Shared secret, min 16 characters (`openssl rand -hex 32`) |
| `PORT` | HTTP only | Default 3000 |

## Run it locally

```bash
cd packages/flexmail
npm install
npm run build
npm test          # offline, documented sample responses, no network
```

### Claude Desktop

In `claude_desktop_config.json` (Settings > Developer > Edit Config):

```json
{
  "mcpServers": {
    "flexmail": {
      "command": "node",
      "args": ["/ABSOLUTE/PATH/belgian-mcp/packages/flexmail/dist/stdio.js"],
      "env": {
        "FLEXMAIL_ACCOUNT_ID": "your-account-id",
        "FLEXMAIL_PERSONAL_ACCESS_TOKEN": "your-token"
      }
    }
  }
}
```

Once the package is published to npm you can use `"command": "npx", "args": ["-y", "@belgian-mcp/flexmail"]` instead.

### Claude Code

```bash
claude mcp add flexmail \
  -e FLEXMAIL_ACCOUNT_ID=your-account-id \
  -e FLEXMAIL_PERSONAL_ACCESS_TOKEN=your-token \
  -- node /ABSOLUTE/PATH/belgian-mcp/packages/flexmail/dist/stdio.js
```

Add `-e FLEXMAIL_ALLOW_WRITE=1` only when the agent should be able to change contacts.

## Run it remote

HTTP mode serves streamable HTTP (stateless, JSON responses) at:

* `POST /mcp` with `Authorization: Bearer <MCP_ACCESS_KEY>`, or
* `POST /mcp/<MCP_ACCESS_KEY>` for clients that only accept a URL (for example a claude.ai custom connector).

It refuses to start without `MCP_ACCESS_KEY`. `GET /health` reports whether Flexmail and the key are configured and
whether writing is on, without revealing any secret.

### Any Node host (Railway, Fly.io, Render, a VM, Docker)

```bash
npm install && npm run build
FLEXMAIL_ACCOUNT_ID=... FLEXMAIL_PERSONAL_ACCESS_TOKEN=... MCP_ACCESS_KEY=$(openssl rand -hex 32) PORT=3000 npm start
```

Put it behind HTTPS. Then add `https://your-host/mcp/<MCP_ACCESS_KEY>` as a custom connector in Claude.

### Vercel

`vercel.json` and `api/index.js` are included: Vercel runs `npm run build` and serves the Express app from
`dist/http.js` as one function (region `fra1`, close to Belgium).

1. Import the repository in Vercel and set **Root Directory** to `packages/flexmail`.
2. Add the environment variables `FLEXMAIL_ACCOUNT_ID`, `FLEXMAIL_PERSONAL_ACCESS_TOKEN` and `MCP_ACCESS_KEY`.
3. Deploy, then open `https://<project>.vercel.app/health`: `flexmail_configured` and `mcp_access_key_configured`
   should both be `true`.
4. Connector URL: `https://<project>.vercel.app/mcp/<MCP_ACCESS_KEY>`.

On Vercel the server cannot refuse to boot, so without `MCP_ACCESS_KEY` every `/mcp` request answers 401.

Flexmail rate-limits per account, client IP address and endpoint. A hosted server shares its IP address and account
with every user of the connector, so they share one budget.

## Hosted on mcp.vandam.ai

Use it without running anything yourself: `https://mcp.vandam.ai/flexmail/mcp`. Send your own Flexmail credentials as headers on every request: `X-Flexmail-Account-Id` and `X-Flexmail-Personal-Access-Token`. Nothing is stored. Hosted routes are read-only: write tools are never registered there, and requests always go to `https://api.flexmail.eu`.

## Errors

When Flexmail refuses a request, the tool returns an error with the HTTP status and Flexmail's own message, for
example `Flexmail returned HTTP 409: Conflict. A contact with this email address already exists.` Validation errors
include the field and the rule that failed. There is no retry and no cached or partial answer: a failed call is a failed call.

## Security notes

* The token never appears in tool output or in `/health`; tests check this. Webhook verification tokens are removed
  from `flexmail_list_webhooks`.
* Contacts are personal data under the GDPR. Anyone with the MCP URL (or bearer token) can read the whole contact
  list. Keep `MCP_ACCESS_KEY` secret and rotate it if it leaks; you can also delete the personal access token in
  Flexmail at any time.
* Leave `FLEXMAIL_ALLOW_WRITE` off unless you need it. With it on, an agent can unsubscribe contacts, start
  confirmation emails and register webhooks that send contact data to an outside URL.

## Unverified

* On which screen Flexmail shows the account ID.
* Which Flexmail plans include which API resources, and the exact monthly request limit per plan. The pricing page
  lists them, but they were not checked against a live account.
* No request was made against a live Flexmail account while building this package. Response shapes come from the
  OpenAPI document and its examples.
