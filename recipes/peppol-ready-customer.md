# Can this customer receive Peppol e-invoices?

**Question:** "Can we send our invoices to customer X over Peppol, and which of our customers can't receive them yet?"

Since 1 January 2026 invoices between Belgian VAT-liable companies must be structured e-invoices, in principle over
Peppol ([guides/peppol.md](../guides/peppol.md)). Before sending, check the receiver is reachable.

## Servers and why

| Server | Why |
|---|---|
| [belgium](../packages/belgium/AGENTS.md) | Turn a VAT number into the enterprise number used in the Peppol ID. |
| [kbo](../packages/kbo/AGENTS.md) | Is the customer an active enterprise at all (and not a consumer). |
| [banqup](../packages/banqup/AGENTS.md) | `banqup_lookup_peppol_participant`: registered or not, by enterprise number. |
| [companyweb](../packages/companyweb/AGENTS.md) | `companyweb_get_einvoicing_identifiers`: Peppol registrations and receivable document types. |
| [Billit](../guides/billit.md) (official MCP, outside this library) | "Check Peppol participant" and "Check customers' Peppol readiness". |
| Your CRM or ledger: [teamleader](../packages/teamleader/AGENTS.md), [exact-online](../packages/exact-online/AGENTS.md) | Which Peppol address is on file for the customer. |

You need only one of Banqup, Companyweb or Billit; use the one the company has.

## Steps

1. `belgium_validate_vat_number` with the customer's VAT number. Keep the 10 digits (`0123456749`).
2. `kbo_get_enterprise` with `number`. A natural person without VAT registration, or a consumer, is out of scope of
   the mandate: e-mail or paper is fine there.
3. Look up registration, in this order of preference:
   - Banqup: `banqup_lookup_peppol_participant` with `enterprise_number: "0123456749"`. If it answers 403, the app has
     no partner-level access (unverified for business apps); move to the next option.
   - Companyweb: `companyweb_get_einvoicing_identifiers` with `vat_number`. It lists participant IDs and which
     document types the company accepts.
   - Billit's official server (`https://mcp.my.billit.eu`, read-only except two tools): "Check Peppol participant"
     for one company, "Check customers' Peppol readiness" for the whole customer list. Tool list checked on
     docs.billit.be/docs/mcp on 24 December 2026; the older list in guides/billit.md is out of date.
4. Compare with what is on file:
   - Teamleader: `teamleader_search_companies` with `vat_number`, then read `peppol_address` from the result or
     `teamleader_get_company`.
   - Exact Online: `exact_online_search_accounts` with `vat_number`, read `peppol_identifier`.
5. For the whole customer list: Billit's readiness tool, or loop Banqup / Companyweb only over customers invoiced in
   the last 12 months (`teamleader_list_invoices` with `invoice_date_after`), not over the full CRM.

## Joining the data

- Peppol participant ID for a Belgian company: scheme `0208` + enterprise number, `0208:0123456749`. Some companies are
  registered under scheme `9925` + VAT number (`9925:BE0123456749`); a negative answer on one scheme is not final, check
  both (scheme 9925 for Belgium is marked unverified in the guide).
- Join CRM, ledger and lookup on the 10-digit enterprise number, never on the name.

## Belgian gotchas

- "Registered" means reachable for some document types. Check the customer accepts invoices and credit notes (Peppol
  BIS Billing 3.0), not only orders.
- Small companies under the 25,000 euro VAT exemption scheme are still in scope.
- A customer may not force you onto its own portal without your consent.
- Intra-EU customers are out of scope until 2030.

## What to show

Per customer: name, enterprise number, Peppol yes/no, participant ID found, accepted document types, Peppol address on
file in the CRM, and a flag when they differ or the CRM field is empty. Name the source of each answer (Banqup,
Companyweb or Billit lookup, with the date).

## Never without asking

- Do not send an invoice to test reachability (`banqup_send_document`, Billit or Teamleader sending). It reaches a real
  customer and cannot be recalled; a sent Belgian invoice is corrected with a credit note.
- Do not write the Peppol ID into the CRM or ledger without a yes.
