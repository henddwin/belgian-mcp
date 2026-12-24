# ClearFacts: what an agent should know

ClearFacts is a Belgian pre-accounting platform. An accounting firm runs it under its own name and gives every client
company a place to deliver purchase invoices, sales invoices and other documents. The firm's staff then process those
documents into the accounting software. The API is GraphQL and small. Documentation: <https://developer.clearfacts.be/>.
Schema reference: <https://assets-prod.cdn.clearfacts.be/doc/index.html>.

## What this server can and cannot answer

It can answer: which companies do I have access to, who is my accountant and my account manager, to which email
address do I send purchase invoices, which journals and customers does this company have, which archive categories
exist, how many documents were processed per month, and what is the state of the document I just uploaded.

It cannot answer: which invoices are open, what did supplier X invoice, what is my VAT balance, show me last month's
documents. The API has no list or search of documents, no amounts, no suppliers and no bookings. The documentation
says so directly: "We don't provide a way to request a list of documents on Clearfacts". When a user asks for those,
say that ClearFacts does not expose them and point to the accounting package behind it (see the other servers and
guides in this repo, for example Yuki, Exact Online or Silverfin).

## The data model in plain words

- **Accountant**: the accounting firm that runs this ClearFacts platform. One per token. Has a name, a company
  number, a platform name, a default email and an address.
- **Administration**: one client company of the firm. This is the central object. It is identified by its
  **company number**, not by an internal id. It has a name, a legal form (`legal_form`, for example BV or VZW), a
  flag for VAT liability, a language, an address, an **account manager** (the email of the staff member responsible)
  and **delivery emails**.
- **Delivery emails**: addresses that put a mailed document into the inbox of the administration, one or more per
  document type (`purchase`, `sale`, `various`). There is often a Dutch and a French address for the same type
  (`aankoop-...` and `achat-...`).
- **Journal** (dagboek, journal): a book in which invoices are numbered. Has an id such as `CFAK`, a type
  (`PURCHASE`, `SALE` or `VARIOUS`), a credit-note flag, a default flag and the last document number used.
- **Customer** (`BusinessPartner`): a customer of the administration, with an id, a name, a company number and
  contact details. There is no supplier list in the API.
- **Document**: the result of an uploaded file. It has a date, a comment and a file (uuid, name, page count, tags).
  An invoice document also has a type (`PURCHASE`, `SALE`, `VARIOUS`) and a payment state (`PAID` or `UNPAID`).
  A document can only be read by its id, and the only way to learn an id is the answer of an upload.
- **Archive**: documents that are not invoices. The **various** archive holds yearly documents; the **permanent**
  archive holds documents that stay valid, such as a rental contract or the articles of association. Each archive has
  its own **categories**, and an archive upload needs a category id of the same archive.
- **Associate**: a staff member of the accounting firm with a login. Type `ADMIN` (full access, including
  management), `ASSOCIATE` (what the admins configured) or `SUPPORT` (very limited). Associates can belong to
  **associate groups** (teams).
- **Company statistics**: a count per administration per month. Type `processing` counts documents processed through
  ClearFacts into the accounting software. Type `AIR` counts invoices recognised by automatic invoice recognition.
  Periods come back as `MM/YYYY`, for example `01/2025`.

## Who is asking

The token acts for one ClearFacts user, and that user is either a client or a staff member of the firm.

- A **client** (SME owner, their bookkeeper) usually sees one or a few administrations. Associates and statistics
  will normally be refused.
- A **staff member of the accounting firm** sees many administrations (hundreds is normal), and can use the associate
  and statistics tools if the token has those scopes.

Call `clearfacts_get_current_user` and `clearfacts_list_administrations` first to learn which case you are in.

## Belgian specifics

- **Company number**: the 10-digit enterprise number from the KBO/BCE register, for example `0123456789`. For a
  VAT-liable company the VAT number is the same digits with `BE` in front (`BE0123456789`). ClearFacts calls both the
  "company number". The tools return `company_number` as stored and `vat_number` with the country prefix.
- **Which form to pass**: the tools remove spaces, dots and dashes, so `BE 0123.456.789` works as input. Pass the
  `company_number` exactly as `clearfacts_list_administrations` returned it. The documentation shows both the bare
  and the prefixed form and does not say whether every query accepts both (unverified), so if a lookup returns
  nothing, retry once with the other form before telling the user the company does not exist.
- **`company_number_type`**: `registered` means the number exists in the register, `unregistered` means it has a
  valid format but is not found. Mention an `unregistered` number to the user, because it often is a typing error.
- **Not VAT liable** (`vat_liable: false`): for example some non-profits (VZW/ASBL), doctors or small enterprises
  under the exemption scheme. Their company number is still the enterprise number.
