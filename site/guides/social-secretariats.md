# Belgian social secretariats (SD Worx, Liantis, Acerta, Partena Professional, Securex)

Checked on 24 December 2026. One combined guide, because the five are in the same position: an API exists or is
announced, but none of them lets a customer sign up and get credentials alone. That is why there is no server in this
library for them yet.

## What it is

Most employers have a mandatary, such as a social secretariat, handle their social security obligations, Dimona and
the quarterly DmfA among them, under a mandate registered with the RSZ through a signed "procuratie"
([socialsecurity.be, mandate](https://www.socialsecurity.be/employer/instructions/dmfa/nl/latest/instructions/employers/mandataries/mandate.html)).
A recognised social secretariat also has the exclusive right to collect its affiliated employers' contributions
([socialsecurity.be, social service providers](https://www.socialsecurity.be/employer/instructions/dmfa/nl/latest/instructions/employers/mandataries/socialserviceproviders.html),
[belgium.md](belgium.md#payroll)). That the secretariat also calculates the payroll is common practice, **unverified** on
those pages.
The secretariat therefore holds the data an SME owner asks about most: who is employed, on which contract, at what
wage, and what was paid. The HR tool ([Officient](officient.md)) holds the input, and the accounting package only gets
the payroll journal, often as a SODA file through [CodaBox](codabox.md).

## What blocks a server

| Secretariat | Vendor documentation | Who issues credentials | Blocker |
|---|---|---|---|
| Securex | Public getting-started page; the OpenAPI spec is browsed in the developer portal, which needs the account Securex creates | Securex, on request | Portal account, client ID and secret are handed out by Securex per customer; the spec and the base URL are not public |
| SD Worx | Public landing page only | SD Worx support | The portal names the APIs but shows no access procedure or reference to a visitor |
| Acerta | None found | Acerta integrations team, per employer | No public documentation, no self-service signup |
| Liantis | None found | Liantis Integration Services | No developer portal; Liantis switches on access per employer |
| Partena Professional | None found | Partena, per project | No public API; known integrations exchange files |

A server in this library must be built from the vendor's published reference, and a user must be able to get a key
without us. Neither holds today. Securex is the closest: the day a customer shares the OpenAPI spec from the portal, a
read-only server (employees, contracts, prestation codes) can be written from it.

## Per secretariat

### Securex

- **Docs**: [HR & Payroll API, getting started](https://securexdev-portal-api.securex.eu/getting-started-v2). Portals:
  acceptance `https://securexacc-portal-api.securex.eu/`, production `https://portal-api.securex.eu/` (same page).
- **Getting credentials**: give your Securex contact a general e-mail address. Securex sends back a developer portal
  account, a client ID and a client secret. The steps are done twice, once for acceptance and once for production
  ([getting started](https://securexdev-portal-api.securex.eu/getting-started-v2)).
- **Auth**: OAuth 2.0 client credentials against ADFS. Token URL `https://logon.securexacc.eu/adfs/oauth2/token`
  (acceptance) or `https://logon.securex.eu/adfs/oauth2/token` (production), form-encoded `client_id`,
  `client_secret`, `grant_type=client_credentials`. Every call sends two headers: `Authorization: Bearer <token>` and
  `Ocp-Apim-Subscription-Key: <key>`. The key is shown in the portal profile under the product
  "SSS - HR and Payroll data" ([getting started](https://securexdev-portal-api.securex.eu/getting-started-v2)).
- **Data** (paths as listed on the getting-started page; the API base URL is not on that page, and the full
  reference sits behind the portal login):
  - `GET /bel/firms/{firmNumber}/employees`: employees and their contracts (contract key and start date), with the
    national register number as an optional filter. Only employees with an active contract in the last 90 days whose
    wages Securex calculates, so no temporary workers or consultants.
  - `GET /bel/firms/{firmNumber}/contract-views`: contract details. Without query parameters it answers as if
    `fromDate` were today; only contracts active in the last 90 days are reachable unless you query by employee or
    contract key.
  - `/bel/firms/{firmNumber}/prestation-codes`: the prestation codes a firm may use. The page does not state the HTTP
    method (GET is likely, **unverified**).
  - `/bel/firms/{firmNumber}/work-orders`: one work order per firm per payroll period, carrying prestations (worked
    hours, absences, overtime), additional payments and commute data. The page does not state the method (a POST is
    likely, **unverified**). This is a write that ends up on a payslip.
- **Paging and history**: a response carries `allEmployeesRetrieved` or `allContractsRetrieved`; when false, call
  again with `_after` set to the last key. `_from` gives history, no further back than 1 January two years ago
  ([getting started](https://securexdev-portal-api.securex.eu/getting-started-v2)).
- **Aggregators**: Apideck lists Securex with status "Development" and under "not yet supported" for Belgium
  ([Apideck Securex](https://developers.apideck.com/apis/payroll/securex),
  [Apideck Belgium HRIS](https://www.apideck.com/integrations/country/belgium/hris.md)). No StackOne connector found
  (**unverified**: absence was checked by search only).

### SD Worx

- **Docs**: [developer.sdworx.com](https://developer.sdworx.com) lists two APIs: **OpenSMEPayroll**, "Payroll API for
  SME customers", marked available, and **SDConnect3**, the next version of SD Connect for systems like SAP
  SuccessFactors, marked coming soon. The page shows no access procedure, auth description or endpoint reference to an
  anonymous visitor.
- **Getting credentials**: through SD Worx support, which grants API access for the account and issues a company ID,
  a client ID and a client secret. Source is Apideck's setup guide, not SD Worx
  ([Apideck](https://developers.apideck.com/connectors/sdworx/docs/application_owner+oauth_credentials)).
- **Auth**: OAuth 2.0, where the client secret is used to sign JWT assertions; hosts `https://app.sdworx.com/wow`
  (production) and `https://app.acc.sdworx.com/wow` (test), according to the same Apideck guide. **unverified** on an
  SD Worx source.
- **Several products, several APIs**: aggregators connect to at least three different things under the SD Worx name:
  the OAuth API above, a legacy web service with Basic auth
  ([Apideck](https://developers.apideck.com/apis/hris/sdworx-webservice)), and the BE SME OpenPayroll API
  ([Apideck](https://www.apideck.com/integrations/sdworx-be-sme.md)). StackOne names the one it wraps the "SD Worx
  Cobra API" ([StackOne docs](https://docs.stackone.com/connectors/sdworx)). Ask the customer which SD Worx product
  they use before choosing a route.
- **Aggregators**:
  - Apideck: SD Worx (employees and companies, live), SD Worx Web service (employees and time-off requests, live),
    SD Worx BE SME Payroll (employers and employees, beta)
    ([1](https://developers.apideck.com/apis/hris/sdworx), [2](https://developers.apideck.com/apis/hris/sdworx-webservice),
    [3](https://www.apideck.com/integrations/sdworx-be-sme.md)).
  - StackOne: 76 actions over persons, contracts, leaves, salaries, payrolls, payslips, documents, lease cars and
    cost centres, 40 read and 36 write, with a remote MCP server at `https://api.stackone.com/mcp` that can read, write
    and delete. The docs mark the connector as preview
    ([StackOne](https://www.stackone.com/connectors/sdworx/), [MCP](https://www.stackone.com/connectors/sdworx/mcp/),
    [docs](https://docs.stackone.com/connectors/sdworx)).
  - Kombo: reads employees, employments, absences, time-off balances and groups; creates and deletes absences, creates
    employees and adds employee documents ([Kombo](https://docs.kombo.dev/hris/connectors/sdworx.md)).

### Acerta

- **Docs**: none public. Acerta's own page says it offers a REST API and automatic file exchange, with standard
  links to accounting, payroll and ERP packages, and gives no reference or signup
  ([acerta.be](https://www.acerta.be/en/software-integrations)).
- **Getting credentials**: ask Acerta's integrations team. Credentials are issued per employer and may not be
  shared ([Apideck](https://developers.apideck.com/apis/hris/acerta/overview), third party).
- **Auth**: OAuth 2.0 client credentials, production `api.acerta.be`, acceptance `a-api.acerta.be`; one client ID,
  a separate secret for acceptance; no webhooks, data is polled (same Apideck page). **unverified** on an Acerta
  source.
- **Data**: employees, agreements and agreement-employments through Apideck
  ([Apideck](https://developers.apideck.com/apis/hris/acerta/overview)).
- **Aggregators**: Apideck, live, including a hosted MCP server ([Apideck MCP](https://www.apideck.com/mcp-server/acerta)).
  No StackOne connector found (**unverified**: search only). Officient has an "Acerta Connect" integration
  for the "My Acerta Connect" products: roster, personal details, time-off history and leave types, pay details and pay
  history come from Acerta, and time-off days go back to Acerta at month end
  ([Officient marketplace](https://marketplace.officient.io/listing/acerta-connect)).

### Liantis

- **Docs**: none public. "Liantis does not offer a self-service developer portal today"
  ([Apideck](https://developers.apideck.com/apis/hris/liantis/configuration), third party).
- **Getting credentials**: the employer asks the Liantis account manager (klantenadviseur), who passes the request
  to Liantis Integration Services (`business.solutions@liantis.be`), which switches on access and sets up a test
  environment. The end user then connects with only its company number; nothing works before Liantis has activated
  access ([Apideck connection guide](https://developers.apideck.com/apis/hris/liantis/connection),
  [configuration](https://developers.apideck.com/apis/hris/liantis/configuration)).
- **Auth**: OAuth 2.0 client credentials, production `https://www.liantis.be`, acceptance `https://accept.liantis.be`
  (same Apideck page). **unverified** on a Liantis source.
- **Data**: employees only through Apideck
  ([resources](https://developers.apideck.com/apis/hris/liantis/resources)).
- **Aggregators**: Apideck. The connector page says live, the MCP listing says beta
  ([resources](https://developers.apideck.com/apis/hris/liantis/resources),
  [MCP](https://www.apideck.com/mcp-server/liantis.md)). The end user enters the 10-digit company number without "BE",
  spaces or dots. No StackOne connector found (**unverified**: search only).

### Partena Professional

- **Docs**: none found, and no developer portal.
- **What exists**: file-based integrations. AFAS exchanges ERP, roster (TIME) and Clock files with Partena, whose
  payroll runs on the Level Five engine through the ExpertSalary application
  ([AFAS help](https://help.afas.nl/help/NL/SE/136352.htm)). Rydoo sends approved expenses to ExpertSalary and gets
  personnel data back over SFTP ([Rydoo](https://rydoo.com/integrations/partena)).
- **Getting credentials**: there is no documented route; ask the Partena account manager which channel (file
  import, SFTP) is offered for your contract. **unverified**: whether a general REST API exists.
- **Aggregators**: Apideck lists it as not yet supported
  ([Apideck Belgium HRIS](https://www.apideck.com/integrations/country/belgium/hris.md)). No StackOne connector found
  (**unverified**: search only).

## MCP servers

None of the five secretariats publishes an official MCP server. Third-party hosted servers exist for SD Worx
([StackOne](https://www.stackone.com/connectors/sdworx/mcp/), [Apideck](https://www.apideck.com/mcp-server/sdworx)),
Acerta ([Apideck](https://www.apideck.com/mcp-server/acerta)) and Liantis
([Apideck](https://www.apideck.com/mcp-server/liantis.md)). They need an account with the aggregator and still need
the secretariat to issue credentials to the employer. The StackOne server can write to payroll data.

## The realistic route

1. Ask what the question needs. Headcount, contracts and leave usually sit in the HR tool too; use
   [Officient](officient.md) if the customer has it. Wage cost per month is in the accounting package as the payroll
   journal.
2. If secretariat data is really needed, the employer asks its own account manager for API access. Expect a contract
   step and a test environment first.
3. For SD Worx, Acerta or Liantis, an aggregator (Apideck, StackOne, Kombo) saves building the connection but not the
   credential request, and adds a paid third party that sees payroll data.
4. For Securex, call the API directly once the portal account exists.
5. For Partena, plan on file exports.

## Data model in plain words

- **Employer / firm**: the legal entity with payroll at the secretariat. Securex calls it a firm (`firmNumber`),
  SD Worx a company, Liantis keys on the KBO company number.
- **Employee / person**: the worker. Identified by a secretariat-specific key; the national register number is
  present and sensitive.
- **Contract / agreement / employment**: one employee can have several, one after the other or at once. Wage, working
  time regime and joint committee hang on the contract, not on the person.
- **Prestations**: hours worked and absences per day, each with a code that the secretariat defines per firm.
- **Payroll run and payslip**: the result of a period. Only StackOne's SD Worx connector lists these as reachable
  ([StackOne docs](https://docs.stackone.com/connectors/sdworx)).

## Belgian specifics

- The company number is 10 digits; Liantis wants it without the "BE" prefix, spaces or dots
  ([Apideck](https://developers.apideck.com/apis/hris/liantis/connection)). See [belgium.md](belgium.md) for the
  checksum.
- Payroll data contains the national register number, wage and sickness absence. Treat it as GDPR-sensitive: read
  only, minimal fields, no copies in logs.
- Kombo notes for SD Worx that leave types are recreated every year, so names repeat, and that pay currency is assumed
  to be EUR ([Kombo](https://docs.kombo.dev/hris/connectors/sdworx.md)).

## Rate limits

No secretariat publishes a rate limit on a page we could read. Securex documents availability instead: GET calls can
return 5xx during two short evening and night mainframe switches, and the API is down from 00:30 to 05:30 on the
Tuesday after Microsoft Patch Tuesday
([getting started](https://securexdev-portal-api.securex.eu/getting-started-v2)).

## Gotchas

- Securex writes are asynchronous: POST, PUT, PATCH and DELETE answer 202 when queued, and a GET straight after may
  not show the change ([getting started](https://securexdev-portal-api.securex.eu/getting-started-v2)).
- Securex employee lists leave out anyone without an active contract in the last 90 days (same page).
- "SD Worx" is not one API. Credentials for one product do not work on another.
- Acerta credentials belong to one employer; an accounting firm needs a set per client
  ([Apideck](https://developers.apideck.com/apis/hris/acerta/overview)).
- Most facts on SD Worx, Acerta and Liantis in this guide come from aggregator documentation, because the vendors
  publish none. Hosts and flows marked **unverified** must be confirmed with the secretariat.
- Anything that sends hours or payments to a secretariat changes someone's pay. Never do it without the user
  confirming the exact period and amounts.

## Good first questions

- "How many people are on the payroll today, and how many full-time equivalents is that?"
- "Which contracts end in the next three months?"
- "Who started or left this quarter?"
- "Which absence codes can we use for this firm?" (Securex)
- "Does the employee list at the secretariat match the one in our HR tool?"
