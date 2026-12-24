# Public tenders that match our activity

**Question:** "Which open public tenders in our region fit what we do, and who usually wins this kind of contract?"

## Servers and why

| Server | Why |
|---|---|
| [kbo](../packages/kbo/AGENTS.md) | The company's own NACE-BEL activity codes and its establishment addresses. |
| [e-procurement](../packages/e-procurement/AGENTS.md) | Belgian notices on TED: open calls, recent notices, awards. |
| [belgium](../packages/belgium/AGENTS.md) (optional) | Postcode to province, to pick the NUTS region. |

## Steps

1. `kbo_list_activities` with `number` = the user's enterprise number. Take the main activity and relevant secondary
   activities. `kbo_search_codes` with `category: "Nace2025"` (or `Nace2008`) and `codePrefix` explains a code.
2. Region: `kbo_get_enterprise` (registered address) or `kbo_list_establishments` (sites), then `belgium_get_postcode`
   for the province. Translate to NUTS: `BE1` Brussels, `BE21` Antwerpen, `BE22` Limburg, `BE23` Oost-Vlaanderen,
   `BE24` Vlaams-Brabant, `BE25` West-Vlaanderen, `BE31` Brabant wallon, `BE32` Hainaut, `BE33` Liège, `BE34`
   Luxembourg, `BE35` Namur. Ask how far the user is willing to travel.
3. Translate the NACE codes into CPV codes yourself and show the mapping to the user. There is no tool for this and
   no official one-to-one table. Examples with NACE-BEL 2008 codes (NACE 2025 numbers can differ): NACE 81.21 (general cleaning of buildings) → CPV prefix `909`; NACE 62.01
   (programming) → CPV `72`; NACE 43.21 (electrical installation) → CPV `4531`. Use the shortest prefix that still fits.
4. `e_procurement_list_open_tenders` with `cpv: ["909"]`, `regions: ["BE23", "BE25"]` and `closingWithinDays: 60`.
5. Keyword pass for notices with odd CPV codes: the same call with `keyword: "schoonmaak"`, then again with
   `keyword: "nettoyage"`. One language per call; all words in a keyword must match.
6. For each promising hit: `e_procurement_get_notice` with `publicationNumber`. Read every lot deadline
   (`allTenderDeadlines`), estimated value, buyer contact and `documentsUrl`.
7. Who wins: `e_procurement_list_awards` with the same `cpv` and `regions` and `publishedFrom: "2025-01-01"`. Count
   winners and typical awarded values.

## Joining the data

- Company → activity: enterprise number → NACE codes (KBO).
- Activity → notices: CPV prefix and keywords (your mapping, shown to the user).
- Award winners → company register: TED gives names, not enterprise numbers. Look a winner up with
  `kbo_search_enterprises` with `name` (and `zipcode` if known) before naming a competitor's number.

## Belgian gotchas

- TED only has contracts above the EU thresholds (for 2026-2027: 216,000 euro for services and supplies of most
  Belgian buyers, 5,404,000 for works) plus voluntary publications. Smaller Belgian contracts are only on
  publicprocurement.be (BOSA), which this server does not read. Say so in every answer.
- Notices are in Dutch, French or German. Search both main languages or use CPV.
- `tenderDeadline` is the earliest lot deadline; check the time on the notice for tenders closing today.
- A corrected notice gets a new publication number; prefer the newest for the same procedure.
- Whether values include VAT is not documented; check the notice before quoting.

## What to show

A list sorted by deadline: title, buyer, place (NUTS), deadline, estimated value, lots, link to the documents. Above
it, the NACE → CPV mapping used and the reminder that below-threshold tenders are not included. Below it, the top
winners of comparable contracts. Cite each notice by its publication number (`831830-2026`).

## Never without asking

- Nothing here writes, and nothing can bid. Downloading tender documents or submitting needs the user's own account on
  publicprocurement.be.
- Do not build a contact list of buyer staff from notices for mailing; use the buyer's official contact per tender.
