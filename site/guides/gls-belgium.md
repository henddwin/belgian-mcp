# GLS Belgium

## What it is

GLS Belgium is the Belgian branch of GLS (General Logistics Systems), a parcel, freight and express carrier. Business
shippers get daily, weekly or on-demand pickups, and the price is an individual offer for anyone who ships regularly
([regular shipment](https://gls-group.com/BE/en/shipping/regular-shipment/),
[FAQ](https://gls-group.com/BE/en/faq/), both read 2026-12-24). The base product is BusinessParcel: at most 31.5 kg,
200 cm long, 80 cm wide, 60 cm high, and 300 cm length plus girth
([regular shipment](https://gls-group.com/BE/en/shipping/regular-shipment/), read 2026-12-24).

For connecting software, GLS Belgium lists these dispatch systems
([dispatch systems](https://gls-group.com/BE/en/shipping/regular-shipment/dispatch-systems/), read 2026-12-24):

- Label-Lite Online and YourGLS: password-protected web portals for up to 30 parcels a day.
- Label-Lite: a Windows program for up to 200 parcels or freight shipments a day.
- **ShipIT**: "Professional shipping solution for medium to large-scale customers. Ideal for regular shipping of more
  than 30 parcels a day." This is the product with the REST and SOAP web services.
- FreightBox: a server linked to the shipper's ERP, for more than 50 freight shipments a day.
- The GLS Shipping Portal (`shipping.mygls.be`) with plug-ins for Lightspeed, Picqer, Shopify, PrestaShop and
  WooCommerce ([plug-ins](https://gls-group.com/BE/en/gls-plug-ins/), read 2026-12-24).

## Why there is no server here

The ShipIT web service documentation is public, but the credentials and the endpoint come from GLS. An ordinary
company cannot get them by itself:

- "The endpoints can be obtained from your primary GLS contact and will be given with your credentials for the
  Service." And: "If you connect to the centrally hosted GLS ShipIT, the user you are using for authentication will be
  provided by GLS Field IT to you" ([ShipIT REST 5.3.4](https://cs-sw.gls-group.eu/documentation/webservices/5_3_4/WS-REST-API/index.html),
  read 2026-12-24).
- The docs add that "Services and conditions may vary between countries and relations. If you have any questions in
  this regard please contact your local sales team or your main GLS contact" (same page).
- Every shipment carries a `ContactID`, the "Shipper identifier as given by GLS"
  ([processing shipments](https://cs-sw.gls-group.eu/documentation/webservices/5_3_4/WS-REST-API/rest_shipment_processing.html),
  read 2026-12-24). It only exists after GLS has taken the company on as a customer.
- The GLS Developer Portal at [dev-portal.gls-group.net](https://dev-portal.gls-group.net/) lets anyone create an
  account and an app. But "restricted APIs require an approval after you requested them (click Request). Please contact
  your local GLS representative for more information" ([get started](https://dev-portal.gls-group.net/get-started),
  read 2026-12-24). The FAQ says approval "usually takes 1-3 business days"
  ([FAQ](https://dev-portal.gls-group.net/faq), read 2026-12-24).
- The portal's terms say the APIs serve "solely the purpose to exchange data between API Provider and user as a
  business customer of the GLS Group" ([terms](https://dev-portal.gls-group.net/general-terms-and-conditions), point
  1.2, read 2026-12-24).
- The portal's API reference is only shown after signing in. Signed out, its API list is empty
  ([dev-portal.gls-group.net/apis](https://dev-portal.gls-group.net/apis), read 2026-12-24). It does have a "Belgium"
  category. Which APIs sit in it, and whether any of them is public (usable without approval), is **unverified**.
- In Belgium, prices are an individual offer, and the sales page sends you to a quote form
  ([regular shipment](https://gls-group.com/BE/en/shipping/regular-shipment/), read 2026-12-24).

So access to GLS Belgium's API needs a GLS business customer relationship, credentials from GLS Field IT or an approval
on the developer portal. We document it instead of shipping a server nobody can switch on alone.

**Routes that work today for a Belgian SME:**

- **Through Sendcloud.** Sendcloud's Belgian GLS page says GLS Belgium is available "alleen ... met Sendcloud-tarieven
  in combinatie met een ophaalservice, vanaf 100 zendingen per maand", with no service point drop-off. BusinessParcel,
  EuroBusinessParcel Belgium, International ShopDelivery and BusinessParcel ShopDelivery come with Sendcloud rates.
  The other GLS methods (Letterbox, National, EuroBusinessParcel, EuroExpress Parcel, LimitedQuantities Service,
  BusinessParcel Return) work only with your own direct GLS contract
  ([sendcloud.com/be/vervoerders/gls](https://www.sendcloud.com/be/vervoerders/gls/), read 2026-12-24). Sendcloud has
  an official MCP server; see [sendcloud.md](sendcloud.md).
- **Not through MyParcel.** MyParcel's carrier list marks carrier 14 as "GLS. Only available on MyParcel.nl", so it is
  not on the Belgian platform ([MyParcel data types](https://developer.myparcel.nl/api-reference/04.data-types.html),
  read 2026-12-24).
- **With a GLS contract.** Ask your GLS account manager for ShipIT web service access. Belgian and Luxembourg IT
  support is `It.customer.systems@gls-belgium.com` ([ShipIT support](https://cs-sw.gls-group.eu/support/), read
  2026-12-24). The general contact address is `info@gls-belgium.com`
  ([dispatch systems](https://gls-group.com/BE/en/shipping/regular-shipment/dispatch-systems/), read 2026-12-24).

## Official docs

- ShipIT documents page, with the REST and SOAP web service docs for versions 5.3, 5.2, 5.1, 5.0 and 3.5, the user
  manual and a Track & Trace status mapping file:
  [cs-sw.gls-group.eu/documentation](https://cs-sw.gls-group.eu/documentation/) (read 2026-12-24).
- ShipIT REST 5.3.4: [main page](https://cs-sw.gls-group.eu/documentation/webservices/5_3_4/WS-REST-API/index.html),
  [processing shipments](https://cs-sw.gls-group.eu/documentation/webservices/5_3_4/WS-REST-API/rest_shipment_processing.html),
  [ParcelShop search](https://cs-sw.gls-group.eu/documentation/webservices/5_3_4/WS-REST-API/rest_parcel_shop.html),
  [tracking](https://cs-sw.gls-group.eu/documentation/webservices/5_3_4/WS-REST-API/rest_tracking.html),
  [sporadic collection](https://cs-sw.gls-group.eu/documentation/webservices/5_3_4/WS-REST-API/rest_sporadic_collection.html)
  (all read 2026-12-24; the pages say they were generated on 28 October 2026).
- GLS Developer Portal (an Apigee portal of GLS IT Services GmbH):
  [dev-portal.gls-group.net](https://dev-portal.gls-group.net/), with
  [get started](https://dev-portal.gls-group.net/get-started), [FAQ](https://dev-portal.gls-group.net/faq) and
  [error codes](https://dev-portal.gls-group.net/error-codes) (read 2026-12-24). The pages are rendered with
  JavaScript.

## Auth

From the [ShipIT REST main page](https://cs-sw.gls-group.eu/documentation/webservices/5_3_4/WS-REST-API/index.html)
(read 2026-12-24):

- Centrally hosted ShipIT "webbackends" use HTTP Basic auth with the user GLS Field IT gives you:
  `Authorization: Basic base64(login:password)`.
- "For ShipIT Farm it is OAuth2.0 - please generate an app in Developer Portal." The token URL and the scopes are not
  on the public pages: **unverified**.
- A self-installed ShipIT (Windows or Linux, on your own network) uses a user you create in the ShipIT client
  application.
- Every request sends `Accept: application/glsVersion1+json, application/json` and
  `Content-Type: application/glsVersion1+json`. An optional `Requester` header names the person issuing the request,
  for the data protection log.
- TLS 1.2. Use the URL GLS gives you, not an IP address. `{BackendURL}/backend/backendinfo/name` shows the backend
  version.

The developer portal says its APIs use "OAuth 2.0 or via API Key", and that the app's key and secret are shown under
"API Keys" ([FAQ](https://dev-portal.gls-group.net/faq), read 2026-12-24).

## MCP server

None found. We checked the official MCP registry (`registry.modelcontextprotocol.io/v0/servers?search=gls`, where
every result was a WinDbg server, not GLS), the GLS Developer Portal's public pages and the GLS Belgium site, all on
2026-12-24. No entry in this repo's `directory/` either. A web search was not possible during this pass, so a community
server we did not hear about may exist: **unverified**.

## Data model in plain words

From the ShipIT REST 5.3.4 pages (read 2026-12-24). All paths are under `{BackendURL}/backend/rs/`.

- **Shipment**: one or more parcels from address A to address B that share the same services. Fields include
  `ShipmentReference`, `ShippingDate`, `IncotermCode`, `Product` (`PARCEL` or `EXPRESS`; ShipIT picks the concrete
  product from weight and addresses), `Consignee`, `Shipper` (with `ContactID`), `ShipmentUnit` (the parcels) and
  `Service`. Create with `POST shipments`, check first with `POST shipments/validate`, list allowed services with
  `POST shipments/allowedservices`, cancel with `POST shipments/cancel/{id}`, change a weight with
  `POST shipments/updateparcelweight`, close the day with `POST shipments/endofday?date=` ([processing
  shipments](https://cs-sw.gls-group.eu/documentation/webservices/5_3_4/WS-REST-API/rest_shipment_processing.html)).
  These all write data and create labels or charges.
- **Services**: named like `service_flexdelivery`, `service_shopdelivery` (with a `ParcelShopID`; the parcel shop must
  be in the consignee's country), `service_shopreturn`, and for Express `service_1000`.
- **ParcelShop**: `GET parcelshop/{id}` (id format `{partnerID}-{local id}`, for example `GLS_DE-2761234567`),
  `GET parcelshop/country/{code}`, `POST parcelshop/address`, `POST parcelshop/distance`. Opening hours come as
  milliseconds since midnight with a one hour offset. Search results only show shops with 50% availability over the
  next 15 days that accept parcels ([ParcelShop
  search](https://cs-sw.gls-group.eu/documentation/webservices/5_3_4/WS-REST-API/rest_parcel_shop.html)).
- **Tracking**: `POST tracking/parcels` (search by `DateFrom` and `DateTo`, both mandatory, plus identifiers such as
  `TrackID`, `ParcelNumber`, `ShipmentReference`), `POST tracking/parceldetails` (history, delivery date, signature),
  `POST tracking/parcelpod` (proof of delivery). Statuses: `DATA_RECEIVED`, `PICKUP`, `HUB`, `IN_DELIVERY`,
  `DELIVERED`, `CANCELLED` ([tracking](https://cs-sw.gls-group.eu/documentation/webservices/5_3_4/WS-REST-API/rest_tracking.html)).
- **Sporadic collection**: `POST sporadiccollection` with `ContactID`, `PreferredPickUpDate`, `NumberOfParcels` and
  `Product` books an extra pickup ([sporadic
  collection](https://cs-sw.gls-group.eu/documentation/webservices/5_3_4/WS-REST-API/rest_sporadic_collection.html)).

## Belgian specifics

- The GLS Belgium site comes in English, French and Dutch (`/BE/en/`, `/BE/fb/`, `/BE/vl/`)
  ([dispatch systems](https://gls-group.com/BE/en/shipping/regular-shipment/dispatch-systems/), read 2026-12-24).
- National parcels usually arrive in under 24 hours; Europe takes 24 to 96 hours; delivery is Monday to Friday
  ([FAQ](https://gls-group.com/BE/en/faq/), read 2026-12-24).
- Customs data for shipments outside the EU goes through the AEB customs self-service portal
  ([dispatch systems](https://gls-group.com/BE/en/shipping/regular-shipment/dispatch-systems/), read 2026-12-24).
- Through Sendcloud, GLS Belgium needs at least 100 shipments a month with pickup
  ([Sendcloud](https://www.sendcloud.com/be/vervoerders/gls/), read 2026-12-24).
- Whether GLS Belgium's hosted ShipIT is a "webbackend" (Basic auth) or "ShipIT Farm" (OAuth through the developer
  portal) is **unverified**. Ask GLS.

## Rate limits

None published on the ShipIT pages or the public developer portal pages we read. The hosted backends have a
maintenance window "saturdays between 10 and 12 pm CET" when they may be down
([ShipIT REST main page](https://cs-sw.gls-group.eu/documentation/webservices/5_3_4/WS-REST-API/index.html), read
2026-12-24). The portal FAQ says apps can have "rate limits or quotas"; the numbers are **unverified**.

## Gotchas

- Tracking only finds parcels created on the same backend you query. "Only parcels that went through ...
  getEndOfDayReport are being found by the tracking service." On webbackends and ShipIT Farm, end of day runs on its
  own 4 days after the label was created
  ([tracking](https://cs-sw.gls-group.eu/documentation/webservices/5_3_4/WS-REST-API/rest_tracking.html),
  [processing shipments](https://cs-sw.gls-group.eu/documentation/webservices/5_3_4/WS-REST-API/rest_shipment_processing.html)).
- If the backend is inactive in GLS's datahub, tracking answers HTTP 490.
- A tracking search with no match answers `{}`, not an error. Bad input answers 400 with the details in response
  headers (`message`, `error`, `args`) and an empty body.
- Search parameters must match exactly. Partial or wildcard matches are not supported.
- Cancelling is only possible before the parcel's first scan: `CANCELLED` is "Not possible anymore once the parcel was
  initially scanned" ([tracking](https://cs-sw.gls-group.eu/documentation/webservices/5_3_4/WS-REST-API/rest_tracking.html)).
- End of day sends every open parcel the user can see to GLS and sets them to `CLOSED`, for all shippers the user has
  access to.
- Certificates on `https://shipit-wbm-...` backends change without notice.
- Developer portal APIs return errors as `{"errors": [{"type", "fieldKey", "fieldValue", "documentationUrl"}]}`, with
  types such as `400-INVALID-PATTERN` and `403-RESOURCE-FORBIDDEN`
  ([error codes](https://dev-portal.gls-group.net/error-codes), read 2026-12-24). ShipIT's own REST pages show a
  different, header-based error format.

## Good first questions

For an agent that already has a GLS-connected tool (Sendcloud, or a ShipIT account set up by GLS):

- "Which GLS parcels from last week are still not `DELIVERED`?"
- "Get the proof of delivery for this parcel number."
- "Which GLS ParcelShops are closest to this customer's address?"
- "Book an extra GLS pickup for tomorrow for 12 parcels."
