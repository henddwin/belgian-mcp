# Resengo

Checked on 24 December 2026 against the Resengo partner portal linked below.

## What it is

Belgian online reservation platform for restaurants and leisure venues. Zenchef acquired Resengo at the end of 2023
([Resengo partner portal](https://resengo-api.developer.azure-api.net/)). The Resengo sites now redirect to Zenchef:
`www.resengo.com` goes to `explore.zenchef.com`, `pro.resengo.com` to `www.zenchef.com`, and the old help centre
`community.resengo.com` to `help.zenchef.com` (checked 24 December 2026). For a restaurant that has moved to Zenchef,
see [zenchef.md](zenchef.md).

## Why there is no server in this library

The Resengo API is closed. The partner portal says: since the acquisition by Zenchef, Resengo has "decided not to
onboard any new partners on the Resengo API" and only supports existing partnerships
([Resengo partner portal](https://resengo-api.developer.azure-api.net/)). Even before that, access was for certified
partners whose subscription request Resengo reviewed by hand
([Get started](https://resengo-api.developer.azure-api.net/get-started)). A customer cannot get access themselves, so
there is nothing to build on.

## Official docs

- Partner portal: [resengo-api.developer.azure-api.net](https://resengo-api.developer.azure-api.net/)
- [Get started](https://resengo-api.developer.azure-api.net/get-started)
- API details pages (sign-in needed to subscribe): [api-details](https://resengo-api.developer.azure-api.net/api-details#api=partner)
  and [partner.resengo.com/api-details](https://partner.resengo.com/api-details). Their content was not read for this
  guide (**unverified**).
- Contact: `partners@resengo.com` ([partner portal](https://resengo-api.developer.azure-api.net/)).

## MCP server

No official Resengo MCP server was found: the official MCP registry returns nothing for "resengo"
([registry search](https://registry.modelcontextprotocol.io/v0/servers?search=resengo), 24 December 2026), and given
that the API is closed to new partners an official server is unlikely. No community MCP server was found on GitHub
(24 December 2026). A wider web search could not be completed on 24 December 2026: **unverified** beyond the registry
and GitHub.

## Auth (existing partners only)

From [Get started](https://resengo-api.developer.azure-api.net/get-started):

1. A partner account is created in the portal (first name "Partner", last name the company name).
2. The partner subscribes to a Resengo product; Resengo reviews the request and mails when it is approved. At most
   one subscription per product.
3. Every REST request sends the subscription key in a `subscription-key` header. An `environment` header selects
   `dev` or `acc`; `prd` is the default.
4. Company-specific calls need a **company token**, fetched from the `/partner/{companyKey}` endpoint; the
   `companyKey` comes from the Connect/Companies endpoint. A token's rights can differ per company.
5. Demo accounts are requested at `partners@resengo.com`.

The base URL, the full paths and the response shapes are not on a public page (**unverified**).

## Data model in plain words

Not documented publicly. Third-party Go clients (for example `omniboost/go-resengo` on GitHub) name event
reservations and persons, but they are not official and this guide does not rely on them (**unverified**).

## Belgian specifics

- Resengo was widely used by Belgian restaurants. Many of them are being moved to Zenchef; ask the restaurant which
  system holds its bookings today before looking for an API.
- Reservation and guest data is personal data under the GDPR.

## Rate limits

Each product in the portal carries its own usage quota ([partner portal](https://resengo-api.developer.azure-api.net/));
the numbers are not public (**unverified**).

## Gotchas

- A new integration cannot start on Resengo. Build on the Zenchef API instead ([zenchef.md](zenchef.md)).
- Existing integrations (POS, staff planning, channel managers) were built by partners; ask the partner whether
  theirs keeps working after the move to Zenchef.

## Good first questions

- "Is this restaurant still on Resengo, or already on Zenchef?"
- "Which existing integration (POS, staff planning) still uses the Resengo API, and does it keep working?"
