# Flexmail for agents

What an AI agent should know before using the `flexmail_*` tools. The server is read-only unless the operator set
`FLEXMAIL_ALLOW_WRITE=1`. Do not ask the user to turn writing on to answer a read question.

## The data model in plain words

* **Account**: one Flexmail customer. The server is bound to one account through its account ID and a personal access
  token. `flexmail_get_account` shows the user behind the token and the account's contact languages.
* **Contact**: one person on the mailing list. A contact has a numeric `id`, an `email` (unique in the account, and
  it cannot be changed through the API), `first_name`, `name` (the last name), a `language`, `custom_fields` and
  `open_tracking_consent` (`yes`, `no`, or `not_set` when the person was never asked).
* **Custom fields**: extra contact fields the account defined itself. Each has a type (`free_text`, `numeric`, `date`
  or `multiple_choice`), a human-readable `name` and a `placeholder`. In a contact's `custom_fields` the **placeholder**
  is the key, not the name. Multiple choice fields store option **values**, not option names. Read
  `flexmail_list_custom_fields` before interpreting or writing custom field values.
* **Interest**: a topic contacts subscribe to, such as a newsletter or a product line. It has a UUID `id`, an internal
  `name`, a `visibility` (`public`: contacts can see and choose it; `private`: internal only), and a public `label`
  and `description` that can be translated per contact language.
* **Interest subscription**: the link between one contact and one interest. `flexmail_get_contact` lists them.
  `flexmail_list_contacts` with `interest_id` lists the contacts actively subscribed to one interest.
* **Preferences** and **interest labels**: the older model that interests replaced. Flexmail marks these endpoints as
  deprecated. Use `flexmail_list_preferences` only when an account has no interests.
* **Source**: where a contact came from (a form, an import, an integration). Every contact has at least one source,
  and a source id is required to create or import contacts.
* **Segment**: a saved selection of contacts. `flexmail_list_segments` gives each segment's name, number of contacts,
  parent segment and the date a campaign was last sent to it. The API does not list the contacts in a segment and
  does not expose the rules that define it.
* **Opt-in form**: the settings for a double opt-in: which fields are asked, which confirmation email is sent (subject,
  sender, reply-to) and which interests (at most 5) a confirmed contact is subscribed to.
* **Opt-in**: one pending subscription request. Flexmail emails a confirmation link; the contact is created only when
  the person confirms within 24 hours. Pending opt-ins cannot be listed through the API.
* **Webhook**: an HTTPS URL that Flexmail calls when an event happens (for example `contact.created`). Flexmail
  disables a webhook after 10 delivery attempts without a `2xx` answer, or at once when the receiver answers `3xx`. A
  disabled webhook cannot be re-enabled: delete it and create it again (Flexmail removes it itself after 30 days).
* **Contact import**: a bulk job that creates or updates many contacts, matched on email address. It runs in the
  background, one at a time per account.

## What the API cannot do

Flexmail states that its REST API is for contact management only. There are no campaigns, email messages, sends,
opens, clicks, bounces or other statistics. If the user asks "how did last week's newsletter perform", say that this
server cannot see it and point them to the Flexmail application. The only campaign-related fact available is
`last_campaign_date` on a segment. The API also offers no way to delete a contact or to see whether a contact is
unsubscribed or blacklisted.

## Belgian specifics

* **Languages.** Belgian accounts usually mail in Dutch and French, sometimes German and English. Every contact has
  exactly one `language`, and it must be one of the account's configured contact languages
  (`flexmail_get_account`). Do not guess a language from a name or a postal code; ask, or leave the existing value.
  Interest labels and descriptions exist per language (`flexmail_get_interest_translations`), so check that both the
  `nl` and `fr` texts are filled in when the user asks whether an interest is ready.
* **Language codes** are two letters. Flexmail's list uses `se` for Swedish, not the ISO code `sv`.
* **Consent (GDPR).** Marketing email needs the person's consent. `flexmail_create_contact` and
  `flexmail_import_contacts` add people without a confirmation email, so use them only for people who already agreed
  (customers who ticked a box, an existing list with proof of consent). For anyone else use `flexmail_submit_opt_in`,
  which lets the person confirm by email. An unsubscribed contact or a blacklisted address can only come back through
  an opt-in.
