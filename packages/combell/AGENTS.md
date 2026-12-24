# Combell for agents

What an AI agent should know before using the `combell_*` tools. By default everything is read-only. When the
operator set `COMBELL_ALLOW_WRITE=1`, eight more tools exist whose description starts with "Writes:". Do not ask
the user to turn writes on to answer a read question.

## The data model in plain words

Combell is a Belgian hosting provider. The API is its reseller API: one key sees everything in one reseller
account, which usually means the domains, websites and mailboxes of many end customers.

* **Service pack**: a package type, for example a Linux hosting package with a domain name, some mailboxes and
  some databases. It also sets the size limits. `combell_list_servicepacks` gives id and name.
* **Account**: one sold instance of a service pack, usually for one customer and one domain. Its `identifier` is
  normally the domain name. `combell_list_accounts` lists them; `combell_get_account` shows the service pack and
  addons. An account id is a number and is not the same as a domain name.
* **Asset**: one manageable thing inside an account: a domain name, a Linux or Windows hosting, a DNS zone, a
  mailbox or a MySQL database. Most tools address an asset by its **domain name**, not by account id.
* **Domain name**: the registration itself, with an expiration date, a renewal flag (`will_renew`), name servers
  and a registrant. `combell_list_domains` is the overview; `combell_get_domain` has the registrant and name
  servers.
* **DNS zone**: the records of a domain on Combell's name servers. Each record has an `id`, a `type` (A, AAAA,
  CAA, CNAME, MX, TXT, SRV, ALIAS or TLSA), a `record_name` (the host part; empty or `@` is the domain itself), a
  `content` and a `ttl` in seconds. MX and SRV have a `priority`. SRV records use `service`, `protocol`, `target`,
  `port` and `weight` instead of `record_name` and `content`.
* **Linux hosting / Windows hosting**: the web space of a domain. A hosting has one or more **sites**; on Linux a
  site has host headers (the host names it answers to) and flags for SSL, HTTPS redirect and HTTP/2; on Windows a
  site has bindings and the hosting has an application pool. Sizes are in MB.
* **Mail zone**: how mail for a domain is routed: aliases (an address that forwards to other addresses), catch-all
  addresses, the anti-spam type and extra SMTP domains. **Mailboxes** are separate and are listed per domain.
* **MySQL database**: has a name (Combell adds a prefix when it creates one), a host name, a size limit and users
  with `read_only` or `read_and_write` rights.
* **SSL certificate**: a paid certificate bought through Combell, identified by its SHA-1 fingerprint. Free
  Let's Encrypt certificates on a hosting are not in this list; for those look at `ssl_enabled` on the sites of
  `combell_get_linux_hosting`.
* **Provisioning job**: Combell creates accounts, databases and similar in the background. The request returns a
  job; `combell_get_provisioning_job` tells whether it is ongoing, finished, failed or cancelled.

## Belgian specifics

* **`.be` domains**: the registry is DNS Belgium and Combell acts as the registrar. The API does not return a
  transfer code and has no field for a registry lock.
* **Registrant and enterprise number**: when the registrant is a company, `registrant.company_name` is filled and
  `registrant.enterprise_number` holds the KBO/BCE number in the form `BE0123456789` (the VAT number format without
  dots). Keep it as text. An empty `company_name` means the registrant is a private person, so the registrant block
  is personal data under GDPR: do not copy it into other systems or share it without a reason.
* **Phone format** in registrant data is `+32.12345678` (country code, a dot, the number).
* **Language**: `registrant.language_code` is `nl`, `fr`, `en` or `de`. Belgian customers are often Dutch- or
  French-speaking, so write auto-reply texts in the language the user asks for and do not assume.
* **Mail and invoices**: since 2026 Belgian companies send structured invoices to each other over Peppol, but
  order confirmations, reminders and most customer contact still go by e-mail. A wrong MX, SPF or DKIM record
  therefore stops business mail. Treat MX records and the TXT records for SPF (`v=spf1 ...`), DKIM
  (`<selector>._domainkey`) and DMARC (`_dmarc`) as critical.
* Times from the API are ISO 8601. Belgium is on Central European Time (UTC+1, UTC+2 in summer); say which day
  you mean when an expiry is close.

## Rate limits and caching

* Combell limits the number of requests per interval and does not publish the number. Every answer carries
  `X-RateLimit-Limit`, `X-RateLimit-Usage`, `X-RateLimit-Remaining` and `X-RateLimit-Reset` headers. When the
  limit is reached Combell answers HTTP 429; the tool then returns an error with the number of seconds to wait.
  Wait that long. Do not call again at once.
