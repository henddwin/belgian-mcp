# Zenchef

Checked on 24 December 2026 against the Zenchef help centre pages linked below. The help centre refuses automated
browsers (HTTP 403), so the articles were read through its public Zendesk article API
(`help.zenchef.com/api/v2/help_center/en-gb/articles/<id>.json`); open the links in a normal browser.

## What it is

Restaurant reservation and guest management software (ZenchefOS). Zenchef runs a Belgian Dutch site at
[zenchef.com/be-nl](https://www.zenchef.com/be-nl) (checked 24 December 2026). Zenchef took over the Belgian reservation platform Resengo at the end of 2023
([Resengo partner portal](https://resengo-api.developer.azure-api.net/)); resengo.com and pro.resengo.com now redirect
to zenchef.com (checked 24 December 2026). See [resengo.md](resengo.md) for the old Resengo API.

## Why there is no server in this library

The Zenchef API exists, but its documentation is not public and access is requested by mail
([Zenchef API article](https://help.zenchef.com/hc/en-gb/articles/27690768125597-Zenchef-API), last updated
16 December 2026):

- The API is included in the **Grow** plan.
- For an integration for one restaurant or a group, the restaurant itself sends a request for the API documentation
  (and, if wanted, a demo restaurant on the pre-production environment) to `help@zenchef.com`, ideally with its
  Zenchef `restaurantId` and the reason it wants the API.
- For an official partnership and integration, register via [zenchef.com/integrations](https://www.zenchef.com/integrations).
  That page only holds a partner form; it has no developer documentation or API link (checked 24 December 2026).

So endpoints, paths, base URLs and the auth scheme cannot be read on a public page, and this library does not build a
server on guesses. What would change this: Zenchef publishing the API reference.

## Official docs

- [Zenchef API](https://help.zenchef.com/hc/en-gb/articles/27690768125597-Zenchef-API): plan, how to get the
  documentation, usage rules and what is supported. This is the only public description of the API.
- Partner integrations: [Partners category](https://help.zenchef.com/hc/en-gb/categories/20065361909789-Partners) of
  the help centre (one article per partner, each with its own setup steps).
- No public developer portal was found: `docs.zenchef.com` and `developers.zenchef.com` did not answer and
  `api.zenchef.com` returned 404 (checked 24 December 2026).

## MCP server

No official Zenchef MCP server was found. The official MCP registry returns nothing for "zenchef"
([registry search](https://registry.modelcontextprotocol.io/v0/servers?search=zenchef), 24 December 2026) and the
Zenchef help centre has no article on MCP (search of help.zenchef.com for "MCP", 24 December 2026). No community MCP
server was found on GitHub. A wider web search for announcements could not be completed on 24 December 2026:
**unverified** beyond the registry, the help centre and GitHub.

Do not mistake these for an MCP server:

- **Your AI Connector** is a third-party partner: an AI messaging assistant that answers guests on WhatsApp,
  Instagram, Messenger, SMS and web chat and creates, changes and cancels reservations in Zenchef. It is switched on
  in Zenchef under Settings > Integrations > Partners, then linked with the Zenchef restaurant ID
  ([Your AI connector](https://help.zenchef.com/hc/en-gb/articles/30499052037149-Your-AI-connector)).
- **AI Concierge** is Zenchef's own voice assistant that answers the restaurant's phone
  ([AI Concierge overview](https://help.zenchef.com/hc/en-gb/articles/32270919614493-Zenchef-s-AI-Concierge-Overview-and-Setup));
  it is not an API for agents.

## What the API covers

From the support table in the [Zenchef API article](https://help.zenchef.com/hc/en-gb/articles/27690768125597-Zenchef-API):

| Area | Supported |
|---|---|
| Availability and opening hours | read |
| Reservations, with filters | read |
| Create and modify reservations, update status (for example cancel) | write |
| Sold experiences, gift vouchers, takeaway orders | read (overview) |
| Services: details and settings | read and write |
| Restaurant metadata and settings | read and write |
| Rooms and tables | read |
| Guest profiles | read, create and modify |
| Reviews | read, create replies |
| Webhooks on new or updated reservations | yes; installed, added, changed and deleted via API or set up in the Zenchef marketplace |
| Messages from or to guests | not supported |

Field names, enum values and the data model are in the documentation Zenchef sends on request and are not described
here.

## Auth

Not public. How a key or token is issued, and whether it is per restaurant, is in the documentation Zenchef sends on
request (**unverified** here).

## Rate limits and usage rules

From the [Zenchef API article](https://help.zenchef.com/hc/en-gb/articles/27690768125597-Zenchef-API):

- Calls that answer in less than one second: at most 100 per minute.
- Calls that take longer than one second must be sent one after the other, never in parallel.
- Use page sizes around 250 to 500 rather than many small pages.
- A slow full download of guests or bookings is fine during onboarding; after that, fetch only what changed since the
  last call.
- Zenchef monitors all calls and may shut down an integration on its own if it is misused.

## Belgian specifics

- Several restaurants under one account each have their own Zenchef restaurant ID
  ([Your AI connector](https://help.zenchef.com/hc/en-gb/articles/30499052037149-Your-AI-connector)); keep the ID next
  to every record when you combine restaurants.
- Guest profiles are personal data under the GDPR. Ask only for the guests the question needs.
- Former Resengo customers in Belgium are being moved to Zenchef; which API a given restaurant should use is
  **unverified** (ask Zenchef).

## Gotchas

- Only the Grow plan includes the API; a restaurant on another plan has to upgrade first.
- The request for documentation comes from the restaurant, not from the developer.
- Guest messaging is not in the API, so an agent cannot read or send guest conversations through it.
- Writes change a real floor plan: a created or cancelled reservation is visible to staff and guests at once. Confirm
  with the user before any write.

## Good first questions

- "How many covers do we have booked for Friday and Saturday evening?"
- "Which reservations for tonight are still unconfirmed?"
- "Which regular guests have not booked in the last three months?"
- "Which reviews from this week still have no reply?"
- "How many gift vouchers did we sell this month?"