* **Open tracking consent.** Flexmail keeps per contact whether the person agreed to have email opens tracked.
  `flexmail_create_contact`, `flexmail_submit_opt_in` and `flexmail_import_contacts` accept `open_tracking_consent`
  (`yes` or `no`); pass it only when the person actually answered. Only the contact can turn a `no` back into `yes`,
  and an import never does. Changing the consent of an existing contact is not wrapped by this server.
* **Company data.** Flexmail has no built-in fields for a VAT number or an enterprise number (KBO/BCE). If an account
  stores them, they are custom fields; look for them in `flexmail_list_custom_fields` and treat the values as text.
* Timestamps are ISO 8601 with an offset, for example `2023-07-06T20:20:39+00:00`. Convert to Belgian time
  (Europe/Brussels) before showing them to the user.

## Limits

* **60 requests per minute** per account, client IP address and endpoint. Above that Flexmail answers `429` until the
  next cycle.
* A **monthly request limit** set by the account's plan, shared with Flexmail's SOAP services. When it is reached,
  every request answers `429` until the next cycle.
* Pages hold at most **500** items (`limit`), 25 by default. Use `offset` for the next page. Collections that are
  paged return `total`, so `limit: 1` is enough to count.
* `flexmail_get_account` costs 2 requests. `flexmail_get_contact` costs 1 request plus 1 per included relation
  (3 by default). `flexmail_import_contacts` costs 3.
* Do not page through the whole contact list to answer a question about one person or one interest. Filter instead.

## Gotchas

* Contact ids, source ids, opt-in form ids and preference ids are **numbers**. Interest ids, segment ids, custom
  field ids, webhook ids and import ids are **UUIDs**.
* `flexmail_list_contacts` can filter on one interest only. The email filter lives in `flexmail_get_contact`.
  Flexmail does not allow combining the two.
* The contact list has no filter on name, language, custom field, segment or date. To find people by anything other
  than email or interest you have to page, which is expensive; tell the user before doing it on a large list.
* `flexmail_get_contact` with an unknown email returns `found: false`. That means "not a contact now". It does not
  tell you whether the person was a contact before or is blacklisted.
* A `403` can mean three things: the token lacks permission, the resource is not in the account's plan, or (when
  subscribing to an interest) the contact unsubscribed from that interest themselves. Read Flexmail's message.
* `flexmail_get_interest_translations` answers `404` on an account with a single contact language. That is expected.
* `flexmail_create_contact` answers `409` when the email already exists. Look the contact up and use
  `flexmail_update_contact` instead.
* `flexmail_unsubscribe_contact` cannot be undone through the API. Confirm with the user first.
* `flexmail_submit_opt_in` makes Flexmail send an email to a real person. Confirm the address and the form with the
  user first. It answers `409` when the address is already a contact or already has a pending opt-in.
* `flexmail_import_contacts` returns before the import is done. Poll `flexmail_get_contact_import` (not more than a
  few times a minute) until the status is `completed`, `rejected` or `failed`. Only one import runs at a time.
* An unknown custom field placeholder in a write makes Flexmail reject the whole request with `400`.
* Interest names cannot contain a comma and are at most 50 characters; labels 50, descriptions 100.
* Webhook targets must be public HTTPS URLs on port 443, and Flexmail verifies the receiver when the webhook is
  created. A webhook sends contact data outside the account, so confirm the URL with the user.

## Good first questions

1. "Is the connection working, and which languages do we mail in?" → `flexmail_get_account`
2. "Is jan@example.be on our list, and what is he subscribed to?" → `flexmail_get_contact` with `email`
3. "How many contacts do we have?" → `flexmail_list_contacts` with `limit: 1`, read `total`
4. "Which interests do we have and how many people follow each?" → `flexmail_list_interests`, then
   `flexmail_list_contacts` with `interest_id` and `limit: 1` per interest (mind the 60 per minute limit)
5. "How big is each segment and when did we last mail it?" → `flexmail_list_segments`
6. "Which extra fields do we keep on contacts?" → `flexmail_list_custom_fields`
7. "What does our newsletter sign-up form ask, and who is the sender of the confirmation email?" →
   `flexmail_list_opt_in_forms`, then `flexmail_get_opt_in_form`
8. "Which systems get notified when a contact changes?" → `flexmail_list_webhooks`
9. With writing on: "Add this customer to the newsletter in French." → `flexmail_list_sources`,
   `flexmail_list_interests`, then `flexmail_create_contact` (with consent) or `flexmail_submit_opt_in`, then
   `flexmail_add_contact_interest`
