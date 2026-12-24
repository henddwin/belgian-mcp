# SweepBright

Checked on 24 December 2026 against the Website API documentation and the help articles linked below.

## What it is

Real estate CRM for estate agencies and agent networks in France and Belgium
([sweepbright.com](https://www.sweepbright.com/)): properties (called **estates**), projects with units, contacts and
leads, matching of properties to buyers, and publication to portals and the agency's own website. The homepage quotes
a press headline that calls it a Belgian company (same source).

## Why there is no server in this library

The only public API is the **Website API**, and it is built to feed an agency's own website, not to be queried:

- It is push-driven. When an agent publishes a property to the Website API channel, SweepBright calls your webhook;
  only then may you fetch that one property with `GET /estates/{estate}`. There is no endpoint that lists properties,
  contacts or anything else ([Website API docs](https://docs.website.sweepbright.com/)).
- The docs say the API is "not build nor intended to be actively used in your application": you must download and
  store the data on your own infrastructure, and the API is rate limited and "should only be accessed after receiving a
  webhook" (same source).
- The request body of `POST /oauth/token` is not documented; only the response is (same source). A token call would be
  guesswork.
- Getting production credentials involves SweepBright: the docs say you first get a testing account, build to the
  basic requirements, and receive production credentials after SweepBright has checked the website, with about a week
  for verification (same source). A help article describes a Company Admin creating a Website API channel and copying
  a Client ID and Client Secret, for a developer "working with a paying SweepBright customer"
  ([Client ID article](https://get.sweepbright.help/en/articles/2529969-get-a-client-id-and-client-secret-to-build-an-integration-with-the-website-api)).
  The two pages do not agree on whether this is self-service; treat it as **unverified** until SweepBright confirms.

An agent cannot answer "which properties are for sale" or "which leads came in this week" through this API, so a
server would be a thin wrapper around lead creation. What would change this: a documented read API for the CRM itself.

## Official docs

- Website API reference: [docs.website.sweepbright.com](https://docs.website.sweepbright.com/) (Redoc page with a
  downloadable OpenAPI file).
- [Get a Client ID and Client Secret](https://get.sweepbright.help/en/articles/2529969-get-a-client-id-and-client-secret-to-build-an-integration-with-the-website-api)
- [Website API FAQ for developers](https://get.sweepbright.help/en/articles/9075945-website-api-faq-for-developers)
- A GraphQL schema for a "Contacts service" is published at
  [docs.contacts.sweepbright.com](https://docs.contacts.sweepbright.com/) (queries, mutations, `Contact`,
  `Preference`, `LocationPreference`), with no page on who may use it, its endpoint or its auth. This guide does not
  rely on it (**unverified**).

## MCP server

No official SweepBright MCP server was found: the official MCP registry returns nothing for "sweepbright"
([registry search](https://registry.modelcontextprotocol.io/v0/servers?search=sweepbright), 24 December 2026), and
the SweepBright homepage does not mention MCP, although its menu has an "Agents IA" item without details
([sweepbright.com](https://www.sweepbright.com/), 24 December 2026). No community MCP server was found on GitHub
(24 December 2026). A wider web search could not be completed on 24 December 2026: **unverified** beyond the
registry, the homepage and GitHub. Zapier lists a SweepBright app
([zapier.com/apps/sweepbright](https://zapier.com/apps/sweepbright/integrations)); whether its triggers and actions reach more than
the Website API is **unverified**.

## The Website API in short

All from the [Website API docs](https://docs.website.sweepbright.com/).

- Base URL `https://website.sweepbright.com/api`; HTTPS only; OAuth 2.0 bearer token from `POST /oauth/token`. The
  sample token response has `token_type: "Bearer"` and `expires_in: 604800` (seven days).
- Versioned media type in the `Accept` header: `application/vnd.sweepbright.v{version}+json`. Version 1 is the
  default; later versions are `20190920`, `20191121`, `20191206`, `20210723`, `20221213` and `20241030`. Request
  examples in the docs are for the latest version only.
- Endpoints:
  - `GET /estates/{estate}`: one property, only after its webhook.
  - `PUT /estates/{estate}/url`: tell SweepBright the property's URL on the website (204, or 422 when `url` is missing).
  - `POST /contacts`: a lead. Required `first_name`, `last_name`, `email`, `phone`, `message`; optional `locale`
    (`nl`, `fr`, `en`), `property_id` (without it the lead is general), `preferences`, `location_preference`,
    `pronouns`, `office_id`. Answers 201, 202 or 422.
  - `POST /contacts/owners`: an owner lead (someone who wants to sell); creates or updates, matched on `id` or `email`.
  - `POST /estates/{estate}/contacts`: deprecated; use `/contacts`.
- Errors: 422 with `{ "code": 422, "message": "The given data failed to pass validation.", "errors": { "<field>": [...] } }`.
- Webhook: one URL per company; `POST` with `event` (`estate-added`, `estate-updated`, `estate-deleted`),
  `estate_id`, `happened_at`, `company_id`. Answer 200 at once, then fetch. Verify `X-Hook-Signature`, an HMAC-SHA1 of
  the JSON payload keyed with your OAuth secret.
- Files: images, plans and documents come as temporary URLs with an expiry time in the response; the Website API
  exposes only public files ([FAQ](https://get.sweepbright.help/en/articles/9075945-website-api-faq-for-developers)).
- Projects: a project is a collection of units; users publish the project, not the units one by one.
- Listing URLs you send back are used in SweepBright's match mails, with `utm_source=sweepbright`,
  `utm_medium=email`, `utm_campaign=match-mail`, `utm_content` and `sender_email` appended.

## Data model in plain words

From the sample `GET /estates/{estate}` response in the [docs](https://docs.website.sweepbright.com/):

- **Estate**: `id` (UUID), `is_project`, `project_id`, `type` and `sub_type`, `negotiation` (`sale` or `let`),
  `status`, multilingual `description` and `description_title` (`en`, `fr`, `nl`), rooms, `price` (`amount`,
  `currency`, `hidden`), `location` (with `postal_code`, `country`, `hidden`), `sizes`, `features`, `images`,
  `negotiator`, `mandate`, `office`, `legal_entity`, `buyers` and `vendors`.
- **Legal block** (`legal`): `energy` (`epc_value`, `epc_category`, `epc_reference`, `e_level`, `co2_emissions`, French
  `dpe` and `greenhouse_emissions`), `regulations` (`building_permit`, `priority_purchase_right`,
  `subdivision_authorisation`, `urban_planning_breach`, `asbestos_certificate`, `asbestos_certificate_reference` and
  more), `property_and_land` (`cadastral_income`, `land_use_designation`, `flood_risk`, `flood_risk_plot_score`,
  `flood_risk_building_score`).

## Belgian specifics

- The legal fields map to Belgian sales obligations: EPC (energy performance certificate), asbestos certificate,
  cadastral income (kadastraal inkomen), flood risk scores and pre-emption right are all fields of the estate (same
  source). Version `20221213` changed `e_level` from a string such as `E80` to a number and added the asbestos fields.
- Descriptions are multilingual (`nl`, `fr`, `en`); show the user's language and do not translate legal mentions
  yourself.
- `buyers`, `vendors` and `negotiator` hold personal data. Fetch and show them only when the question needs them.

## Rate limits

The API is rate limited (same source); the numbers are not published (**unverified**).

## Gotchas

- No list endpoint: a property you never received a webhook for cannot be fetched.
- File URLs expire; download files when you fetch the property, not later.
- SweepBright gives documentation and access only, no training or technical support to developers who are not
  certified partners ([Client ID article](https://get.sweepbright.help/en/articles/2529969-get-a-client-id-and-client-secret-to-build-an-integration-with-the-website-api)).
- A lead sent with `POST /contacts` lands in the agency's CRM and may start their follow-up; confirm with the user
  before sending one.

## Good first questions

These need data the agency stored from the webhooks, not live calls:

- "Which published properties have an EPC label of E or worse?"
- "Which properties for rent were updated this week?"
- "Which projects still have units available?"
