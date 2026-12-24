# Whise

Checked on 24 December 2026 against the Whise API reference (Website Designer edition) and the pages linked below.

## What it is

CRM for real estate agencies: properties (called **estates**), contacts (owners, buyers, tenants and others),
calendars, activities, offices and the publication of properties to the agency's website and portals. The company is
WHISE NV/SA with a Belgian VAT number in the site footer
([FAQ](https://www.whise.eu/en/frequently-asked-questions/)). Agencies can work with Whise for free for up to five
properties published online ([Marketplace](https://www.whise.eu/en/marketplace/)).

## Why there is no server in this library

The API is public and well documented, but access to an agency's data goes through the **Whise Marketplace** and a
manual activation by Whise, not through a key the agency can create itself:

- The API is for marketplace **service suppliers** (web agencies, product or service providers, property portals);
  "real estate agents don't have this view"
  ([API reference](https://api.whise.eu/WebsiteDesigner.html), introduction).
- To connect to an agency's data, the agency's `ClientID` and `OfficeID` must be sent to `helpdesk@whise.eu`; "only
  then you will be able to get a token and access the data". Whise says this "will be automated in the near future"
  (same source).
- A supplier account moves through statuses **Pending** (tests on dummy data), **Testing** (after the first real
  activation) and **Production**; Whise validates the tests before the commercial test phase, and the integration is
  free until 15 agencies are activated ([API reference](https://api.whise.eu/WebsiteDesigner.html),
  [Marketplace](https://www.whise.eu/en/marketplace/)).

That is an approval step by Whise, so an ordinary agency cannot get access by itself and this library does not offer
a server it cannot honestly tell users how to switch on. What would change this: the automated activation Whise
announces, or a per-agency API key. Once that exists, a read-only server over `estates/list`, `calendars/list` and
`activities/histories` is a good candidate.

## Official docs

- API reference (Redoc): [api.whise.eu/WebsiteDesigner.html](https://api.whise.eu/WebsiteDesigner.html). The
  OpenAPI 3.0 file behind it is
  [api.whise.eu/v1/swagger?consumerType=WebsiteDesigner](https://api.whise.eu/v1/swagger?consumerType=WebsiteDesigner)
  (about 400 KB JSON). It covers the Website Designer consumer type; whether other supplier types see more endpoints
  is **unverified**.
- Postman collection and lookup lists (purposes, categories, statuses, countries, languages, energy labels) are linked
  from the reference, for example [purposes](https://api.whise.eu/reference?item=purpose) and
  [estate statuses](https://api.whise.eu/docs/data/estatestatus.json).
- [Marketplace](https://www.whise.eu/en/marketplace/) (onboarding steps and pricing for suppliers).
- `docs.whise.eu` redirects to a login page (checked 24 December 2026).

## MCP server

No official Whise MCP server was found: the official MCP registry returns nothing for "whise"
([registry search](https://registry.modelcontextprotocol.io/v0/servers?search=whise), 24 December 2026) and the
Marketplace and FAQ pages do not mention MCP or AI (24 December 2026). No community MCP server was found on GitHub;
there are community PHP clients such as `fw4-bvba/whise-api` (24 December 2026). A wider web search could not be
completed on 24 December 2026: **unverified** beyond the registry, Whise's pages and GitHub.

## Auth

From the [API reference](https://api.whise.eu/WebsiteDesigner.html):

1. `POST https://api.whise.eu/token` with `{ "Username": "...", "Password": "..." }` (the marketplace account's
   credentials) returns a JWT as a plain string (401 on wrong credentials).
2. `POST /v1/admin/clients/list` with that token lists the agencies (clients) activated for your service.
3. `POST /v1/admin/clients/token` with `{ "ClientId": ..., "OfficeId": ... }` returns the JWT for one client. The
   `OfficeId` is required to select an activated office, and always required for a service activated at office level.
4. Every call sends `Authorization: Bearer <token>`.

Token lifetime and refresh are not described (**unverified**).

## Calling the API

Everything here is from the [OpenAPI file](https://api.whise.eu/v1/swagger?consumerType=WebsiteDesigner).

- Base URL `https://api.whise.eu`. Almost every call, including reads, is a `POST` with a JSON body.
- List calls take `{ "Filter": {...}, "Page": { "Offset": 0, "Limit": 10 }, "Sort": [...], "Field": {...} }`.
  `Limit` cannot exceed 300. Request fields are PascalCase; the documented sample responses are camelCase.
- Read endpoints: `estates/list`, `estates/owned/list`, `estates/details/list`, `estates/regions/list`,
  `estates/usedcities/list`, `estates/usedcountries/list`, `calendars/list`, `calendars/actions/list`,
  `activities/calendars`, `activities/histories`, `activities/audits`, `activities/historyexports`,
  `contacts/origins/list`, `contacts/titles/list`, `contacts/types/list`, `admin/offices/list`,
  `admin/representatives/list`, `admin/clients/settings` (all under `/v1/`).
- Write endpoints in the same file: `contacts/create`, `contacts/upsert`, `calendars/upsert`, `calendars/update`
  (PATCH), `calendars/delete` (DELETE) and `admin/clients/settings/update` (PATCH). The introduction still says the
  API is read-only "except for update of contact", so the calendar writes may not be open to every supplier
  (**unverified**).
- `estates/list` filters include `PurposeIds`, `CategoryIds`, `StatusIds`, `PurposeStatusIds`, `City`, `ZipCodes`,
  `PriceRange`, `EnergyLabelRange`, `UpdateDateTimeRange`, `PutOnlineDateTimeRange`, `OfficeIds`, `EstateIds`,
  `ReferenceNumber`, `ShowDetails`, `IsTopParent` (projects) and `ProjectId` (a project with its units). Only details
  that are activated, set to `public` and filled in come back.
- Responses carry `IsValidRequest` and `ValidationErrors` (each with `Message`, `Code`, `Property`).
- Throttled endpoints return `X-RateLimit-Limit`, `X-RateLimit-Window`, `X-RateLimit-Remaining` and
  `X-RateLimit-Reset`. The limits themselves are not published (**unverified**).
- Webhook: set one URL under Marketplace > Settings. The payload has `clientId`, `officeId`, `userId` and `events`,
  each with `name` (`calendar_update`, `calendar_created`, `estate_update`, `estate_created`, `user_update`,
  `office_update`, `region_update`, `group_estate_shared`, `group_estate_unshared`), `objectId` and `officeId`.
  No signature on the webhook is described (**unverified**).

## Data model in plain words

- **Client**: the agency (the commercial name); it has one or more **offices**, which are usually legally
  independent and invoiced separately; **users** are the people who use Whise
  ([API reference](https://api.whise.eu/WebsiteDesigner.html), definitions). An estate carries a list of
  **representatives** (`admin/representatives/list`); that they are the agents in charge of the property is
  **unverified**.
- **Estate**: a property, with `id`, `referenceNumber`, `name`, address fields, `zip`, `city`, `price`, `currency`,
  `purpose` (for sale, for rent, life annuity sale), `purposeStatus`, `status`, `category` and `subCategory`,
  `energyClass` and `energyValue`, rooms, areas, `pictures`, `documents`, `details` (the extra fields) and, on
  request, `contacts` and `representatives`. Projects are estates with units (`parentId`).
- **Contact**: anyone involved in a property: owners, buyers, tenants, brokers. Created with `contacts/create`
  (always a new record, duplicates are not prevented) or `contacts/upsert` (matched mainly on `PrivateEmail`).
- **Calendar** items are appointments; **activities** are the history and audit trail.
- IDs for purposes, categories, statuses, countries and languages are numbers from the lookup lists; resolve them
  before showing anything to a user.

## Belgian specifics

- Descriptions are multilingual: `shortDescription` holds entries with `languageId` such as `en-GB`, and the lookup
  lists exist in English, French (`fr-BE`), Dutch (`nl-BE`) and Spanish
  ([API reference](https://api.whise.eu/WebsiteDesigner.html)).
- Energy labels have their own lookup list ([energy labels](https://api.whise.eu/docs/data/energylabel.json)); which
  regional EPC scale (Flanders, Wallonia, Brussels) a label follows is **unverified**.
- Contact creation has consent fields: `AgreementEmail`, `AgreementSms`, `AgreementMailingCampaign`,
  `AgreementSmsCampaign` and `AgreePhoneCall`. The reference says `AgreePhoneCall` records a phone-call agreement the
  person really gave (`true` agreed, `false` refused, absent never asked), dated by Whise's clock and valid for one
  year, and ties it to a French decree of July 2026. Send these only when the person actually answered.
- Contacts hold personal data, including optional `NationalId` and `PassportId` fields; never fill or read them
  without a clear need.

## Gotchas

- Read calls are `POST`. A gateway or proxy that treats every `POST` as a write will block reads.
- One token per client: switch tokens when you switch agency, and keep `clientId` and `officeId` on every record.
- `contacts/create` creates a duplicate every time; use `contacts/upsert` when the contact may exist.
- Agencies send mails with links to a property's detail page on their website; a website supplier must store that URL
  in Whise (the reference names an `UpdateSettings` method for it).

## Good first questions

- "Which properties for sale were put online this month, per office?"
- "Which rental properties have been available for more than 60 days?"
- "Which appointments are planned tomorrow, per agent?"
- "Which properties had a price change in the last two weeks?"
