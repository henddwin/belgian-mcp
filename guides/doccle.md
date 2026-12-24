# Doccle

## What it is

Belgian platform on which companies deliver documents (invoices, payslips, policies, registered mail) to a personal
digital box, where the recipient reads, pays and archives them. Doccle sells this to companies with the line "All solutions run through the same integration, with no new
development", and says delivery also reaches "recipients without a Doccle account"
([for companies](https://www.doccle.be/en/business)). It delivers over
several channels: "Zoomit, Doccle, Peppol, e-mail, proprietary portals and even paper"
([omnichannel distribution](https://doccle.be/en-be/for-companies/services/omnichannel-distribution/)).

There are two sides:

- **Sender (company)**: a biller, employer, insurer or public body that delivers documents through Doccle. Services
  sold to senders are document distribution and archiving, digital registered mail, digital signing, billing and
  payment, datasharing and Peppol ([sales contact form](https://doccle.be/en-be/for-companies/contact-doccle-sales-team/)).
- **Recipient (user)**: a person or self-employed professional with a Doccle account, created with itsme or an email
  address ([getting started](https://doccle.be/en-be/for-self-employed/getting-started-with-doccle/)).

## Why there is no server here

Doccle publishes no API documentation, for senders or for recipients.

- The company pages describe the services but not how documents are handed to Doccle. There is no file format, no
  endpoint and no upload interface described on [sending documents](https://doccle.be/en-be/for-companies/services/sending-documents/)
  or [omnichannel distribution](https://doccle.be/en-be/for-companies/services/omnichannel-distribution/). The only
  route offered is "Contact us", which leads to the
  [sales contact form](https://doccle.be/en-be/for-companies/contact-doccle-sales-team/) (email info@doccle.be).
- The site uses the word API in two places. Datasharing is listed as "An API-based solution"
  ([datasharing](https://doccle.be/en-be/for-companies/services/datasharing/)), and digital registered mail says you
  can "work through simple API integration"
  ([digital registered mail](https://doccle.be/en-be/for-companies/services/digital-registered-mail/)). Neither page
  links a reference, base URL or authentication method, so these APIs exist only as a sales claim from the outside.
- The hostnames `developer.doccle.be`, `developers.doccle.be`, `docs.doccle.be` and `api.doccle.be` did not resolve
  when checked on 15 December 2026 and again on 24 December 2026. The [trust center](https://trustcenter.doccle.be/en) links security documents and
  a data processing agreement, but no developer documentation.
- The third-party directory [API Tracker](https://www.apitracker.io/a/doccle-be/developers) has a Doccle profile
  with its standard headings (developer docs, API reference, webhooks), but search results show no link from it to an
  actual Doccle API reference. The page answered HTTP 429 when re-checked on 24 December 2026, so its exact links are
  **unverified**.
- The recipient side has no documented API either. Users log in to the web application through `id.doccle.be/app/login` (linked
  as "Log in" from [for companies](https://www.doccle.be/en/business)) or use the mobile app. Whether it has an internal API that Doccle allows third parties to call is
  **unverified**; nothing public permits it, so this library does not wrap it.

What a sender integration looks like in practice (file drop, web service, formats, test environment, pricing) is
**unverified**: it is agreed with Doccle during onboarding and is not public.

The realistic routes for an agent:

- **You send invoices and want them in Doccle**: ask Doccle sales for the sender connection. If the goal is
  e-invoicing between businesses, send over Peppol from the invoicing or accounting system instead; see
  [peppol.md](peppol.md) and [billit.md](billit.md).
- **You receive documents in Doccle and want them in your bookkeeping**: use Doccle's own forwarding. Doccle states
  that "Sent and received invoices are automatically copied and forwarded to any (pre-)accounting software"
  ([for accountants](https://doccle.be/en-be/for-accountants/)), and the mobile app can "Share connections with
  accounting software" ([web and app functionalities](https://doccle.be/en-be/web-and-app-functionalities/)). The agent
  then reads the documents in the accounting package, for example [Yuki](../packages/yuki),
  [Exact Online](exact-online.md) or [Odoo](odoo.md).
- **You need one document now**: the user downloads it from Doccle (download and print are available on web and app,
  same source) and hands the file to the agent.

## Official docs

- None for developers. Product pages: [for companies](https://www.doccle.be/en/business),
  [services](https://doccle.be/en-be/for-companies/services/), [for accountants](https://doccle.be/en-be/for-accountants/),
  [for self-employed](https://doccle.be/en-be/for-self-employed/).
- Help center: [help.doccle.be](https://help.doccle.be/hc/en-us). It blocks automated readers (HTTP 403), so it was
  not read for this guide.
- Security and certificates: [trustcenter.doccle.be](https://trustcenter.doccle.be/en).

## Auth

- **Recipients** log in with itsme or with an email address
  ([getting started](https://doccle.be/en-be/for-self-employed/getting-started-with-doccle/)). Registering a company
  for Peppol can only be done by the company's official representative, verified with itsme
  ([e-invoicing via Peppol](https://doccle.be/en-be/for-self-employed/e-invoicing-via-peppol/)).
- **Senders** log in to a company environment at `launch.doccle.be/dashboard` (linked as "Log in" from
  [for companies](https://www.doccle.be/en/business)). How machine-to-machine delivery is authenticated is
  **unverified**.

## MCP servers

No official or community MCP server found (web search, December 2026). Search results for "Doccler MCP" concern an
unrelated documentation product.

## Data model in plain words

There is no published schema. These are the concepts the product pages use.

- **Connection**: the link between one recipient and one sender. Without it, the sender's documents do not arrive. A
  recipient makes a connection through a link or QR code in an email from the company, a button on the company's own
  portal, or personal codes that are usually printed on the last invoice. Not every company offers every method
  ([how it works](https://doccle.be/en-be/how-does-it-work-doccle/)).
- **Document**: what a sender delivers or what the user uploads. Users can upload their own documents by file (web
  and app) or by scan (app); the functionality page gives the capacity as "+-7500 articles", while the Peppol page
  says "Add up to 2,500 documents yourself". The two figures conflict and the real limit is **unverified**
  ([web and app functionalities](https://doccle.be/en-be/web-and-app-functionalities/),
  [e-invoicing via Peppol](https://doccle.be/en-be/for-self-employed/e-invoicing-via-peppol/)).
- **Payment status**: a document with an amount can be paid from Doccle or marked as paid by hand
  ([web and app functionalities](https://doccle.be/en-be/web-and-app-functionalities/)). On the sender side Doccle
  lists payment buttons for "Zoomit, Payconiq, credit cards, bancontact", automatic reminders and "100% automatic
  reconciliation" ([billing and payment](https://doccle.be/en-be/for-companies/services/billing-and-payment/)).
- **Category**: the user's own folders for sorting the archive (same functionality page).
- **Registered mail**: digital registered letters, received on web and app
  ([web and app functionalities](https://doccle.be/en-be/web-and-app-functionalities/)). Doccle calls the sender
  service "ideal for organisations with a structural need (from approximately 200 shipments per year)"
  ([digital registered mail](https://doccle.be/en-be/for-companies/services/digital-registered-mail/)).
- **Information request (Datasharing)**: a sender asks a user for data; the user answers from the digital box with
  consent, and the data comes from original sources such as social secretariats, hospitals, itsme and Athumi
  ([datasharing](https://doccle.be/en-be/for-companies/services/datasharing/)).

## Belgian specifics

- **itsme** is the Belgian mobile identity app. Doccle uses it for login, and lists Belgian Mobile ID as a
  subprocessor for it ([trust center](https://trustcenter.doccle.be/en)).
- **Peppol**: a Doccle account can receive Peppol invoices for free. Sending through Peppol was announced as coming
  and will be paid; the page gives no price. A company can receive through only one Peppol provider at a time, so
  registering in Doccle conflicts with a registration made by an accounting or invoicing package. Sending can be
  registered with more than one provider. Newly founded companies may wait up to a month before they can register,
  because Doccle uses the open data of the Crossroads Bank for Enterprises (KBO/BCE), which is refreshed monthly. All from [e-invoicing via Peppol](https://doccle.be/en-be/for-self-employed/e-invoicing-via-peppol/).
  Whether Doccle is itself a certified Peppol access point or uses one is **unverified**. See [peppol.md](peppol.md)
  for the Belgian mandate.
- **Zoomit** is the invoice channel inside Belgian online banking. Doccle offers it as one of its delivery and
  payment channels next to its own box
  ([omnichannel distribution](https://doccle.be/en-be/for-companies/services/omnichannel-distribution/)).
- **Accountants** can register their clients on Peppol through Doccle and see their clients' e-invoices; the page
  quotes "only €4 per month" for the client ([for accountants](https://doccle.be/en-be/for-accountants/)).
- Payments run through Buckaroo, a Dutch payment service provider, and the platform is hosted on AWS
  (Ireland/Luxembourg) ([trust center](https://trustcenter.doccle.be/en)).
- The site exists in Dutch, French, English and German
  ([sending documents](https://doccle.be/en-be/for-companies/services/sending-documents/) links each version).

## Rate limits

None published, because no API is published.

## Gotchas

- A document only reaches a user after the connection with that sender exists. "It is not in my Doccle" usually
  means the connection was never made, not that the invoice was not issued.
- Doccle is a delivery channel, not the sender's ledger. Whether an invoice is open or paid is decided in the
  sender's billing system; the status in Doccle can be set by hand by the user.
- Do not register a company for Peppol in Doccle without checking where it is registered already. The company can
  have one receiving provider, and invoices then stop arriving in the other system.
- Do not automate the web application with a user's login. itsme login needs the person's phone, and no public terms
  allow it.
- Figures on the site differ from page to page (for example the upload capacity above; the company page says
  "Trusted by more than 17,000 leading companies"). Quote them with the page they came from.

## Good first questions

These are for an agent working in the bookkeeping or invoicing system around Doccle, since Doccle itself cannot be
queried.

- "Which of our suppliers deliver invoices through Doccle, and do those invoices reach our accounting package?"
- "Where is this company registered to receive Peppol invoices: Doccle or the accounting package?"
- "Which customers have not connected to us on Doccle and still get paper or email invoices?" (answer from the
  sender's own billing system or Doccle's company environment)
- "Draft the request to Doccle sales for a sender connection: document types, volume per year, channels we want."
