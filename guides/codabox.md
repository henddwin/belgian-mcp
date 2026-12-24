# CodaBox

## What it is

Belgian service (Diestsepoort 1, Leuven, enterprise number BE 0405.772.873; the site footer reads "© 2026 Wolters
Kluwer N.V. and/or its subsidiaries", the exact corporate structure is **unverified**) that delivers bank statements
(CODA), payroll entries (SODA), credit card statements (CARO), sales invoices (VOICI) and e-invoices (VOILA) into
accounting software. The site names 19 Belgian partner banks and ready-made integrations with more than 100 service
providers ([codabox.com](https://codabox.com/en/)).
The customer of CodaBox is the accounting firm, not the SME: the API docs call the firm a "fiduciary" and the SME a
"client" of that fiduciary ([lexicon](https://doc.codabox.com/apiv2/index.html#lexicon)).

## Why there is no server here

The API is documented in public, but access is issued to software vendors, not to the accountant or the SME:

- Every request needs an `X-Software-Company` key. CodaBox issues it to a software company on request by email, for
  staging and for production separately ([X-Software-Company](https://doc.codabox.com/apiv2/index.html#x-software-company)).
- The production key comes only after a checklist: the integrator has retrieved credentials from a token, can run the
  whole get-documents flow (pod-client, feed, redownload feed, download in each format, feed offset update), has given
  CodaBox an application demo and has declared the number of fetch rounds per day; after the production key arrives,
  a smoke test on production follows
  ([checklist](https://doc.codabox.com/apiv2/index.html#checklist-get-documents)).
- A user's credentials are bound to one software. A call with another software's key is refused with HTTP 403 "The
  software can not be found, is not active or is not the one registered for this user"
  ([errors](https://doc.codabox.com/apiv2/index.html#errors)).
- The document feed is a queue that is consumed once. Marking an entry as downloaded removes it for good, and entries
  must be processed in order ([update the feed_offset](https://doc.codabox.com/apiv2/index.html#update-the-feed_offset)).
  A second reader next to the firm's bookkeeping package would compete for the same documents. Whether one fiduciary
  can hold two separate feeds for two softwares: **unverified**.

The realistic route for an agent: read the CODA and SODA data where CodaBox already delivered it, which is the firm's
accounting package (for example [Yuki](../packages/yuki), [Exact Online](exact-online.md), [Silverfin](silverfin.md),
[Odoo](odoo.md)). For live bank data without an accountant in between, use [Ponto](ponto.md). A software vendor that
wants a direct integration writes to api@codabox.com with company name, software name and the feature it wants
([support](https://doc.codabox.com/apiv2/index.html#support)).

## Official docs

- Landing page: [doc.codabox.com](https://doc.codabox.com/) (JavaScript-rendered; it links the three APIs below)
- CodaBox API v2 (CODA, SODA, invoices, mandates): [doc.codabox.com/apiv2](https://doc.codabox.com/apiv2/index.html).
  Version 1 was deprecated on 1 January 2017.
- CodaBox E-Invoicing (Peppol sending and receiving): the landing page links to
  `documentation.ibanity.com/einvoicing/getting-started`, but in December 2026 that address redirects to
  documentation.isabel.eu and returns 404. Where the e-invoicing API is documented now is **unverified**.
- CodaBox Connect is documented on the Wolters Kluwer API portal:
  [api.wolterskluwer.com](https://api.wolterskluwer.com/apiproducts/codabox-connect/services/general). The portal is
  JavaScript-rendered and could not be read; what Connect offers and who can get access is **unverified**.

## Auth

Base URLs: production `https://api.codabox.com/v2/`, staging `https://sandbox-api.codabox.com/v2/`
([API urls](https://doc.codabox.com/apiv2/index.html#api-urls)). Three parties are involved
([authentication](https://doc.codabox.com/apiv2/index.html#authentication)):

1. The software vendor holds the `X-Software-Company` key and sends it as a header on every call.
2. The fiduciary (or its client) receives a one-time TOKEN from CodaBox. For accounting software the accountant asks
   CodaBox support for it and support hands it over manually; the resulting credentials give access to the documents
   of all the firm's clients ([accounting softwares](https://doc.codabox.com/apiv2/index.html#accounting-softwares)).
   For tests on staging, a fiduciary token with dummy clients and documents can be requested at api@codabox.com. Software with the right
   permission (software for the firm's client) can trigger a token by client VAT number with
   `POST /request-access-token/get-document-software/` and body `{"vat": "BE0123456789"}`. It needs no Basic auth,
   answers 201 with the VAT number and an obfuscated e-mail address, and the token is mailed to the client. Invoicing
   software uses `POST /request-access-token/invoicing-software/` instead
   ([request an access token](https://doc.codabox.com/apiv2/index.html#request-an-access-token-for-a-given-client)).
3. The software exchanges the token once with `GET /get-credentials/<TOKEN>/` and gets `{"username", "password"}`.
   It must store them: the call works one time per token, and a lost password means a new token
   ([credentials](https://doc.codabox.com/apiv2/index.html#credentials)).

After that every call uses HTTP Basic auth with those credentials plus the `X-Software-Company` header. Errors come
back as `{"detail": "..."}` with 401 or 403 (validation errors on 400 carry the field name as key instead), and the
docs also list 404 and 5xx ([errors](https://doc.codabox.com/apiv2/index.html#errors)).

## MCP servers

No official or community MCP server found (web search, December 2026).

## Data model in plain words

All from [the v2 docs](https://doc.codabox.com/apiv2/index.html#data-model).

- **Fiduciary**: the accounting firm. `GET /fiduciaries/`, `GET /fiduciaries/<id>/`.
- **Client**: a company served by the firm, with name, enterprise number, `client_code` (the firm's own reference) and
  bank accounts. `GET /clients/`, `GET /clients/<id>/`, and a lighter paged search at `GET /search/clients/`.
- **Bank account**: IBAN, BIC (`bank_id`), type (`current` or `savings`) and state: `draft`, `pending`, `testing`,
  `active`, `problem`, `blocked`, `archived`. Only `active` means CODA files are arriving.
- **Bank** and **social welfare office**: the banks and payroll secretariats CodaBox supports. `GET /banks/`,
  `GET /social-welfare-offices/`.
- **Mandates**: the client's signed permission that lets the bank (CODA mandate) or the payroll secretariat (social
  mandate) send files to CodaBox. `GET /search/coda-mandates/`, `GET /search/social-mandates/`
  ([search endpoints](https://doc.codabox.com/apiv2/index.html#search-endpoints)). These are read endpoints; ordering a
  new mandate is a separate, permission-bound write.
- **Pod-client**: the delivery point that belongs to the credentials. `GET /delivery/pod-client/` returns the allowed
  formats per document type and one **feed client** per client of the firm.
- **Feed**: `GET /delivery/feed/<feed_client_id>/` lists the documents not yet collected for that client. Each entry
  has a `feed_index` (UUID), a `document_model` (`coda`, `soda`, `purchase_invoice`, `sales_invoice`) and metadata.
  CODA metadata: IBAN, bank, currency, statement numbers, `new_balance_date`, `movement_count`. SODA metadata: VAT
  number, payroll secretariat, `accounting_period` (yyyymm), creation date. Invoice metadata: reference, date, due
  date, amount, currency, supplier, payment reference.
- **Download**: `GET /delivery/download/<feed_index>/<format>/` with format `cod`, `xml` or `pdf`, depending on the
  allowed formats; a format that is not allowed gives 403
  ([download](https://doc.codabox.com/apiv2/index.html#download-a-document-in-a-given-format)).
- **Feed offset**: `PUT /delivery/feed/<feed_client_id>/` with `{"feed_offset": "<feed_index>"}` marks everything up
  to that entry as collected.
- **Redownload feed**: `GET /delivery/redownload-feed/<id>/` holds documents already collected that CodaBox support
  put back, usually after a firm lost a file; the same document can appear more than once. Files come from
  `GET /delivery/redownload/<feed_index>/<format>/` and the offset moves with `PUT /delivery/redownload-feed/<id>/`.
  On staging this feed gets one random document a day.
- **Sales invoice upload**: `POST /ubl/sales-invoice/upload/` (multipart field `file`, `.xml`, UTF-8, UBL.BE or Peppol
  BIS 3, 1 MB at most) sends a client's sales invoice to its accountant. Peppol BIS 2 formats have not been accepted
  since January 2021. This writes data.

## Belgian specifics

- **CODA** is the Belgian coded bank statement format defined by Febelfin. That a `.cod` file is fixed-width text with one file per account
  per banking day is **unverified** here. The docs refer to the Febelfin specification for details such as the extension zone
  ([feed_entry metadata](https://doc.codabox.com/apiv2/index.html#coda)). CodaBox does not parse it into JSON; the
  API hands over the file.
- **SODA** is the XML file with payroll journal entries from a payroll secretariat (the docs name Acerta, ADMB, Group S
  and Securex). Its metadata carries the employer's VAT number and one `accounting_period`
  ([soda](https://doc.codabox.com/apiv2/index.html#soda)).
- Enterprise and VAT numbers are written `BE` plus ten digits (`BE0840559537`) everywhere in this API. See
  [belgium.md](belgium.md) for the checksum.
- For ING, an account with an `extension_zone` counts as a separate account for balances and statement numbering.
- The XML format of a CODA file ("CODAPlus") holds incoming payments only and is reserved for invoicing software.
- Purchase and sales invoices arrive as UBL (Peppol BIS 3 or UBL.BE). A purchase invoice with `source_format: pdf`
  has no XML; asking for it returns 404.

## Rate limits

No numeric limit is published. The integrator must tell CodaBox how many fetch rounds per day the software will do
before production access ([checklist](https://doc.codabox.com/apiv2/index.html#checklist-get-documents)). The
pod-client has a `fetch_delay` field that the docs mark "Not applicable". Search endpoints page with `limit` and
`offset`: 50 items per page by default, 150 at most, and the response carries `count`, `next`, `previous` and
`results`.

## Gotchas

- Every URL must end with `/`. Without it the API redirects, and a POST or PUT can turn into a GET or a 401
  ([notes](https://doc.codabox.com/apiv2/index.html#notes)).
- Updating the feed offset cannot be undone. After it, that document and all earlier ones can no longer be downloaded
  from the feed. Save the files first, then move the offset, one entry at a time and in feed order.
- The feed only shows what has not been collected yet. It is not an archive: there is no way to list last year's
  statements through this API. History lives in the accounting package.
- Many fields on client and fiduciary are deprecated and return placeholders such as `"no email"` or `"NA"`. Trust
  `id`, `client_code`, `legal_entity.name`, `legal_entity.enterprise_num` and `bank_accounts`.
- Search filters are case-sensitive exact matches by default. `__icontains` matches part of the value without case;
  `__startswith` and `__endswith` match the start or end but stay case-sensitive. The `search` key matches name,
  client code and enterprise number without case. Date fields take `__year`, `__month`, `__day`, `__gte`, `__lte`,
  `__gt` and `__lt`.
- Which documents appear depends on what the firm has contracted with CodaBox for that client.
- The docs advise checking each downloaded file against the `Content-Length` header before moving the offset.
- Expense notes were deprecated in December 2020; the pod-client still shows an empty `expense` format list.

## Good first questions

These are for an agent on a system that already receives CodaBox files, or for a vendor with its own key.

- "Which clients have a bank account whose CODA mandate is not active yet?"
- "For which clients did no CODA file arrive this week?"
- "Which payroll periods are missing a SODA file for this client?"
- "Which purchase invoices arrived as PDF only and need manual entry?"