- **Languages**: `nl_BE`, `fr_BE`, `en_BE`, `de_BE`. Archive category names are returned in Dutch whatever the
  language of the user. Translate them for a French-speaking user, but keep the id.
- **E-invoices**: since 1 January 2026 invoices between Belgian VAT-registered businesses are structured e-invoices
  over Peppol ([FPS Finance](https://einvoice.belgium.be)). `clearfacts_upload_document` accepts an XML file in
  Peppol BIS Billing 3, in the Belgian UBL.BE variant or in the older E-FFF format, next to PDF and JPEG. Upload the
  XML when the user has it; do not convert it to PDF.
- **Fiscal year**: statistics are per calendar month. A company whose fiscal year does not follow the calendar year
  needs its own start and end dates.

## Uploads (only with `CLEARFACTS_ALLOW_WRITE=1`)

- An upload delivers a document to the accounting firm (inbox) or shows it to the client (archive). The API cannot
  withdraw it. Always confirm three things with the user first: the administration (name and number), the file, and
  the type (`PURCHASE`, `SALE`, `VARIOUS`) or the archive and category.
- A purchase invoice uploaded as `SALE` lands in the wrong flow, and the accountant has to fix it by hand. When the
  type is not obvious from the document, ask.
- Accepted files are PDF, JPEG and XML. Other formats (PNG, Word, Excel) are refused before anything is sent.
- Uploads are never retried. If an upload returns an error, do not repeat it blindly: a timeout can mean the file did
  arrive. Tell the user and let them check the inbox.
- Keep the returned `document_id`. It is the only handle to read the document later with `clearfacts_get_document`.
- In local (stdio) mode pass `file_path`. In remote (HTTP) mode pass `content_base64` and `file_name`.
- `journal_id` is optional. Leave it out unless the user names a journal; then take the id from
  `clearfacts_list_journals` and check that its type matches the upload.

## Associates (only with `CLEARFACTS_ALLOW_WRITE=1`, accounting-firm admins)

- `clearfacts_add_associate` creates a login and, by default, makes ClearFacts send an activation email to that
  person. That is a message to a third party, so confirm name, email address and role first.
- The API returns a generated password once at creation. This server does not request it, so it never enters the
  conversation. Keep `send_activation_mail` on, otherwise the new person has no way in.
- In `clearfacts_edit_associate`, passing `type` overwrites the roles and passing `group_ids` replaces all groups.
  Read the current record with `clearfacts_list_associates` first and send the complete new group list.
- Setting `active` to false blocks a login. There is no delete.

## Rate limits and paging

- ClearFacts documents no rate limit. The server retries queries on HTTP 429 and 5xx with a backoff. Keep the number
  of calls modest anyway: the list of administrations is cached for five minutes, so repeated searches cost nothing.
- Customers come 100 per request. `clearfacts_list_customers` pages by itself up to `limit`, and says `truncated`
  when more exist.
- `clearfacts_get_company_statistics` with type `processing` and no company number can cover many administrations.
  Pass `company_number` when the question is about one company. `offset` pages through the rest; the page size is
  not documented (unverified).

## Gotchas

- Errors usually arrive as HTTP 200 with a GraphQL error, so "failed (200)" in an error message is normal. Read the
  text after it.
- "User is not authenticated" or "The resource owner or authorization server denied the request" means the token is
  missing, revoked or expired. In OpenID Connect mode the server refreshes once by itself before it reports this. With a personal access token the user
  creates a new one. With OpenID Connect the user runs the login again.
- A permission or scope error means the token was created without the scope that tool needs. The README has the
  scope table. Scopes of a personal access token can be changed in ClearFacts under profile > Integrations.
- An empty result is not an error. An administration without customers returns an empty list.
- A token sees only what its user sees. "Not found" for a company number often means "not visible to this user".
- OpenID Connect refresh tokens last 30 days and rotate at every refresh. A server that sits unused for a month has
  to be logged in again. ClearFacts keeps at most 35 live tokens per user, application and scope set, so logging in
  over and over eventually revokes the oldest connection.
- Do not ask the user to enable write tools to answer a read question.

## Good first questions

- "Which companies can I see in ClearFacts, and who is the account manager for each?"
- "To which email address do I send the purchase invoices of Bakkerij De Smet?"
- "Which journals does company 0123.456.789 have, and what was the last sales invoice number?"
- "Is Acme Corporation already a customer of this administration?"
- "How many documents did we process per month this year, per client? Who delivered nothing in the last quarter?"
- "What share of invoices was recognised automatically this year?" (type `AIR` next to type `processing`)
- "Which archive categories can I file a rental contract under?"
- With writes on: "Upload this PDF as a purchase invoice for my company" and afterwards "Has that invoice been paid?"
