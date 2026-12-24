# @belgian-mcp/kbo

Read-only MCP server over a local copy of the official **KBO/BCE Open Data** files, the free daily extract of the
Belgian Crossroads Bank for Enterprises published by the FPS Economy. It lets an AI agent answer questions like
"is this VAT number a real, active company", "what is the legal name and registered address of this supplier",
"what does this company do (NACE)" or "which of these 300 customers are no longer in the register".

* **No API, no network.** The server reads the CSV files that you download yourself. Nothing leaves the machine.
* **Read-only.** There are no write tools and no `KBO_ALLOW_WRITE` switch: the files are a snapshot and there is
  nothing to write to.
* **No extra dependencies.** The files are streamed from disk and indexed in memory on first use (entity number to
  byte range, plus one buffer of normalised names for name search). Rows are read from disk on demand.
* Two transports: stdio (Claude Desktop, Claude Code, Cursor) and streamable HTTP at `/mcp` (remote connectors).

See [AGENTS.md](AGENTS.md) for what an agent should know about the data before using these tools.

## Tools

| Tool | What comes back | Files read |
| --- | --- | --- |
| `kbo_get_dataset_info` | Snapshot date and age, extract number and type, files present with size and index state, the licence conditions. Use first. | meta.csv |
| `kbo_get_enterprise` | One enterprise by enterprise or VAT number: names, status, juridical situation, legal form, start date, addresses. `include` adds activities, contacts, establishment units, branches. | enterprise, denomination, address (+ activity, contact, establishment, branch) |
| `kbo_validate_number` | Well formed or not, mod-97 check, and whether it is in the file as an enterprise or an establishment unit. | enterprise, establishment |
| `kbo_check_enterprises` | Up to 500 numbers at once: found or not, name, juridical situation, legal form, zip code and municipality, with counts. | enterprise, denomination, address |
| `kbo_search_enterprises` | Active enterprises whose legal name, commercial name or abbreviation (or that of one of their establishment units or branches) contains every word of the query; optional zip code. | denomination, enterprise, establishment, branch, address |
| `kbo_list_establishments` | The establishment units of an enterprise: number, start date, names, address; paged. | establishment, denomination, address |
| `kbo_get_establishment` | One establishment unit with contacts, activities and its enterprise. | establishment, denomination, address, contact, activity, enterprise |
| `kbo_list_activities` | NACE-BEL codes of an enterprise or establishment unit with description, classification (main, secondary, auxiliary) and activity group; newest NACE version by default. | activity, code |
| `kbo_list_contacts` | Phone numbers, e-mail addresses and web addresses in the file for an enterprise or establishment unit. | contact |
| `kbo_list_branches` | Belgian branches of a foreign entity: branch id, start date, names, address. | branch, denomination, address |
| `kbo_search_codes` | The code tables in code.csv: list the categories, or search one by code prefix or words. | code.csv |

Every answer carries a `source` block with the source name and the snapshot date, because the licence requires both
with every reuse (see below). Code values (legal form, juridical situation, NACE, address type and so on) are
returned as `{ code, description }`, with the description taken from `code.csv` in the chosen language.

## Get the data (step by step)

