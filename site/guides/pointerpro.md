# Pointerpro

## What it is

Pointerpro builds online assessments and surveys that give each respondent automated, personalised feedback, sent by
email or as branded PDF reports. The product includes AI reports, a report builder, a dashboard builder,
benchmarking, aggregate reports and question logic ([about us](https://pointerpro.com/about-us/)). The company
started in 2012 and has people in Belgium and Los Angeles ([about us](https://pointerpro.com/about-us/)); its pricing
FAQ says its headquarters are in Belgium ([pricing](https://pointerpro.com/pricing/), checked 24 December 2026).

## Why there is no server here

The API exists and is documented in public, but an ordinary customer cannot switch it on alone:

- **Plan.** The pricing table (Free, Lite, Core, Plus) shows "Webhooks & API" as not included on Free and Lite, a
  "Paid add-on" on Core and included on Plus ([pricing](https://pointerpro.com/pricing/), checked 24 December 2026).
  The older help article names Professional, Enterprise, ReportR and DistributR as the plans with API access
  ([help: Pointerpro API](https://help.pointerpro.com/pointerpro-api)); those plan names no longer appear on the
  pricing page.
- **Credentials only through support.** The current API uses OAuth client credentials. The help article says: "To
  use APIs, it is necessary to possess the Client secret and Client ID. Please contact support@pointerpro.com and they
  will provide you with these credentials."
  ([help article](https://help.pointerpro.com/en/support/solutions/articles/35000148495-pointerpro-api)). There is no
  documented self-service screen to create them.
- **The self-service key belongs to the deprecated API.** An API key "under My Account" exists for the old v1 API
  ([deprecated reference](https://documenter.getpostman.com/view/2178574/S11KRK2H)), but that API is marked
  deprecated and only has four POST calls (create access codes, create a contact, trigger an invitation, copy a
  survey). It cannot read surveys or responses, so it cannot answer the questions an agent gets.

Building a server would mean testing against credentials only support hands out, so this library documents the API
instead. What would change this: a documented self-service way to create client credentials.

## Official docs

- Current API reference (Postman): [documenter.getpostman.com/view/184445/UV5dfFca](https://documenter.getpostman.com/view/184445/UV5dfFca)
  (read 24 December 2026 through its public collection data).
- Deprecated v1 reference: [documenter.getpostman.com/view/2178574/S11KRK2H](https://documenter.getpostman.com/view/2178574/S11KRK2H).
- Help: [Pointerpro API](https://help.pointerpro.com/pointerpro-api) and
  [the help article on credentials](https://help.pointerpro.com/en/support/solutions/articles/35000148495-pointerpro-api).

## Auth

- **Token.** `POST https://api.pointerpro.com/oauth/token`, form-encoded, with `grant_type=client_credentials`,
  `client_id`, `client_secret` and `scope` (space-separated). The sample answer is
  `{"token_type": "Bearer", "expires_in": 31536000, "access_token": "<TOKEN>"}`, so a token lives one year
  ([reference, Authentication](https://documenter.getpostman.com/view/184445/UV5dfFca)).
- **Calls** send `Authorization: Bearer <TOKEN>` and `Accept: application/json`
  ([reference](https://documenter.getpostman.com/view/184445/UV5dfFca)).
- **Scopes** listed in the reference: `can_create_user`, `can_delete_user`, `can_get_surveys`,
  `can_update_survey_authorizations`, `can_get_dashboards`, `can_update_dashboard_authorizations`,
  `can_email_reports`, `can_manage_respondents`, `can_manage_respondent_groups`, `can_manage_responses`. Individual
  endpoints also name `can_upload_responses` and `can_manage_webhooks`, which the scope list does not include. For a
  read-only agent, ask only for `can_get_surveys` and `can_manage_responses` (the response endpoints need both).
- **Hosts.** `https://api.pointerpro.com` for the EU; the reference names `https://api.au.pointerpro.com` for
  Australia ([reference](https://documenter.getpostman.com/view/184445/UV5dfFca)).

## MCP servers

No official Pointerpro MCP server was found: nothing on pointerpro.com or its help centre, and none in the official MCP
registry (`registry.modelcontextprotocol.io`, search "pointerpro", 24 December 2026). Zapier lists Pointerpro actions
for its own MCP product ([zapier.com/mcp/pointerpro](https://zapier.com/mcp/pointerpro)); that is Zapier's service,
not Pointerpro's, and which actions it offers was not checked.

## Data model in plain words

From the current reference ([Postman](https://documenter.getpostman.com/view/184445/UV5dfFca)); all paths start with
`https://api.pointerpro.com/v3/oauth`.

- **Survey** (an assessment or questionnaire). `GET /surveys/{surveyUUID}` returns title, status, response counts
  (`response_count`, `incomplete_response_count`) and the question blocks with their questions. The list of surveys is
  per user: `GET /{userId}/surveys` returns the surveys that user is authorised for (`id`, `unique_identifier`,
  `title`, `url`).
- **Session** (one response). `GET /surveys/{unique_identifier}/sessions` lists a survey's responses, with optional
  `from` and `until` (format `2021-03-20 10:38:03`), paged with `links` and `meta`. `GET
  /surveys/{unique_identifier}/sessions/{session_unique_identifier}` returns one response in full: timestamps
  (local and UTC), duration, `partial`, `score` and `max_score`, custom score and percentages, respondent, campaign,
  language, `outcomes`, `custom_fields`, each question with its answer and score, question block scores and
  formula results. `GET /sessions/{unique_identifier}` lists the responses of one contact.
- **Contact** (respondent). `POST /respondents` creates or updates contacts by email in bulk; `GET`, `PUT` and
  `DELETE /respondents/{unique_identifier}` read, change and remove one. Fields include `email`, `name`,
  `last_name`, `external_id`, `custom_data`, `do_not_mail` and `language_code`.
- **Contact list** (respondent group). `/respondent-groups` with endpoints to create, read, change, delete and add
  or remove contacts.
- **Users, dashboards and authorisations.** Endpoints to create users and set which surveys, dashboards, report
  templates and preconfigured campaigns a user may use.
- **Reports.** `POST /report-templates/{template}/sessions/{session}/email` mails a report PDF of one response.
- **Invites.** `POST /respondent-emails/{respondentEmail}/trigger` sends an email invitation.
- **Webhooks.** `POST /surveys/{surveyUniqueIdentifier}/webhooks` with a `target_url`, plus update and delete. The
  payload format is not described on the reference page (**unverified**).
- **Upload response.** `POST /surveys/{surveyUniqueIdentifier}/upload-response` imports a response from outside.

## Belgian specifics

- **Languages.** Responses carry a `language` (`name`, `code`) and contacts a `language_code`
  ([reference](https://documenter.getpostman.com/view/184445/UV5dfFca)). A Belgian assessment often runs in Dutch
  and French side by side; split results by language before comparing groups. See [belgium.md](belgium.md).
- **Personal data.** A response holds the respondent's email, name, IP address, device and, in the sample, latitude
  and longitude ([reference, Get survey response](https://documenter.getpostman.com/view/184445/UV5dfFca)). Under the
  GDPR an agent should report scores and outcomes, not these fields, unless the user needs them.
- **Data location.** EU and Australian hosts are separate ([reference](https://documenter.getpostman.com/view/184445/UV5dfFca));
  a Belgian account normally sits on `api.pointerpro.com`. Whether that host stores data inside the EU is
  **unverified**.

## Rate limits

60 requests per minute per API key ([help](https://help.pointerpro.com/pointerpro-api)). The page says this for the
API key; whether the same limit applies per OAuth token is **unverified**. The error shape on the limit is not
documented.

## Gotchas

- The survey list needs a user id (`/{userId}/surveys`); there is no documented "all surveys of the organisation"
  call. Where the user id comes from (for example the create-user answer) is **unverified** for existing users.
- Response timestamps come twice: `timestamp` (account time) and `timestamp_utc`. Use the UTC one for periods.
- `partial: true` marks an unfinished response. Leave those out of averages unless the user asks.
- `POST /respondents` updates an existing contact when the email already exists, so it is not a pure create
  ([reference, Create contact](https://documenter.getpostman.com/view/184445/UV5dfFca)).
- Several endpoints send mail to real people (report email, invitation trigger). Never call them without the user's
  yes.
- The help pages and the pricing page use different plan names; check the customer's plan with Pointerpro, not from
  this guide.

## Good first questions

Once a customer has client credentials from support:

- "How many complete responses did the maturity scan get this month, and what is the average score?"
- "Which outcomes do respondents get most often, split by language?"
- "Show the five lowest-scoring question blocks across all responses this quarter."
- "Which contacts in this list have not answered yet?" (contact list plus sessions per contact).
