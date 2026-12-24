# Peppol (Belgian B2B e-invoicing)

## What it is

Peppol is a decentralised network for exchanging structured e-invoices between business software. Since
**1 January 2026** Belgian VAT-liable companies must invoice each other with structured e-invoices, in principle via
Peppol; a PDF by e-mail is no longer enough
([einvoice.belgium.be](https://einvoice.belgium.be/en/article/structured-electronic-invoices-between-companies-are-compulsory-2026)).
You do not call "Peppol" directly: your software talks to a certified **access point** (for example
[Billit](billit.md)), which sends to the receiver's access point.

## Official docs

- Belgian government site and FAQ: [einvoice.belgium.be](https://einvoice.belgium.be/en/FAQ/general-questions-b2b)
- Peppol Belgium country profile: [peppol.org](https://peppol.org/learn-more/country-profiles/belgium)
- Peppol Directory (who is reachable) and its REST search API: [directory.peppol.eu](https://directory.peppol.eu/public/menuitem-docs-rest-api)
- Peppol BIS Billing 3.0 rules: [docs.peppol.eu](https://docs.peppol.eu/poacc/billing/3.0/rules/ubl-peppol/PEPPOL-COMMON-R043/)

## Auth

- Sending/receiving: through your access point's API (API key or OAuth, per vendor).
- Directory search: public, no auth ([directory.peppol.eu](https://directory.peppol.eu/public/menuitem-docs-rest-api)).

## MCP servers

- No official government or OpenPeppol MCP server found.
- Access points with their own MCP: [Billit](billit.md) (read-only).
- Community: [mcp-einvoicing-be](https://pypi.org/project/mcp-einvoicing-be/0.1.0/) validates and converts UBL 2.1
  invoices (Peppol BIS 3.0 / PINT-BE) and looks up Peppol participants. Not reviewed.

## Data model in plain words

- **Participant**: a company on the network, identified as `scheme:value`. For Belgium the scheme is **0208** + the
  enterprise number ([Invopop docs](https://docs.invopop.com/api-ref/apps/peppol/lookup-participant), third party), e.g.
  `0208:0123456749`. In the Directory the full form is `iso6523-actorid-upis::0208:<number>`: **unverified** for Belgium.
- **Document**: a UBL 2.1 invoice or credit note following Peppol BIS Billing 3.0 (EN 16931). Lines, VAT breakdown per
  rate, payment terms, structured communication, attachments (often the PDF).
- **Capabilities**: which document types a participant can receive (published in SMP, visible via the Directory).

## Belgian specifics

- Scope: domestic B2B between VAT-liable companies; invoices to private persons are out of scope
  ([einvoice.belgium.be](https://einvoice.belgium.be/en/article/structured-electronic-invoices-between-companies-are-compulsory-2026)).
  Small businesses under the €25,000 exemption scheme are in scope
  ([FAQ](https://einvoice.belgium.be/en/FAQ/general-questions-b2b)).
- Intra-EU invoicing follows from 2030 ([einvoice.belgium.be](https://einvoice.belgium.be/en/article/structured-electronic-invoices-between-companies-are-compulsory-2026)).
  Near-real-time e-reporting from 2028 is reported by advisers ([RSM](https://www.rsm.global/belgium/en/node/443)): **unverified** against a primary source.
- The free government platform Hermes was reportedly shut down end of 2025
  ([Comarch](https://www.comarch.com/trade-and-services/data-management/legal-regulation-changes/belgium-to-decommission-hermes-e-invoicing-platform-by-year-end-2025/)): **unverified** against a primary source.
- Self-billing: the administration is flexible until 30 June 2026 ([FAQ](https://einvoice.belgium.be/en/FAQ/general-questions-b2b)).
- Input VAT deduction reportedly requires a compliant e-invoice ([VATupdate](https://www.vatupdate.com/2026/05/12/faq-on-e-invoicing-implementation-in-belgium/)): **unverified**.

## Rate limits

Set by your access point. Directory API limits: not published (**unverified**).

## Gotchas

- "Is this customer on Peppol?" is the first check before sending. A company can be registered under its enterprise
  number (0208) or its VAT number (scheme 9925); look up both. Scheme 9925 for Belgian VAT: **unverified**.
- A customer may not force you onto its own portal without your consent ([FAQ](https://einvoice.belgium.be/en/FAQ/general-questions-b2b)).
- Validation is strict: one wrong VAT category code rejects the whole invoice. Validate before sending.

## Good first questions

- "Which of my customers are not reachable on Peppol yet?"
- "Did invoice 2026-0142 get delivered, and when?"
- "Which received e-invoices are not yet booked in accounting?"
