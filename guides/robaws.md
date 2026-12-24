# Robaws

Checked on 24 December 2026 against the OpenAPI file and the support articles linked below.

## What it is

Belgian business software for contractors and installers: clients, quotes (offers), projects, work orders, planning,
stock and invoicing ([Robaws API article](https://support.robaws.com/nl/article/robaws-api-kue9an/)).

## Why there is no server in this library

Robaws runs its own MCP server (see "MCP server" below), so this library does not wrap the API a second time. The REST
API itself is public and self-service; the section "Calling the API directly" is for cases the official server does
not cover, such as a headless agent that must be read-only.

## Official docs

- API reference (Stoplight page): [app.robaws.com/public/api-docs/robaws](https://app.robaws.com/public/api-docs/robaws).
  The OpenAPI 3.1 file behind it is [app.robaws.com/api-docs/robaws](https://app.robaws.com/api-docs/robaws) (about 1.7 MB JSON).
- Integration guide: [Robaws API](https://support.robaws.com/nl/article/robaws-api-kue9an/)
- [API filtering, paging & sorting](https://support.robaws.com/nl/article/api-filtering-paging-sorting-10u87mi/)
- [API rate limiting](https://support.robaws.com/nl/article/api-rate-limiting-1c0ti0o/)
- [Request idempotency](https://support.robaws.com/nl/article/request-idempotency-6gesln/)
- [Webhooks](https://support.robaws.com/nl/article/webhooks-1kqzzp7/)
- [How to give a user API access](https://support.robaws.com/nl/article/hoe-geef-ik-een-gebruiker-toegang-tot-api-17fv94p/)
- [API changelog](https://support.robaws.com/nl/article/api-changelog-1894zg9/)
- All API articles: [Data, import & API](https://support.robaws.com/nl/category/data-import-api-1yh32nu/)

## MCP server

**Official**: `https://mcp.robaws.com/mcp`
([MCP article](https://support.robaws.com/nl/article/mcp-robaws-koppelen-aan-je-eigen-ai-assistent-125empw/)). Robaws
says a technical list of the actions it supports is on `mcp.robaws.com` (same source); this guide did not check that list.

- Claude and ChatGPT: add the URL as a custom connector, leave the advanced OAuth fields empty, and sign in with your
  Robaws account. It also works with a free Claude account. In Claude you pick one Robaws environment per connection; on
  Claude Team or Enterprise an admin of the Claude account adds the connector first
  ([Claude setup](https://support.robaws.com/nl/article/robaws-koppelen-aan-claude-via-mcp-68kdx7/)). In ChatGPT one
  connection can work across several environments
  ([MCP article](https://support.robaws.com/nl/article/mcp-robaws-koppelen-aan-je-eigen-ai-assistent-125empw/)).
- Microsoft Copilot Studio: no account sign-in; it connects with the access key of a Robaws user, sent as the header
  name and value shown under "Optie 2: Authorization header" when the key is created
  ([Copilot Studio setup](https://support.robaws.com/nl/article/robaws-koppelen-aan-microsoft-copilot-studio-via-mcp-dwurxa/)).
- It works with the rights of the connected user. It can read and manage clients, quotes, projects, work orders and
  invoices, and before it creates, changes or archives anything it shows what it will do and asks for confirmation.
  Robaws says some data is not available through MCP yet. Use through MCP costs no Robaws credits
  ([MCP article](https://support.robaws.com/nl/article/mcp-robaws-koppelen-aan-je-eigen-ai-assistent-125empw/)).
- Two rights in the user role control it: **AI-assistent en MCP gebruiken** (without it the MCP refuses the
  connection) and **AI-assistent en MCP mogen wijzigen** (without it the assistant only looks things up). Both are on
  by default in every role. For read-only use, untick the second right in the role of the connecting user; to block MCP
  for the whole organisation, untick the first right in every role. Administrators see changes made through MCP in the
  audit log ([Robaws AI article](https://support.robaws.com/nl/article/robaws-ai-tozkma/)).

No community servers found.

## Auth (direct API)

- **Custom integration** (one customer): HTTP Basic auth, `Authorization: Basic base64(accessKey:secret)`. Every
  `/api/v2` call must be authenticated ([Robaws API article](https://support.robaws.com/nl/article/robaws-api-kue9an/)).
- Steps: create a user, give it a role limited to the modules you need, tick **Alleen API** (the user is then free of
  charge), switch on **API-toegang**, click **Nieuwe toegangssleutel**. The secret is shown once
  ([API access article](https://support.robaws.com/nl/article/hoe-geef-ik-een-gebruiker-toegang-tot-api-17fv94p/)).
- **Marketplace integration** (all customers): OAuth 2.0 authorization code with a bearer token; client ID and secret
  are requested through Robaws' form. Robaws requires that you do not refresh access tokens until they are (almost)
  expired, that you build against a test tenant first, and that you supply a demo video before going live. Free test
  tenants for 14 days, extendable ([Robaws API article](https://support.robaws.com/nl/article/robaws-api-kue9an/)).
  The OAuth authorize and token URLs, scopes and whether refresh tokens rotate were not checked here (**unverified**).
- Host `https://app.robaws.com`, paths under `/api/v2` (same source). A staging copy runs on `staging.robaws.com` with
  data of roughly the day before, no SLA, and login must be allowed first under Instellingen > Beveiliging
  ([staging article](https://support.robaws.com/nl/article/staging-omgeving-3qiluk/)); that the API answers on the
  staging host with the same keys is **unverified**.

## Calling the API directly

Everything in this section comes from the [OpenAPI file](https://app.robaws.com/api-docs/robaws) unless another
source is linked.

- `GET /api/v2/whoami` returns the user behind the key (`email`, `name`, `userId`, `tenantId`, `admin`,
  `permissions`, `companies`). Use it to test a key.
- Collections answer `GET /api/v2/<resource>` and `GET /api/v2/<resource>/{id}`. Main resources: `clients`,
  `contacts`, `suppliers`, `offers`, `projects`, `sales-orders`, `work-orders`, `planning-items`, `sales-invoices`,
  `purchase-invoices`, `articles`, `employees`, `materials`, `installations`, `tasks`, `vat-tariffs`. Lines are
  separate collections, for example `offer-line-items?offerId=`, `sales-invoice-line-items?salesInvoiceId=`,
  `work-order-time-entries?workOrderId=`.
- A page looks like `{ items, size, totalPages, totalItems, currentPage, refineSearch }`.
- Shared query parameters: `searchText`, `page`, `size`, `sort`, `withArchived`, `updatedFrom` (date-time), `include`.
- Useful filters per resource:
  - `clients`: `vatIdNumber`, `status`, `email`, `logicId`.
  - `offers`: `clientId`, `projectId`. There is no status or date filter on offers; filter on `status` and `date` after fetching.
  - `projects`: `clientId`, `status`, `logicId`.
  - `work-orders`: `date`, `fromDate`, `toDate`, `clientId`, `projectId`, `employeeId`, `assignedUserId`.
  - `planning-items`: `fromDate`, `toDate`, `projectId`, `employeeId`, `inWaitingRoom`.
  - `sales-invoices`: `fromDate`, `toDate`, `clientId`, `projectId`, `type` (`INVOICE` or `CREDIT_NOTE`), `status`.
  - `purchase-invoices`: `fromDate`, `toDate`, `supplierId`, `projectId`, `type`, `status`.
  - `articles`: `articleNumber`, `name`, `barcode`, `calculationType`.
- Page size is 10 by default and 100 at most; `offset`/`limit` also work and win over `page`/`size`; pages start at 0;
  default order is `id:asc`; sort syntax is `sort=surname:asc,name:desc`
  ([paging article](https://support.robaws.com/nl/article/api-filtering-paging-sorting-10u87mi/)).
- Related records come back as IDs only. Ask for them with `include`, for example
  `GET /api/v2/employees?include=employer,employer.contacts,certificates` (same article).
- Filter on a custom field with `extraFields[FieldName]=value`; the brackets must be URL-encoded (same article).
- Writes (`POST`, `PUT`, `PATCH`) accept an `Idempotency-Key` header of at most 128 characters, scoped per tenant and
  user; a repeated key returns the first successful response with `x-robaws-idempotency-cached-response: true`.
  Failed calls (400 or 500) are not cached, so a retry runs again; concurrent calls with the same key may get 409
  ([idempotency article](https://support.robaws.com/nl/article/request-idempotency-6gesln/)).
- Webhooks: `POST /api/v2/webhook-endpoints` (admin users only, no UI). Events are named `type.action`, for example
  `client.updated`. Deliveries carry a `Robaws-Signature` header with `t` and `v1`; `v1` is the hex HMAC-SHA256 of
  timestamp, a period and the raw body, keyed with the endpoint secret, which is returned only when the endpoint is
  created. Connection and read timeouts are 2 seconds each; Robaws retries until it gets a 2xx and may suspend an
  endpoint that never succeeds ([webhooks article](https://support.robaws.com/nl/article/webhooks-1kqzzp7/)).
- The error body format is not described: the OpenAPI file only lists 400 and 403 with a generic schema, so the shape
  of error messages is **unverified**.

## Data model in plain words

Field names from the [OpenAPI file](https://app.robaws.com/api-docs/robaws).

- **Client**: customer, with `vatIdNumber`, `belgianCompanyNumber`, addresses, `contactIds`, `status`. A lead is not a
  separate object; it is a client with a lead status such as `"status": "Lead"`, which must match a status configured
  in the client settings ([Robaws API article](https://support.robaws.com/nl/article/robaws-api-kue9an/)).
- **Contact**: a person (`name`, `surname`, `email`, `gsm`) attached to a client or supplier.
- **Offer**: quote with `logicId` (the visible number), `date`, `status`, `totalExclVat`, `totalInclVat`,
  `expireDate`, `followUpDate`, margins, and lines in `offer-line-items`.
- **Project**: the site or job, with `logicId`, `clientId`, `siteAddress`, `status`, `siteManagerId`.
- **Sales order**: the confirmed order (`type` is `ORDER`, `SERVICE` or `MAINTENANCE`), with `totalToInvoice` and
  `executionPercentage`.
- **Planning item**: a slot in the day planning with `startDate`, `endDate`, `employeeIds`, `projectId`.
- **Work order**: the job sheet for one day (`date`, `status`, `hasSignature`, `totalExclVat`), with time, material
  and commute entries as separate collections.
- **Sales invoice / purchase invoice**: `logicId`, `date`, `expireDate` (due date), `totalExclVat`, `totalInclVat`,
  `openTotal`, `paidTotal`, `type`, `status`. Purchase invoices add `supplierId`, `invoiceNumber`, `acceptanceStatus`
  and `paidOn`.
- **Article**: catalogue item with `articleNumber`, `salePrice`, `costPrice`, `calculationType` and stock figures
  (`availableStock`, `reservedStock`, `totalStock`).
- **Status** values on most objects are free text configured per tenant, not a fixed list; `statusDetails` gives the
  name and colour.
- **Extra fields**: customer-defined fields on most objects (`extraFields`).

## Belgian specifics

- A VAT tariff has a `percentage` and a `category`; reverse charge (medecontractant) is the category
  `REVERSE_CHARGE`, intra-community supply is `INTRA_COMMUNITY_SUPPLY`
  ([OpenAPI file](https://app.robaws.com/api-docs/robaws)). The 6 % renovation rate is then a tariff with
  `percentage` 6; how a given tenant named it is tenant configuration (see VAT in [belgium.md](belgium.md)).
- Sales invoices carry Peppol state: `peppolStatus` (`NOT_SENT`, `PENDING`, `SENT`, `FAILED`, `ACCEPTED`, `REJECTED`,
  `ATTENTION_REQUIRED`) and `peppolSentDate`; clients have `onPeppolNetwork` and `preferredPeppolParticipantId`
  (same source). See [peppol.md](peppol.md).
- Projects carry the construction-site obligations `checkInAtWork` and `nssoDeclarationOfWorks` (each `YES`, `NO` or
  `PENDING`) and `siteNssoIdNumber`; employees carry `dimonaNumber`, `limosaNumber` and `nssoIdNumber` (same source).
  Employee records are personal data: fetch them only when the question needs them.
- `POST /api/v2/vat-check` exists in the reference; its request and response were not examined (**unverified**).
  Validate enterprise numbers with KBO ([kbo.md](kbo.md)).

## Rate limits

100,000 requests per day per tenant by default, and 15 requests per second. Headers: `X-RateLimit-Daily-Remaining`,
`X-RateLimit-Daily-Limit`, `X-RateLimit-Daily-Reset` (seconds until reset) and `X-RateLimit-Remaining` (current
second). Over the daily limit the API answers 429; a higher limit can be requested. A read replica with its own
100,000 per day is selected with the header `Database-Mode: replica` or the query parameter `database-mode=replica`
(GET, HEAD and OPTIONS only, eventually consistent), meant for bulk sync such as Power BI
([rate limiting article](https://support.robaws.com/nl/article/api-rate-limiting-1c0ti0o/)).
Repeated 429s are monitored and Robaws may block the integration until it is fixed
([Robaws API article](https://support.robaws.com/nl/article/robaws-api-kue9an/)).

## Gotchas

- `extraFields` are keyed by **label** by default; renaming a field in settings breaks the integration. Send header
  `x-robaws-extra-fields-mode: id` to key on stable IDs
  ([Robaws API article](https://support.robaws.com/nl/article/robaws-api-kue9an/)).
- The official MCP server can write unless the role lacks **AI-assistent en MCP mogen wijzigen**. Confirm with the
  user before anything that creates, changes or archives.
- With the default page size of 10 a list looks complete when it is not; check `totalItems`.
- `logicId` is the number people see on a quote, project or invoice; `id` is the internal key used in filters.
- Polling is discouraged for marketplace integrations; use webhooks. Support does not help build integrations, only
  with API errors or missing features (same article).

## Good first questions

- "Which quotes were sent more than 14 days ago without a decision?"
- "What work orders are planned for tomorrow, per team?"
- "Which sales invoices are past their due date and still open, per client?"
- "Which purchase invoices are still waiting for approval?"
- "Which finished projects are not invoiced yet?"
