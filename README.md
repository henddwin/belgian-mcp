# Belgian software library

An open collection for AI agents working with the software Belgian companies run on. Browse it at **[mcp.vandam.ai](https://mcp.vandam.ai)**, or point your agent at [AGENTS.md](AGENTS.md) or [llms.txt](https://mcp.vandam.ai/llms.txt).

MCP (Model Context Protocol) is the standard way AI agents such as Claude, ChatGPT and Cursor connect to software.

- **Directory:** 267 official and community MCP servers for 234 tools, each checked by date, in [directory/](directory). Official servers come first.
- **Servers:** 30 open-source servers in [packages/](packages) (557 tools) for software without an official server, also hosted read-only at mcp.vandam.ai.
- **Build kit:** a [template server](templates/server) and the [add-a-Belgian-tool skill](skills/add-belgian-tool/SKILL.md).
- **Recipes:** 12 worked flows across servers in [recipes/](recipes).
- **Guides:** 14 for software with no server we trust, plus [Belgian business basics](guides/belgium.md).

## Servers in this library

Every server is read-only by default. Tools that change data only exist when you set `<SLUG>_ALLOW_WRITE=1`.

| Software | Category | Tools | Hosted | Access |
| --- | --- | --- | --- | --- |
| [Bancontact Payconiq (Bancontact Pro)](packages/bancontact-payconiq) | Payments | 16 | `mcp.vandam.ai/bancontact-payconiq/mcp` | API key per product (Bearer); payouts and refunds need signed requests (JWS, ES256) |
| [Banqup (formerly Billtobox)](packages/banqup) | Invoicing / Peppol access point | 25 | `mcp.vandam.ai/banqup/mcp` | OAuth2 client credentials (own app on the Banqup Developer Portal, whitelisted by a space administrator) |
| [Basisregisters Vlaanderen and Geopunt](packages/basisregisters) | Addresses and geodata | 20 | `mcp.vandam.ai/basisregisters/mcp` | None for reads (optional API key in x-api-key for a higher rate limit) |
| [Belgium core](packages/belgium) | Reference | 15 | `mcp.vandam.ai/mcp` | None (keyless, offline; HTTP mode needs no access key) |
| [bol (Retailer API)](packages/bol) | Marketplace / e-commerce | 28 | `mcp.vandam.ai/bol/mcp` | OAuth2 client credentials (client ID + secret from the seller dashboard) |
| [bpost](packages/bpost) | Shipping | 13 | `mcp.vandam.ai/bpost/mcp` | Account ID + passphrase (HTTP Basic) for Shipping Manager; separate tracking password and x-api-keys for the other services |
| [ClearFacts](packages/clearfacts) | Accounting | 15 | `mcp.vandam.ai/clearfacts/mcp` | Personal access token (created under profile > Integrations), or OpenID Connect authorization code with rotating refresh tokens |
| [Combell](packages/combell) | Hosting, domains and e-mail | 26 | `mcp.vandam.ai/combell/mcp` | API key and secret (HMAC-SHA256 signed requests, IP whitelist) |
| [Companyweb](packages/companyweb) | Company information | 13 | `mcp.vandam.ai/companyweb/mcp` | Companyweb login and password plus an integrator name and secret issued by Companyweb (daily SHA-1 login hash) |
| [De Lijn](packages/delijn) | Public transport | 20 | `mcp.vandam.ai/delijn/mcp` | API key (Ocp-Apim-Subscription-Key, free self-service subscription) |
| [Belgian public procurement (TED)](packages/e-procurement) | Public procurement | 6 | `mcp.vandam.ai/e-procurement/mcp` | None (public TED Search API v3) |
| [Exact Online (Belgium)](packages/exact-online) | Accounting | 25 | `mcp.vandam.ai/exact-online/mcp` | OAuth2 authorization code (own app registration in Exact Online, public https redirect URI; rotating refresh tokens) |
| [Flexmail](packages/flexmail) | Email marketing | 26 | `mcp.vandam.ai/flexmail/mcp` | HTTP Basic (account ID + personal access token) |
| [Fluvius open data](packages/fluvius) | Energy / grid data | 14 | `mcp.vandam.ai/fluvius/mcp` | None for public datasets (optional Opendatasoft API key) |
| [KBO / BCE Open Data (Crossroads Bank for Enterprises)](packages/kbo) | Company register | 11 | no | None at runtime: reads the official Open Data CSV files that the operator downloads after free registration |
| [Lightspeed Restaurant (K-Series)](packages/lightspeed) | Restaurant POS | 18 | `mcp.vandam.ai/lightspeed/mcp` | OAuth2 authorization code (API client issued by Lightspeed on request as a paid add-on; single-use refresh tokens) |
| [Belgian mobility and calendar data](packages/mobility-be) | Reference | 10 | `mcp.vandam.ai/mobility-be/mcp` | None (public keyless sources: OpenHolidays API, operators' GBFS feeds, Stad Gent open data) |
| [NBB Central Balance Sheet Office (CBSO)](packages/nbb-cbso) | Company data | 13 | `mcp.vandam.ai/nbb-cbso/mcp` | API key (free NBB-CBSO-Subscription-Key per product, after a signed subscription form and NBB approval) |
| [Octopus](packages/octopus) | Accounting | 21 | `mcp.vandam.ai/octopus/mcp` | Software house ID (from Octopus support) + Octopus user name and password; 10-minute tokens |
| [Officient (Exact Officient)](packages/officient) | HR | 26 | `mcp.vandam.ai/officient/mcp` | Bearer token: temporary access token from the Officient developer page, or OAuth2 authorization code with your own client app |
| [Ponto (Isabel Group)](packages/ponto) | Bank data (PSD2) | 23 | `mcp.vandam.ai/ponto/mcp` | OAuth2 client credentials of a Ponto custom integration (client id and secret from the Ponto dashboard; 30-minute access tokens) |
| [Silverfin](packages/silverfin) | Accounting firm platform | 25 | `mcp.vandam.ai/silverfin/mcp` | OAuth2 authorization code (API application requested from Silverfin; firm-scoped token endpoint; single-use refresh tokens) |
| [Strobbo](packages/strobbo) | Staff planning and time registration | 19 | `mcp.vandam.ai/strobbo/mcp` | API key (ApiKey header), requested from Strobbo |
| [Twikey](packages/twikey) | Payments (SEPA direct debit) | 22 | `mcp.vandam.ai/twikey/mcp` | API key (exchanged for a 24-hour session token) |
| [VDAB open data](packages/vdab) | Labour market (Flanders) | 9 | `mcp.vandam.ai/vdab/mcp` | API key (X-IBM-Client-Id) from a free self-service application on VDAB's open data developer portal |
| [Vlaamse Codex](packages/vlaamse-codex) | Legislation | 18 | `mcp.vandam.ai/vlaamse-codex/mcp` | None (public open data API) |
| [WinBooks on Web](packages/winbooks) | Accounting | 21 | `mcp.vandam.ai/winbooks/mcp` | Exchange token (OAuth2-style): a licence admin grants access under Control Panel > Company > External applications; the token is traded for a bearer access token |
| [Yuki](packages/yuki) | Accounting | 14 | `mcp.vandam.ai/yuki/mcp` | API key (webservice access key) |
| [Teamleader Focus](packages/teamleader) | CRM | 27 | `mcp.vandam.ai/teamleader/mcp` | OAuth2 authorization code (own integration on the Teamleader Marketplace; rotating refresh tokens) |
| [Douano](packages/douano) | ERP (food & beverage) | 18 | `mcp.vandam.ai/douano/mcp` | OAuth2 authorization code (client id + secret from Douano, per-company subdomain) |

## Official and community servers

| Software | Kind | Maintainer | Connect |
| --- | --- | --- | --- |
| Accountable | official | Accountable | `https://app.accountable.eu/mcp` |
| ActiveCampaign | official | ActiveCampaign | `https://mcp.app-us1.com/mcp` |
| Adyen | official | Adyen | `npx -y @adyen/mcp --env=TEST` |
| Ahrefs | official | Ahrefs | `https://api.ahrefs.com/mcp/mcp` |
| Aikido Security | official | Aikido Security | `npx -y @aikidosec/mcp` |
| Aircall | official | Aircall | `https://mcp.aircall.io/mcp` |
| Airtable | official | Airtable | `https://mcp.airtable.com/mcp` |
| Airwallex | official | Airwallex | `https://mcp.airwallex.com/mcp` |
| Akeneo PIM | official | Akeneo | `https://server.mcp.akeneo.cloud/mcp` |
| Amazon Seller Central (Selling Partner API) | official | Amazon (amzn) | `npx -y @amazon-sp-api-release/sp-api-dev-mcp sp-api-dev-assistant-mcp-server` |
| Amazon Web Services | official | AWS | `https://aws-mcp.us-east-1.api.aws/mcp` |
| Apaleo | official | Apaleo | `https://mcp.apaleo.com/mcp` |
| Apideck Unified API (covers Exact Online, Yuki, Banqup, SD Worx, Acerta, Liantis, Officient, Flexmail and others) | official | Apideck (apideck-libraries) | `https://mcp.apideck.dev/mcp` |
| Apollo.io | official | Apollo.io | `https://mcp.apollo.io/mcp` |
| Argus (Belgian public tender insights) | official | Argus | `https://argus.ing/mcp` |
| Asana | official | Asana | `https://mcp.asana.com/v2/mcp` |
| BambooHR | official | BambooHR | `https://{your-subdomain}.bamboohr.com/api/mcp` |
| BigCommerce | official | BigCommerce | `https://api.bigcommerce.com/mcp` |
| Billit | official | Billit | `https://mcp.my.billit.eu` |
| Bird (MessageBird) | official | Bird | `https://mcp.bird.com` |
| Bitwarden | official | Bitwarden | `npx -y @bitwarden/mcp-server` |
| Booking.com | official | Booking.com | `https://demandapi-mcp.booking.com/v1/sp/mcp/` |
| Box | official | Box | `https://mcp.box.com` |
| Brevo | official | Brevo | `https://mcp.brevo.com/v1/brevo/mcp` |
| Brex | official | Brex | `https://api.brex.com/mcp` |
| Buffer | official | Buffer | `https://mcp.buffer.com/mcp` |
| bunq | official | bunq | `https://doc.bunq.com/~gitbook/mcp` |
| Busibee (Belgian company data: KBO, NBB annual accounts, Gazette, Peppol status) | official | Busibee | `https://api.busibee.be/mcp` |
| Cal.com | official | Cal.com | `https://mcp.cal.com/mcp` |
| Calendly | official | Calendly | `https://mcp.calendly.com` |
| Canva | official | Canva | `https://mcp.canva.com/mcp` |
| Chift unified API (accounting, invoicing, POS, e-commerce, payment, banking) | official | Chift | `https://mcp.chift.eu/mcp` |
| ClickUp | official | ClickUp | `https://mcp.clickup.com/mcp` |
| Cloudbeds | official | Cloudbeds | `https://developers.cloudbeds.com/mcp` |
| Cloudflare | official | Cloudflare | `https://mcp.cloudflare.com/mcp` |
| Collibra Data Intelligence Platform | official | collibra | [docs](https://github.com/collibra/chip) |
| Collibra Data Intelligence Platform | official | Collibra | `https://<instance>.collibra.com/rest/mcp` |
| Contentsquare (Hotjar) | official | Contentsquare | `https://api.contentsquare.com/mcp` |
| Crisp | official | Crisp | `https://api.crisp.chat/mcp/` |
| DataCamp | official | DataCamp | `https://mcp.datacamp.com/v1/mcp` |
| Datadog | official | Datadog | `https://mcp.datadoghq.eu/v1/mcp` |
| Deel | official | Deel | `https://api.letsdeel.com/mcp` |
| Deliverect | official | Deliverect | `https://developers.deliverect.com/mcp?branch=1.1-restaurants` |
| Deliverect | official | Deliverect | `https://mcp.deliverect.com/mcp` |
| DHL (Post & Parcel Germany APIs) | official | DHL | `https://api-sandbox.dhl.com/development/mcp/v1/` |
| DigitalOcean | official | DigitalOcean | `https://mcp.digitalocean.com/mcp` |
| Docusign eSignature | official | Docusign | `https://mcp.docusign.com/mcp` |
| Dropbox | official | Dropbox | `https://mcp.dropbox.com/mcp` |
| e-invoice.be | official | e-invoice-be | `npx -y e-invoice-api-mcp@latest` |
| eBay | official | eBay | `npx -y @ebay/npm-public-api-mcp` |
| Equivista (Belgian company data from KBO and the National Bank of Belgium) | official | peterloomans | `https://equivista.be/mcp` |
| Etsy | official | Etsy | `https://mcp.api.etsycloud.com/mcp` |
| Factorial | official | Factorial | `https://mcp.factorialhr.com` |
| Figma | official | Figma | `https://mcp.figma.com/mcp` |
| firmbase (Belgian company data from KBO/BCE, NBB annual accounts and the Belgian Official Gazette) | official | firmbase-be | `https://api.firmbase.be/mcp` |
| Freshdesk | official | Freshworks | `https://<subdomain>.freshdesk.com/mcp` |
| Front | official | Front | `https://mcp.frontapp.com/mcp` |
| GitHub | official | GitHub | `https://api.githubcopilot.com/mcp/` |
| GitLab | official | GitLab | `https://gitlab.com/api/v4/mcp` |
| Gmail | official | Google | `https://gmailmcp.googleapis.com/mcp/v1` |
| GoCardless | official | GoCardless | `https://mcp.gocardless.com` |
| Google Ads | official | Google | `pipx run --spec "google-ads-mcp==X.Y.Z" google-ads-mcp` |
| Google Analytics | official | Google | `pipx run analytics-mcp` |
| Google Calendar | official | Google | `https://calendarmcp.googleapis.com/mcp/v1` |
| Google Cloud | official | Google | `npx -y @google-cloud/gcloud-mcp` |
| Google Drive | official | Google | `https://drivemcp.googleapis.com/mcp/v1` |
| Gorgias | official | Gorgias | `https://mcp.gorgias.com/mcp` |
| Greenhouse | official | Greenhouse Software | `https://mcp.greenhouse.io/mcp` |
| Harvest | official | Harvest | `https://api.harvestapp.com/mcp` |
| Help Scout | official | Help Scout | `https://mcp.helpscout.net/mcp` |
| HiBob (Bob) | official | HiBob | [docs](https://apidocs.hibob.com/docs/hibob-mcp-server.md) |
| Hootsuite | official | Hootsuite | `https://mcp.hootsuite.com/perch` |
| HubSpot | official | HubSpot | `https://mcp.hubspot.com` |
| iBanFirst | official | iBanFirst | `https://mcp.ibanfirst.com/mcp` |
| Intercom | official | Intercom | `https://mcp.intercom.com/mcp` |
| Intigriti | official | Intigriti | `https://api.intigriti.com/external/company/mcp` |
| Jira and Confluence | official | Atlassian | `https://mcp.atlassian.com/v2/mcp` |
| Katana Cloud Inventory | official | Katana | `https://mcp.katanamrp.com` |
| Klaviyo | official | Klaviyo | `https://mcp.klaviyo.com/mcp` |
| Lansweeper | official | Lansweeper-public | `npx -y @lansweeper-public/mcp-server-lansweeper` |
| Lansweeper | official | Lansweeper | `https://mcp.lansweeper.com/mcp` |
| LawgiSkill (Belgian, French, Luxembourg and EU legal sources and company registers) | official | Online Solution Attorney SRL (LawgiSkill) | `https://connect.lawgi.tech/mcp` |
| lemlist | official | lemlist | `https://app.lemlist.com/mcp` |
| LibreJustice (case law and legal texts of France, Belgium, Switzerland, Luxembourg and others) | official | librejustice | `https://librejustice.fr/mcp` |
| Linear | official | Linear | `https://mcp.linear.app/mcp` |
| Lusha | official | Lusha | `https://mcp.lusha.com/mcp` |
| Luzmo (formerly Cumul.io) | official | Luzmo | `https://api.luzmo.com/0.1.0/mcp` |
| Mailchimp | official | Mailchimp | `https://mcp.mailchimp.com/mcp` |
| MailerLite | official | MailerLite | `https://mcp.mailerlite.com/mcp` |
| Make | official | Make | `https://mcp.make.com/v2` |
| Meta Ads (Facebook and Instagram) | official | Meta | `https://mcp.facebook.com/ads` |
| Microsoft 365 | official | Microsoft | [docs](https://learn.microsoft.com/en-us/microsoft-365/copilot/extensibility/work-iq/mcp/overview) |
| Microsoft Azure | official | Microsoft | [docs](https://github.com/microsoft/mcp/tree/main/servers/Azure.Mcp.Server#readme) |
| Microsoft Dynamics 365 Sales | official | Microsoft | `https://agent365.svc.cloud.microsoft/mcp/environments/<EnvironmentID>/servers/msdyn_SalesMCPServer` |
| Miro | official | Miro | `https://mcp.miro.com/` |
| Mollie | official | Mollie | `https://mcp.mollie.com/mcp` |
| monday.com | official | monday.com | `https://mcp.monday.com/mcp` |
| n8n | official | n8n | [docs](https://docs.n8n.io/advanced-ai/accessing-n8n-mcp-server/) |
| Netlify | official | Netlify | `npx -y @netlify/mcp` |
| Notion | official | Notion | `https://mcp.notion.com/mcp` |
| Odoo | official | Odoo | `https://<database>.odoo.com/mcp` |
| Okta | official | Okta | [docs](https://github.com/okta/okta-mcp-server) |
| OpenRegistry (live company registry data from 80+ countries, including Belgium KBO) | official | sophymarine | `https://openregistry.sophymarine.com/mcp` |
| OVHcloud | official | OVHcloud | `https://mcp.eu.ovhcloud.com/mcp` |
| Paddle Billing | official | Paddle | `https://mcp.paddle.com/mcp` |
| PayPal | official | PayPal | `https://mcp.paypal.com/mcp` |
| Peliqan | official | Peliqan-io | `pip install mcp-server-peliqan` |
| Peliqan (connectors incl. Yuki, Exact Online, Silverfin, Billit, Teamleader) | official | Peliqan | `https://mcp.peliqan.io/mcp` |
| Personio | official | Personio | `https://app.personio.com/mcp` |
| Pipedrive | official | Pipedrive | [docs](https://www.pipedrive.com/en/features/mcp-server) |
| Planday | official | Planday | `https://public-mcp-server.prod-westeurope.planday.cloud/mcp` |
| Pleo | official | Pleo | `https://mcp.pleo.io/mcp` |
| PrestaShop | official | PrestaShop | `Install the PrestaShop MCP Server module from the PrestaShop Marketplace (addons.prestashop.com)` |
| Prezly | official | Prezly | `https://mcp.prezly.com/mcp` |
| ProcLogic (Belgian public tenders and awards) | official | eludum (KoseLogic) | `https://api.proclogic.be/mcp` |
| Productive.io | official | Productive | `https://mcp.productive.io/mcp` |
| Qargo TMS | official | Qargo | `https://mcp.qargo.com/mcp` |
| Qonto | official | qonto | [docs](https://github.com/qonto/qonto-mcp-server) |
| Qonto | official | Qonto | `https://mcp.qonto.com/mcp` |
| Remote | official | Remote Technology Services | `https://mcp.remote.com/mcp` |
| Ringover | official | Ringover | [docs](https://www.ringover.com/mcp) |
| Rippling | official | Rippling | [docs](https://developer.rippling.com/documentation/rippling-platform/rippling-mcp/overview) |
| Robaws | official | Robaws | `https://mcp.robaws.com/mcp` |
| Salesflare | official | Salesflare | `https://mcp.salesflare.com/mcp` |
| Salesforce | official | Salesforce | `https://api.salesforce.com/platform/mcp/v1/platform/headless` |
| SBC International Belgian company lookup (KBO Open Data and Peppol Directory) | official | SBC International | `https://mcp.sbc-international.eu/mcp` |
| Semrush | official | Semrush | `https://mcp.semrush.com/v2/mcp` |
| Sendcloud | official | Sendcloud | `https://mcp.sendcloud.com/mcp` |
| Sentry | official | Sentry | `https://mcp.sentry.dev/mcp` |
| SettleMint | official | SettleMint | `npx -y @settlemint/sdk-mcp@latest --path=<project folder> --pat=<personal access token>` |
| Shippo | official | Shippo | `https://mcp.shippo.com` |
| ShipStation | official | ShipStation | `git clone https://github.com/shipstation/mcp-shipstation-api && npm install && npm start` |
| Shopify | official | Shopify | `npx -y @shopify/dev-mcp@latest` |
| Shopware | official | Shopware | `Built into Shopware 6 core at /api/_mcp; optional extension: composer require swag/mcp-merchant-tools` |
| Showpad | official | Showpad | `https://mcp.showpad.com/mcp/v1` |
| Slack | official | Slack | `https://mcp.slack.com/mcp` |
| Soda Cloud | official | Soda | `https://cloud.soda.io/mcp` |
| Spendesk | official | Spendesk | `https://public-api.spendesk.com/v1/mcp` |
| Spott | official | Spott | `https://mcp.spott.io/mcp` |
| Stadiq (road works, De Lijn disruptions, air quality and briefings for Flanders) | official | snenenenenenene (Okapi Works) | `https://stadiq.app/api/mcp` |
| Stripe | official | Stripe | `https://mcp.stripe.com` |
| SumUp | official | SumUp | `https://mcp.sumup.com/mcp` |
| Supabase | official | Supabase | `https://mcp.supabase.com/mcp` |
| Tally | official | Tally | `https://api.tally.so/mcp` |
| Teamtailor | official | Teamtailor | `https://mcp.teamtailor.com/mcp` |
| Teamwork.com | official | Teamwork.com | `https://mcp.ai.teamwork.com` |
| Toggl Track and Toggl Plan | official | Toggl | `https://app.eu.toggl.com/mcp` |
| Trengo | official | Trengo | `https://mcp.trengo.com/mcp` |
| Twilio | official | Twilio Labs | `npx -y @twilio-alpha/mcp` |
| Typeform | official | Typeform | `https://api.typeform.com/mcp` |
| UPS | official | UPS-API | `uvx --from git+https://github.com/UPS-API/ups-mcp ups-mcp` |
| Vercel | official | Vercel | `https://mcp.vercel.com` |
| Webflow | official | Webflow | `https://mcp.webflow.com/mcp` |
| WhatsApp Business Platform | official | Meta | `https://mcp.facebook.com/whatsapp_business_tools` |
| Wise | official | Wise | `https://mcp.wise.com/mcp` |
| Wix | official | Wix | `https://mcp.wix.com/mcp` |
| WooCommerce | official | WooCommerce | `Install the WordPress MCP Adapter plugin on the store, or connect the store to WordPress.com and use the WordPress connector` |
| Workable | official | Workable | `https://mcp.workable.com/mcp` |
| Workday | official | Workday | `https://us.agent.workday.com/mcp` |
| Worldline Connect (Global Collect) | official | Worldline | `pip install mcp-proxy` |
| Zapier | official | Zapier | `https://mcp.zapier.com/api/v1/connect` |
| Zoho CRM | official | Zoho | [docs](https://www.zoho.com/crm/developer/docs/mcp/overview.html) |
| Zoom | official | Zoom | `https://mcp.zoom.us/mcp/zoom/streamable` |
| Aikido Security | community | lasergoat | `git clone https://github.com/lasergoat/aikido-mcp.git && cd aikido-mcp && npm install && npm run build` |
| Airbnb | community | openbnb-org | `npx -y @openbnb/mcp-server-airbnb` |
| Belgian federal legislation from Justel | community | Ansvar-Systems | `https://gateway.ansvar.eu/mcp` |
| Belgian legal lexicon, Dutch-French (Philippe Lognoul) | community | philippelognoul | `uvx --from git+https://github.com/philippelognoul/belgian-legal-lexicon-nl-fr#subdirectory=mcp belgian-legal-lexicon-mcp` |
| Belgian legislation, official gazette and case law (Justel, Juportal, Constitutional Court, Council of State) | community | jurisatlas | `uvx --from https://github.com/jurisatlas/be-legal-mcp/archive/refs/heads/main.zip be-legal-mcp` |
| Belgian public APIs (iRail, STIB, Infrabel, KBO, BeST, Statbel, IRCELINE, KMI, data.gov.be, Brussels and Wallonia portals) | community | lacausecrypto | `npx -y mcp-belgium` |
| Belgisch Staatsblad / Moniteur belge and Justel (ejustice.just.fgov.be) | community | matematicsolutions | `pip install be-eli-mcp` |
| Belgium Data Desk (catalogue of about 23,000 Belgian open-data records) | community | vecture-be | `https://data.vecture.be/mcp` |
| Billit | community | B-Deforce | [docs](https://github.com/B-Deforce/mcp-server-billit) |
| Billit | community | benjaminfrombe | `pip install billit-mcp` |
| Billit | community | eltyBelgium | [docs](https://github.com/eltyBelgium/billit-mcp) |
| Billit | community | tailormade-eu | [docs](https://github.com/tailormade-eu/Tailormade.BillitMcp) |
| bol (Retailer API) | community | BartWaardenburg | `npx -y bol-mcp` |
| bpost e-MassPost | community | markminnoye | `https://bpost.sonicrocket.app/mcp` |
| BricsCAD | community | alesdev88 | `uvx bricscad-mcp` |
| BricsCAD | community | Psalmustrack | `git clone https://github.com/Psalmustrack/lambdacad-mcp && cd lambdacad-mcp && ./install.sh` |
| bunq | community | ErfanMomeniii | `npx bunq-mcp-server --api-key=YOUR_BUNQ_API_KEY` |
| bunq | community | WilcoKruijer | `npm install -g bunq-mcp mcp-remote` |
| Campaign Monitor | community | kanopi | `npx @kanopi/campaign-monitor-mcp` |
| Clockify | community | https-eduardo | `npx -y @smithery/cli install @https-eduardo/clockify-mcp-server --client claude` |
| Combell | community | boostuagency | `npx -y combell-mcp-boostu` |
| Combell | community | Joehoel | [docs](https://github.com/Joehoel/combell-mcp) |
| Copper | community | hasankhadra | `npm install && npm run build` |
| data.europa.eu | community | Pipeworx | `https://gateway.pipeworx.io/data-europa/mcp` |
| De Lijn Open Data Core API | community | jbrems | [docs](https://github.com/jbrems/de-lijn-mcp) |
| Deliverect | community | NoBanks | [docs](https://github.com/NoBanks/deliverect-mcp) |
| ECB Data Portal | community | scka-de | `npx -y ecb-mcp` |
| Elia Open Data | community | Junaid-Bashir | `https://energy-mcp-belgium.junaidbashir392.workers.dev/mcp` |
| Esko WebCenter | community | dgrammatico | `Download esko-webcenter-<version>.mcpb from the GitHub releases and install it in Claude Desktop under Settings, Extensions, Advanced settings.` |
| EU Publications Office SPARQL endpoint (EUR-Lex, CJEU) and GDPRhub | community | matematicsolutions | `npx -y @matematicsolutions/mcp-eu-sparql` |
| EUR-Lex and CELLAR (EU legislation and CJEU case law) | community | cyanheads | `https://eur-lex.caseyjhand.com/mcp` |
| EUR-Lex Cellar API | community | Honeyfield-Org | `npx -y eurlex-mcp-server` |
| EUR-Lex SOAP webservice | community | scimorph | [docs](https://github.com/scimorph/eur-lex-mcp) |
| Eurostat | community | cyanheads | `https://eurostat.caseyjhand.com/mcp` |
| Exact Online | community | boostuagency | `npx boostu-exactonline-mcp` |
| Exact Online | community | borgels | `npm install -g https://github.com/borgels/mcp-server-exact-online/releases/download/v0.4.0/mcp-server-exact-online-0.4.0.tgz` |
| Exact Online | community | brainhivenl | [docs](https://github.com/brainhivenl/exact-mcp) |
| Exact Online | community | foro-sh | [docs](https://docs.foro.sh/exact-online) |
| Exact Online | community | Forrict | [docs](https://github.com/Forrict/mcp-exactonline) |
| Exact Online | community | hoolia | [docs](https://github.com/hoolia/exact-online-mcp) |
| Exact Online | community | lemon-official | [docs](https://github.com/lemon-official/exact-mcp) |
| Exact Online | community | reallars927 | [docs](https://github.com/reallars927/exact-online-mcp) |
| Exact Online | community | TimPelgrim | [docs](https://github.com/TimPelgrim/exactonline-mcp) |
| Factorial | community | t4dhg | `npx -y @t4dhg/mcp-factorial` |
| GLEIF LEI database | community | olgasafonova | `go install github.com/olgasafonova/gleif-mcp-server@latest` |
| Greenhouse | community | benmonopoli | `pip install open-greenhouse-mcp` |
| Hetzner Cloud | community | dkruyt | `pip install git+https://github.com/dkruyt/mcp-hetzner.git` |
| Hetzner Cloud | community | lazyants | `npx -y @lazyants/hetzner-mcp-server` |
| Intigriti | community | alpernae | [docs](https://github.com/alpernae/intigriti-mcp) |
| Invoice Ninja | community | ambaloo | `npx invoiceninja-mcp` |
| Invoice Ninja | community | halviclabs | `npx @halviclabs/invoiceninja-mcp` |
| Invoice Ninja | community | pavitra14 | `docker run -p 3000:3000 -e PUBLIC_URL=... -e IN_URL=... -e IN_API_TOKEN=... (see README)` |
| iRail (NMBS/SNCB train data) | community | olli757 | `go install github.com/olli757/irail-cli/cmd/irail-mcp@latest` |
| iRail (NMBS/SNCB train data) | community | HansF | `uvx irail-mcp` |
| iRail (NMBS/SNCB train data) | community | GillesVdSpiegel | [docs](https://github.com/GillesVdSpiegel/nmbs-mcp) |
| IRM/KMI (Royal Meteorological Institute of Belgium) | community | kthys | `uvx irm-kmi-mcp` |
| Lightspeed Retail (R-Series) and Restaurant (K-Series) | community | BusyBee3333 | [docs](https://github.com/BusyBee3333/lightspeed-mcp-2026-complete) |
| LinkedIn | community | stickerdaniel | `uvx mcp-server-linkedin@latest` |
| LinkedIn Ads | community | danielpopamd | `npm install` |
| Magento / Adobe Commerce | community | brideo | `Install as a Magento 2 module; run locally with bin/magento mcp:serve or expose https://<store>/mcp` |
| Mews | community | tjg37 | `git clone https://github.com/tjg37/mews-mcp-server && npm install` |
| Mollie | community | hreinberger | [docs](https://github.com/hreinberger/mollie-mcp) |
| Moneybird | community | vanderheijden86 | `npx moneybird-mcp-server` |
| NBB.Stat SDMX statistical API | community | lacausecrypto | `uvx mcp-nbb` |
| Odoo | community | AlanOgic | `pip install git+https://github.com/AlanOgic/odoo-mcp-19.git` |
| Odoo | community | erpipe-org | `uvx odoo-mcp --setup` |
| Odoo | community | ivnvxd | `uvx mcp-server-odoo` |
| Odoo | community | pantalytics | `pip install "mcp-server-odoo @ git+https://github.com/pantalytics/odoo-mcp-pro.git"` |
| Officient (Exact Officient) | community | bitterpanda63 | [docs](https://github.com/bitterpanda63/officient-mcp-server) |
| Officient (Exact Officient) | community | dhrpieterjan | [docs](https://github.com/dhrpieterjan/officient-mcp) |
| OpenStreetMap | community | cyanheads | `https://openstreetmap.caseyjhand.com/mcp` |
| OpenStreetMap | community | jagan-shanmugam | [docs](https://github.com/jagan-shanmugam/open-streetmap-mcp) |
| Peppol (Belgian e-invoicing, UBL 2.1, PINT-BE, Mercurius) | community | cmendezs | `pip install mcp-einvoicing-be` |
| Peppol network | community | Helger-IT | [docs](https://github.com/Helger-IT/phoss-peppol-mcp) |
| Peppol network | community | pipeworx-io | `https://gateway.pipeworx.io/mcp` |
| PostNL | community | BartWaardenburg | `npx postnl-mcp` |
| Qonto | community | alexey-pelykh | `npx qontoctl mcp` |
| RecycleApp.be (Belgian waste collection calendar) | community | Factnetize | [docs](https://github.com/Factnetize/recycleapp-afvalkalender-mcp) |
| Revolut Business | community | fingentic | [docs](https://fingentic.github.io/revolut-mcp/) |
| Revolut Business | community | firasmosbehi | [docs](https://github.com/firasmosbehi/revolut-mcp) |
| Revolut Business | community | samaxbytez | [docs](https://github.com/samaxbytez/revolut-mcp) |
| Revolut Business | community | Trozz | [docs](https://trozz.github.io/mcp-revolut-business/) |
| SD Worx (and other HR systems via StackOne) | community | StackOne | `https://api.stackone.com/mcp` |
| Shopify | community | GeLi2001 | `npx shopify-mcp --clientId <id> --clientSecret <secret> --domain <shop>.myshopify.com` |
| Smartschool | community | AbriantoLabs | `npx -y @abrianto/smartschool-mcp` |
| Smartschool | community | MauroDruwel | `uvx smartschool-mcp` |
| Smartschool | community | yvanvds | [docs](https://github.com/yvanvds/smartschool-mcp) |
| SNCB/NMBS (via iRail), STIB/MIVB and De Lijn | community | sebasvermeir-sys | [docs](https://github.com/sebasvermeir-sys/Belgium-Public-Transport-MCP) |
| Statbel (be.STAT) | community | Pipeworx | `https://gateway.pipeworx.io/statbel-be/mcp` |
| Teamleader Focus | community | boostuagency | `npx -y boostu-teamleader-mcp` |
| Teamleader Focus | community | artik0din | [docs](https://github.com/artik0din/mcp-teamleader) |
| Teamleader Focus | community | tailormade-eu | `npx -y @tailormade/teamleader-focus-mcp` |
| Teamleader Focus | community | Weichie-com | `npx teamleader-mcp` |
| TED (Tenders Electronic Daily) | community | elxandre | [docs](https://github.com/elxandre/ted-mcp) |
| Tellent Recruitee | community | appunite | [docs](https://github.com/appunite/recruitee-mcp-server) |
| Trello | community | delorenj | `npx -y @delorenj/mcp-server-trello` |
| VDAB public vacancies | community | AliberkYilmaz | [docs](https://github.com/AliberkYilmaz/vdab-mcp-studio) |
| VIES | community | Jazib-but | [docs](https://github.com/Jazib-but/check-vat-vies-mcp-Jazib) |
| Wise | community | Szotasz | [docs](https://github.com/Szotasz/wise-mcp) |
| Yuki (Nmbrs Accounting) | community | CodeMill-Solutions | `npx -y @codemill-solutions/yuki-mcp` |
| Yuki (Nmbrs Accounting) | community | Dytto-ai | [docs](https://github.com/Dytto-ai/yuki-mcp) |
| Yuki (Nmbrs Accounting) | community | MnrAlci | [docs](https://github.com/MnrAlci/fiscai-yuki-api-connector) |
| Yuki (Nmbrs Accounting) | community | WYRE-AI | [docs](https://github.com/WYRE-AI/yuki-mcp) |
| Zendesk | community | reminia | `uv venv && uv pip install -e .` |

## Guides

| Software | Category | What an agent can do |
| --- | --- | --- |
| [Accountable](guides/accountable.md) | Accounting (sole traders) | How to reach a Belgian sole trader's invoices, expenses, bank transactions and tax deadlines in Accountable through its official MCP server, and why there is no public API to wrap. |
| [Billit](guides/billit.md) | Invoicing / Peppol access point | Read sales and purchase invoices, parties and Peppol status; send invoices over Peppol. |
| [CodaBox](guides/codabox.md) | Bank statements and payroll files (CODA, SODA) | How CODA bank statements, SODA payroll files and invoices are delivered to accounting software, and why access is limited to approved software vendors. |
| [Dexxter](guides/dexxter.md) | Accounting (sole traders) | What Dexxter holds for a Belgian sole trader, why there is no public API to wrap, and how an agent can still work with the data through exports, the accountant portal, Peppol and bank data. |
| [Doccle](guides/doccle.md) | Document box (invoices, payslips, registered mail) | What Doccle is, how billers and recipients use it, and why there is no server: Doccle publishes no API documentation and sender access is arranged through its sales team. |
| [Intigriti](guides/intigriti.md) | Security (bug bounty) | Read bug bounty programs and vulnerability submissions, and update them with write scope, through Intigriti's official MCP server; the Reward System is not available over MCP and is called through the REST API. |
| [Juportal (Belgian case law)](guides/juportal.md) | Legal (case law) | Understand Belgian ECLI identifiers and link to published court decisions on Juportal; there is no API and the site forbids crawlers, so decisions are opened by the user. |
| [Mollie](guides/mollie.md) | Payments | Read payments, refunds, subscriptions and settlements, including Bancontact. |
| [Odoo](guides/odoo.md) | ERP | Read and search any Odoo model: partners, invoices, sales, stock, projects. |
| [Peppol (Belgian B2B e-invoicing)](guides/peppol.md) | E-invoicing | Check whether a Belgian company can receive e-invoices and follow invoices sent under the 2026 Peppol mandate. |
| [Robaws](guides/robaws.md) | Contractor ERP | Read clients, quotes, projects, work orders, planning and invoices of a Belgian contractor; Robaws runs an official MCP server that can also write. |
| [Sendcloud](guides/sendcloud.md) | Shipping | Track parcels, orders and returns across carriers such as bpost. |
| [Belgian social secretariats (SD Worx, Liantis, Acerta, Partena Professional, Securex)](guides/social-secretariats.md) | Payroll | Which payroll API each of the five large social secretariats has, how an employer gets credentials, what data is reachable, and which aggregators cover it. |
| [Belgisch Staatsblad / Moniteur belge and Justel](guides/staatsblad.md) | Legal (official gazette, legislation, company publications) | Build stable ELI links to Belgian laws (NUMAC copied exactly) and links to a company's publications in the annex by enterprise number; there is no API and robots.txt keeps crawlers out of every content path, so the user opens the pages. |

## Recipes

- [Customer paid, but the invoice is still open in the books](recipes/paid-but-still-open.md): Match open sales invoices from the ledger against incoming bank transactions in Ponto, first on the OGM structured communication, then on amount and customer, then on IBAN.
- [Vet a new customer or supplier](recipes/vet-new-customer-or-supplier.md): Check the enterprise number, read KBO status and juridical situation, five years of NBB annual accounts, Companyweb score and credit limit, and Peppol reachability.
- [Can this customer receive Peppol e-invoices?](recipes/peppol-ready-customer.md): Look up the 0208 (or 9925) Peppol participant via Banqup, Companyweb or Billit's official MCP, and compare it with the Peppol address on file in the CRM or ledger.
- [Month-end cash position](recipes/month-end-cash-position.md): Bank balances, pending items and cash flow from Ponto next to the booked class 55 balance and open receivables and payables by due date.
- [Overdue invoices with a reminder draft](recipes/overdue-invoices-reminder-draft.md): Overdue list from Teamleader confirmed in the ledger and against the bank by OGM, then one reminder draft per customer in their own language, never sent.
- [Daily turnover vs what reached the bank](recipes/daily-turnover-vs-bank.md): Lightspeed day totals per payment method against Bancontact Pro payouts and the provider lump sums on the bank, with business-day, tips and cash-rounding caveats.
- [Staff cost vs revenue](recipes/staff-cost-vs-revenue.md): Strobbo labour cost and hours per workspace against Lightspeed turnover excluding VAT per business day, with hourly staffing for the worst days.
- [Public tenders that match our activity](recipes/public-tenders-for-our-activity.md): Take the company's NACE codes from KBO, map them to CPV prefixes and keywords in Dutch and French, and search open TED tenders and past awards per NUTS region.
- [Where should we open a new site?](recipes/where-to-open-a-site.md): Validate and geocode each address, then compare De Lijn stops and departures, shared mobility, and Fluvius grid data per postcode and street.
- [Check a supplier's annual accounts trend](recipes/supplier-annual-accounts-trend.md): Five years of NBB CBSO figures and rubrics with solvency, liquidity and result trends, model changes and PDF fallback, plus your own purchase exposure.
- [Belgian working days and holidays for planning](recipes/working-days-and-holidays.md): Working-day counts minus the ten legal holidays, weekend holidays that need a replacement day, school holidays per community, and leave already booked.
- [SEPA direct debit failures](recipes/direct-debit-failures.md): Failed Twikey debits with their bank reason code, dunning state and mandate state, joined to the ledger by invoice reference and to the bank for reversals.

## Run a server yourself

```bash
git clone https://github.com/henddwin/belgian-mcp
cd belgian-mcp && npm install && npm run build
claude mcp add yuki -e YUKI_ACCESS_KEY=… -e YUKI_ADMINISTRATION_ID=… -- node packages/yuki/dist/stdio.js
```

## Contribute

Every server, guide and directory entry follows [CONVENTIONS.md](CONVENTIONS.md). `npm run catalogue` rebuilds this README, [catalogue.json](catalogue.json) and the site. Agents can follow [the skill](skills/add-belgian-tool/SKILL.md) end to end.

MIT licence. Made by [VANDAM](https://vandam.ai). Not affiliated with the vendors listed.