* Combell's fair use policy says all requests are logged and intentional abuse can lead to the key being revoked.
* Identical GET requests are cached for `COMBELL_CACHE_SECONDS` (default 60). Filters such as `contains`,
  `expiringWithinDays`, `willRenew`, `type` and `recordName` are applied locally, so changing them costs nothing.
* `combell_list_domains`, `combell_list_ssl_certificates` and `combell_list_dns_records` read the whole collection
  (100 per request) and then filter. The other list tools return one page; use `skip` and `take` and read
  `paging.totalResults`.
* Prefer one list call over a detail call per item. Do not loop over every domain to fetch its DNS zone unless the
  user asked for exactly that.

## Gotchas

* **The key sees every customer of the reseller.** Check that a domain belongs to the customer the user is asking
  about before you report or change anything.
* **IP whitelist.** Combell only accepts calls from whitelisted IP addresses. `ip_address_not_whitelisted` is a
  setup problem for the operator, not something to retry.
* **DNS may be hosted elsewhere.** A domain registered at Combell can use other name servers (Cloudflare, for
  example). Then `combell_list_dns_records` shows records that are not in use, or fails. Compare
  `name_servers` from `combell_get_domain` first when DNS answers look wrong.
* **Mailboxes are per domain.** `combell_list_mailboxes` needs a domain name; there is no account-wide list.
  A domain whose mail runs at Microsoft 365 or Google Workspace has MX records pointing there and no Combell
  mailboxes.
* **`will_renew: null`** means Combell could not determine the renewal state at that moment. It does not mean
  "will not renew".
* **A domain that does not renew is lost after expiry**, and with it the website and all mail on it. Flag every
  domain with `will_renew: false` and a near expiry clearly.
* **Renewal can only be toggled** when `can_toggle_renew` is true, which Combell documents as: no unpaid invoices
  for the domain, the renewal does not start within one month, and the API user has the finance role.
* **Updating a DNS record** cannot change its type, and for SRV records not the service, target, protocol or
  port. Delete and create instead. DNS changes take up to the old TTL to be visible everywhere.
* **Database names** carry a prefix that Combell adds when it creates them. Pass them exactly as
  `combell_list_mysql_databases` shows them.
* **Domain names** must be plain ASCII. Write internationalised names in punycode (`xn--...`).
* **Provisioning jobs**: Combell asks not to retry provisioning until a job reports finished or cancelled. A
  failed job needs Combell support.
* **No invoices, no prices.** The API has no billing data. Questions about what a renewal costs belong in the
  Combell control panel.
* This server cannot register or transfer domains, order SSL certificates, create accounts, mailboxes or
  databases, set passwords or delete mailboxes, databases or hostings. Say so and point to the control panel.

## Before a write

1. Read the current state first (`combell_list_dns_records`, `combell_get_mailbox`, `combell_get_mail_zone`,
   `combell_get_domain`) and show the user what will change.
2. Ask for confirmation for every change. An auto-forward or alias sends mail to the given addresses, which can be
   outside the company. An auto-reply answers everyone who writes to the mailbox.
3. After the change, report what the tool returned. `combell_update_dns_record` and `combell_delete_dns_record`
   return the old record, which is what you need to undo the change.

## Good first questions

1. "Which domain names expire in the next 60 days, and will they renew?" → `combell_list_domains` with
   `expiringWithinDays: 60`
2. "Which domains are set to not renew?" → `combell_list_domains` with `willRenew: false`
3. "Who is the registrant of example.be and which name servers does it use?" → `combell_get_domain`
4. "Where does the mail of example.be go, and is there an SPF record?" → `combell_list_dns_records` with
   `type: "MX"`, then `type: "TXT"`
5. "Which mailboxes of example.be are almost full?" → `combell_list_mailboxes`
6. "Is jan@example.be forwarding its mail somewhere?" → `combell_get_mailbox`
7. "Which PHP version does example.be run and how full is the web space?" → `combell_get_linux_hosting`
8. "Which SSL certificates expire this quarter?" → `combell_list_ssl_certificates` with `expiringWithinDays: 90`
9. "Which package is customer X on?" → `combell_list_accounts` with `identifier`, then `combell_get_account`
10. "The site cannot reach its database." → `combell_get_linux_hosting` for the database names, then
    `combell_get_mysql_database` for the host name and whether the user is enabled
