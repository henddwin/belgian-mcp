# @belgian-mcp/belgium

A keyless MCP server with the Belgian reference checks that come up in almost every bookkeeping, invoicing or
payments task: enterprise and VAT numbers, IBAN and BIC, OGM/VCS payment references, CODA bank statements, public
holidays, national register numbers and postcodes. It also works as the front door of this library: it can tell an
agent which server or guide to use for a given piece of software.

* **No account, no key, no upstream API.** Every tool runs locally on data bundled in the package. Nothing a caller
  sends is stored or logged.
* **Read-only.** There are no write tools and no `BELGIUM_ALLOW_WRITE` switch, because there is nothing to write to.
* **Public HTTP mode.** Unlike the other servers in this repo, HTTP mode does not use `MCP_ACCESS_KEY`. This is a
  deliberate exception: the server holds no credentials and no customer data, so it can be deployed as a public
  endpoint. There is no hosted endpoint yet (on 24 December 2026, `mcp.vandam.ai` serves the library site and
  `/mcp` there returns 404); run it yourself as described below.
* Two transports: stdio (Claude Desktop, Claude Code, Cursor) and streamable HTTP at `/mcp`.

See [AGENTS.md](AGENTS.md) for what an agent should know before using these tools.

## Tools

| Tool | What comes back | Source of the rule or data |
| --- | --- | --- |
| `belgium_validate_kbo_number` | Valid or not, kind (enterprise or establishment unit), official notation, VAT number | [vlaanderen.be](https://www.vlaanderen.be/intern/beleid-en-regelgeving/de-vlaamse-overheid-in-de-kruispuntbank-van-ondernemingen-kbo) (first digit ranges), [KBO Open Data cookbook](https://economie.fgov.be/sites/default/files/Files/Entreprises/BCE/Cookbook-BCE-Open-Data.pdf) (notation); mod-97 rule **unverified**, see below |
| `belgium_validate_vat_number` | Normalised `BE0123456749`, enterprise number in KBO notation | Same as above |
| `belgium_generate_ogm` | 12 digits and `+++123/4567/89012+++` from a base of up to 10 digits | [Febelfin AOS1 OGM-VCS](https://febelfin.be/media/pages/publicaties/2023/febelfin-standaarden-voor-online-bankieren/c4626c3d5a-1738925080/febelfin-aos-ogmvcs_0.pdf) |
| `belgium_validate_ogm` | Valid or not, 12 digits, `+++` notation | Febelfin AOS1 |
| `belgium_validate_iban` | IBAN check, Belgian account check, bank code, BIC and bank name | [ISO 13616](https://cdn.standards.iteh.ai/samples/21228/8c19005e318742e7ba49cd4fe544257c/ISO-13616-1997.pdf) (IBAN check), [NBB bank identification codes](https://www.nbb.be/en/payments-and-securities/bank-identification-codes) (bank list); Belgian account check **unverified** |
| `belgium_get_bank` | Banks by 3-digit code, BIC or name: code, BIC, Dutch and French name | NBB list, version 11/12/2026 |
| `belgium_parse_coda` | JSON per statement: account, balances, movements with transaction code, counterparty, communication and OGM check, information records, free communications, trailer and balance checks | [Febelfin CODA 2.6](https://febelfin.be/media/pages/publicaties/2021/gecodeerde-berichtgeving-coda/cffe8cc691-1694763197/standard-coda-2.6-en.pdf) (layout unchanged in [2.7](https://febelfin.be/media/pages/publicaties/2023/febelfin-standaarden-voor-online-bankieren/5d601609cd-1754302976/standard-coda-2.7-en.pdf)) |
| `belgium_list_public_holidays` | The ten legal holidays of a year with weekday and NL/FR/EN names | [FPS Employment](https://werk.belgie.be/nl/themas/feestdagen-en-verloven/feestdagen) |
| `belgium_validate_national_number` | Valid or not, type (national register or bis number), birth date, century, sex; never the number itself | [National Register IT000](https://www.rijksregister.fgov.be/sites/default/files/documents/nl/rijksregister/onderrichtingen/IT-lijst/IT000_Rijksregisternummer.pdf), [CBSS registries concepts](https://banquecarrefour.fgov.be/sites/default/files/assets/diensten_en_support/documentatie/tss_registries_concepts_nl.docx) (bis numbers) |
| `belgium_get_postcode` | Places, municipality, province and region for a postcode | [bpost postcode list](https://www.bpost.be/nl/postcodevalidatie-tool), [Constitution art. 5](https://www.dekamer.be/kvvcr/pdf_sections/publications/constitution/GrondwetUK.pdf) (provinces per region) |
| `belgium_search_postcodes` | Postcodes by place or municipality name | bpost postcode list |
| `belgium_search_software` | Library entries matching a software name, category or task: status, auth, API docs, location, install hint | Build-time snapshot of the repo's `catalogue.json` |
| `belgium_get_software` | One library entry by slug, with its tool list | Same snapshot |

## What is and is not verified

Every rule comes from the source in the table. These points could not be confirmed on a primary source and are marked
**unverified** in the code and here:

* **Enterprise and establishment unit check digits** (last two digits = 97 minus the first eight digits mod 97). No
  FPS Economy page stating it could be fetched. The rule matches the Microsoft Dynamics and python-stdnum
  documentation cited in [guides/belgium.md](../../guides/belgium.md).
* **Nine-digit enterprise numbers** get a leading 0 (older notation). Same secondary sources.
* **The Belgian account check digits inside the IBAN** (the last two BBAN digits = the first ten mod 97, 0 becomes 97).
  The SWIFT IBAN Registry that documents national check digits refused automated downloads. The ISO 13616 IBAN check
  itself is verified.
* **Encoded birth date and sex in national numbers.** IT000 and the CBSS document confirm the structure and check
  digits, but the CBSS also says the birth date cannot be derived from the number. The tool returns the encoded values
  with a `note` saying so.
* **CODA dates** are written DDMMYY; the parser reads the year as 20YY. The standard does not say how to resolve the
  century.
* **Vercel deployment.** The `includeFiles` brace glob in `vercel.json` and the prebuild reading `../../catalogue.json`
  have not been tested in a real Vercel deploy.
* **Data licences.** The NBB bank code list and the bpost postcode list are free public downloads, but neither page
  states licence terms for redistribution. They are bundled here as snapshots with their source named.

What the tools do not do: they do not look anything up online. A valid checksum means a number is well formed, not
that it is assigned, active or VAT-registered. For that, use the KBO server or guide, VIES, or the bank.

## Get access

There is nothing to sign up for and no environment variable to set. Use the hosted endpoint below, or:

1. **Local:** follow "Run it locally" below.
2. **Remote:** deploy it yourself ("Run it remote" below) and add `https://<your-host>/mcp` as a custom connector in
   Claude (Settings > Connectors > Add custom connector). No key is needed.

## Hosted on mcp.vandam.ai

Connector URL: `https://mcp.vandam.ai/belgium/mcp` (the same tools also answer at `https://mcp.vandam.ai/mcp`).
No headers or key are needed: this server is keyless and public. Hosted routes are read-only, like every route on
mcp.vandam.ai, and the library directory is served from the snapshot bundled at build time.

## Run it locally

```bash
cd packages/belgium
npm install
npm run build     # prebuild copies ../../catalogue.json into this package as catalogue.json
npm test          # offline, synthetic fixtures, no network
```

### Claude Desktop

In `claude_desktop_config.json` (Settings > Developer > Edit Config):

```json
{
  "mcpServers": {
    "belgium": {
      "command": "node",
      "args": ["/ABSOLUTE/PATH/belgian-mcp/packages/belgium/dist/stdio.js"]
    }
  }
}
```

Once the package is published to npm you can use `"command": "npx", "args": ["-y", "@belgian-mcp/belgium"]` instead.

### Claude Code

```bash
claude mcp add belgium -- node /ABSOLUTE/PATH/belgian-mcp/packages/belgium/dist/stdio.js
# or your own deployment (see "Run it remote"):
claude mcp add --transport http belgium https://<your-host>/mcp
```

## Run it remote

HTTP mode serves streamable HTTP (stateless, JSON responses) at `POST /mcp`. `GET /health` reports the server version
and tool count. Request bodies are capped at 4 MB, enough for a CODA file of about 23,000 records. Errors are logged
by type only, never with the request body.

### Any Node host (Railway, Fly.io, Render, a VM, Docker)

```bash
npm install && npm run build
PORT=3000 npm start
```

Put it behind HTTPS.

### Vercel

`vercel.json` and `api/index.js` are included: Vercel runs `npm run build` and serves the Express app from
`dist/http.js` as one function (region `fra1`), with `catalogue.json` included in the bundle.

1. Import the repository in Vercel and set **Root Directory** to `packages/belgium`. Keep "Include files outside the
   root directory in the Build Step" on: the prebuild step reads `../../catalogue.json`.
2. No environment variables are needed.
3. Deploy, then open `https://<project>.vercel.app/health`.
4. Connector URL: `https://<project>.vercel.app/mcp`.

## Updating the bundled data

* **Library catalogue:** run `npm run catalogue` at the repo root, then `npm run build` here. `catalogue.json` in this
  package is a snapshot; `belgium_search_software` reports its `generatedAt` time as `catalogueSnapshot`.
* **Bank codes and postcodes:** `scripts/update-reference-data.py` regenerates `src/data/bank-codes.ts` (from the NBB
  full list, xlsx) and `src/data/postcodes.ts` (from the bpost list per postcode, Dutch, xls). The script header lists
  the download commands. The current snapshots are the NBB list of 11 December 2026 and bpost's
  `zipcodes_num_nl_2025.xls` (last saved 18 February 2026).

## Security notes

* National register numbers are validated in memory and never returned, stored or logged. Only the birth date,
  century and sex encoded in the number come back. Process them only with a lawful reason.
* CODA files are parsed in memory and not kept.
* There are no secrets to leak: the server has none.