The files and their format are described by the FPS Economy on the
[CBE Open Data page](https://economie.fgov.be/en/themes/enterprises/crossroads-bank-enterprises/services-everyone/public-data-available-reuse/cbe-open-data)
and in the technical [Cookbook KBO Open Data, version R018.00](https://economie.fgov.be/sites/default/files/Files/Entreprises/BCE/Cookbook-BCE-Open-Data.pdf).

1. Open [kbopub.economie.fgov.be/kbo-open-data](https://kbopub.economie.fgov.be/kbo-open-data) and choose
   **Sign up**. The form asks for a username, first and last name, e-mail address, language and password; the
   enterprise number field is only for when it applies.
2. Accept the licence ("Licence Open Data: conditions d'utilisation",
   [PDF](https://economie.fgov.be/sites/default/files/Files/Entreprises/BCE/Licence-BCE-Open-Data-Conditions-d-utilisation.pdf)).
   Read it. Article 2.3 says the data may not be reused for a purpose other than the one stated at registration,
   but the sign-up form we saw on 24 December 2026 has no field for a purpose (only username, name, optional
   enterprise number, e-mail, language and password). Keep a written note of what you use the data for, and ask
   the FPS Economy if your use is unusual.
3. Log in and download the **full** file, named `KboOpenData_<extractnr>_<year>_<month>_Full.zip` (cookbook 1.5).
   A new full file and an update file are made every day and each stays available for 31 days (cookbook 1.3).
   Instead of the portal you can ask for SFTP access by e-mail to kbo-bce-webservice@economie.fgov.be
   ([CBE Open Data page](https://economie.fgov.be/en/themes/enterprises/crossroads-bank-enterprises/services-everyone/public-data-available-reuse/cbe-open-data)).
4. Extract the ZIP into a folder. It holds `meta.csv`, `code.csv`, `enterprise.csv`, `establishment.csv`,
   `denomination.csv`, `address.csv`, `contact.csv`, `activity.csv` and `branch.csv` (cookbook 1.5.1).
5. Set `KBO_DATA_DIR` to that folder.
6. To stay current, replace the folder with a newer full file (for example monthly, as the cookbook suggests).
   This server reads full extracts only; it does not apply the `_insert` / `_delete` files of an update extract.

Only the folder is needed at runtime. No account, key or network access.

If a file is missing, the tools that need it return an error that names the file; the other tools keep working.
If a file has different columns than cookbook R018.00 describes, the server refuses it and says which columns it
expected, instead of guessing.

## What the licence allows (read before you put this online)

Summary of the
[licence conditions](https://economie.fgov.be/sites/default/files/Files/Entreprises/BCE/Licence-BCE-Open-Data-Conditions-d-utilisation.pdf)
(French text; article numbers in brackets). This is a reading of the text, not legal advice.

* The data is free (art. 7) and the licence lets the licensee share, modify and use it (art. 1.2).
* You must always mention the source and the date of the data when you reuse it (art. 2.8). This server puts both
  in every answer; keep them when you show the data to someone.
* You may not alter the data or distort its meaning (art. 2.7).
* Personal data may not be used for direct marketing; all data about natural-person entities (sole traders) counts
  as personal data (art. 2.2). The server marks those entities with `naturalPerson: true` and a note.
* You are the controller of the personal data under the GDPR and must honour objection, access and rectification
  requests, also for transfers outside the EU (art. 2.1).
* You may only reuse the data for the purpose mentioned at registration (art. 2.3); the current sign-up form has no purpose field, so how this is applied is unclear.
* The licence is personal and non-exclusive (art. 2.6) and may not be transferred or subcontracted (art. 11).
* You must make sure your staff and clients also respect the licence (art. 2.9).
* The FPS Economy gives no guarantee on correctness or availability (art. 4).

**Public endpoint.** The licence does not forbid sharing (art. 1.2), so serving lookups to others is possible, but
the operator who downloaded the file stays the licensee and carries every obligation above: the declared purpose
must cover it, source and date must reach the end user, the operator is the GDPR controller for the sole-trader data,
and the operator must stop clients from using it for direct marketing. The licence does not let you pass the licence
itself on (art. 11). Running this behind `MCP_ACCESS_KEY` for your own team or clients is the simple case; an open
public endpoint means taking on those duties for everyone who calls it.

## Environment

All variables are listed in [.env.example](.env.example).

| Variable | Needed | Meaning |
| --- | --- | --- |
| `KBO_DATA_DIR` | yes | Folder with the extracted CSV files of a full extract |
| `KBO_LANGUAGE` | no | `nl` (default), `fr`, `de` or `en` for code descriptions and addresses. The cookbook says every code has Dutch and French, some German, and no English yet (2.2); a missing language falls back to Dutch, then French. |
| `MCP_ACCESS_KEY` | HTTP only | Shared secret, min 16 characters (`openssl rand -hex 32`) |
| `PORT` | HTTP only | Default 3000 |

## Run it locally

```bash
cd packages/kbo
npm install
npm run build
npm test          # offline, synthetic files in the documented format, no network
```

The first call that touches a file builds its index. It needs memory in proportion to the number of rows (on a synthetic file of one million names: under a second and about
350 MB for the process). Plan for more on the real file (**unverified**: not measured on a real extract here).

### Claude Desktop

In `claude_desktop_config.json` (Settings > Developer > Edit Config):

```json
{
  "mcpServers": {
    "kbo": {
      "command": "node",
      "args": ["/ABSOLUTE/PATH/belgian-mcp/packages/kbo/dist/stdio.js"],
      "env": {
        "KBO_DATA_DIR": "/ABSOLUTE/PATH/KboOpenData_full",
        "KBO_LANGUAGE": "nl"
      }
    }
  }
}
```

Once the package is published to npm you can use `"command": "npx", "args": ["-y", "@belgian-mcp/kbo"]` instead.

### Claude Code

```bash
claude mcp add kbo \
  -e KBO_DATA_DIR=/ABSOLUTE/PATH/KboOpenData_full \
  -- node /ABSOLUTE/PATH/belgian-mcp/packages/kbo/dist/stdio.js
```

## Run it remote

HTTP mode serves streamable HTTP (stateless, JSON responses) at:

* `POST /mcp` with `Authorization: Bearer <MCP_ACCESS_KEY>`, or
* `POST /mcp/<MCP_ACCESS_KEY>` for clients that only accept a URL (for example a claude.ai custom connector).

It refuses to start without `MCP_ACCESS_KEY`. `GET /health` reports whether `KBO_DATA_DIR` and the key are set,
without revealing them.

```bash
KBO_DATA_DIR=/srv/kbo/current MCP_ACCESS_KEY=$(openssl rand -hex 32) npm start
```

Run it on a machine or container that has the extracted files on local disk and keeps the process running, so the
indexes are built once. Serverless hosts that start a fresh process per request and cannot hold the files are a poor
fit; this package ships no Vercel configuration for that reason. Read the licence section above before you open it
to anyone outside your organisation.

## Hosted on mcp.vandam.ai

`https://mcp.vandam.ai/kbo/mcp` is listed but not served: this server reads a local multi-gigabyte extract of the
KBO Open Data files and indexes it in memory, which a stateless function cannot do. The route answers with that
reason. There are no headers to send. Every server on mcp.vandam.ai is read-only; run this one yourself (see
"Run it remote") with the extracted files on disk.

## Unverified

Checked on 24 December 2026 against the cookbook R018.00, the licence, the data catalogue, the CBE Open Data page,
the sign-up form and the FPS Economy
[tables of codes](https://economie.fgov.be/en/themes/enterprises/crossroads-bank-enterprises/services-administrations/tables-codes).
Without a registered account we could not open a real extract, so these points are **unverified**:

* The exact code values and wording in a real `code.csv`. The server reads every description from that file, so
  nothing is hard-coded, but sole-trader detection relies on the TypeOfEnterprise description containing
  "natuurlijk" (Dutch) or "physique" (French). The FPS code table describes code 1 as "Geregistreerde
  entiteit-natuurlijke persoon" / "Entité enregistrée personne physique", which matches.
* The values of `TypeOfAddress`, `EntityContact`, `ContactType` and `Classification` in the Open Data file. The
  test fixtures use illustrative values.
* Whether establishment unit numbers use the same mod-97 check as enterprise numbers.
* The exact `ExtractType` value in `meta.csv` (the server only checks that it contains "full").
* Index build time and memory on a real full extract (see "Run it locally").
* How article 2.3 of the licence (purpose stated at registration) applies when the sign-up form asks for no purpose.

## Not in this server

* Stopped enterprises and history: the Open Data file holds only active entities and active data, without history
  (cookbook 1.4).
* Directors and other functions, annual accounts, VAT registration status: not in the Open Data catalogue
  ([catalogue PDF](https://economie.fgov.be/sites/default/files/Files/Entreprises/BCE/Catalogue-des-donnees-reutilisables-BCE-opendata.pdf)).
  Annual accounts are filed with the National Bank's Central Balance Sheet Office ([NBB](https://nbb.be/en/when-file)).
* The KBO Public Search web service (lookups with a free account, free of charge since 15 October 2026 according to the [FPS Economy](https://economie.fgov.be/en/themes/enterprises/crossroads-bank-enterprises)). See [guides/kbo.md](../../guides/kbo.md).
