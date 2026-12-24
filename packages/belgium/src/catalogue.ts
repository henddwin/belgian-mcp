// Directory of the Belgian MCP library, read from catalogue.json in this package.
// That file is a build-time snapshot of the repo's root catalogue.json (scripts/copy-catalogue.mjs runs as prebuild).
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { fold } from "./client.js";

export const REPO_URL = "https://github.com/henddwin/belgian-mcp";

export interface CatalogueTool {
  name: string;
  summary: string;
  write: boolean;
}

export type EntryStatus = "server" | "official" | "community" | "guide";

export interface HostedInfo {
  hostable: boolean;
  reason?: string | null;
  url?: string;
  kind?: "public" | "account";
  headers?: string[];
  readOnly?: boolean;
}

export interface CatalogueEntry {
  slug: string;
  name: string;
  category: string;
  site?: string;
  /** server: a package in this repo; official/community: someone else's MCP server; guide: how to call the API */
  status: EntryStatus;
  software?: string;
  vendor?: string;
  /** directory entries only: who publishes the server */
  kind?: "official" | "community";
  belgian_relevance?: string;
  license?: string | null;
  maintainer?: string;
  endpoint?: string | null;
  transport?: string[];
  install?: string | null;
  repo?: string | null;
  access?: "read" | "read-write";
  verified_on?: string;
  source?: string;
  unverified?: string[];
  hosted?: HostedInfo;
  /** tool count stated by an official or community server */
  tool_count?: number | null;
  auth?: string;
  summary?: string;
  docs?: string;
  package?: string;
  path?: string;
  tools?: CatalogueTool[];
}

export interface Recipe {
  slug: string;
  title: string;
  question: string;
  servers: string[];
  summary: string;
  /** the full recipe in Markdown */
  text: string;
}

export interface Catalogue {
  generatedAt: string;
  entries: CatalogueEntry[];
  recipes?: Recipe[];
}

/** Loads the snapshot next to src/ or dist/. Throws when it is missing: the directory tools must not answer from nothing. */
export function loadCatalogue(file = join(dirname(fileURLToPath(import.meta.url)), "..", "catalogue.json")): Catalogue {
  let raw: string;
  try {
    raw = readFileSync(file, "utf8");
  } catch {
    throw new Error(`Catalogue snapshot not found at ${file}. Run \`npm run build\` (its prebuild step copies the repo catalogue).`);
  }
  const data = JSON.parse(raw) as Catalogue;
  if (!Array.isArray(data.entries)) throw new Error(`Catalogue snapshot at ${file} has no entries array.`);
  return data;
}

/** What an agent needs to decide whether and how to use an entry. */
export function describeEntry(e: CatalogueEntry, withTools = false) {
  const location = e.path ?? (e.status === "server" ? `packages/${e.slug}` : `guides/${e.slug}.md`);
  const install = installHint(e, location);
  if (e.status === "official" || e.status === "community") {
    return {
      slug: e.slug,
      name: e.name,
      software: e.software ?? null,
      category: e.category,
      status: e.status,
      maintainer: e.maintainer ?? null,
      summary: e.summary ?? null,
      endpoint: e.endpoint ?? null,
      transport: e.transport ?? [],
      install,
      repo: e.repo ?? null,
      docs: e.docs ?? null,
      auth: e.auth ?? null,
      access: e.access ?? null,
      tools: e.tool_count ?? null,
      verifiedOn: e.verified_on ?? null,
      source: e.source ?? null,
      unverified: e.unverified ?? [],
    };
  }
  return {
    slug: e.slug,
    name: e.name,
    category: e.category,
    status: e.status,
    hosted: e.hosted?.hostable ? { url: e.hosted.url, headers: e.hosted.headers ?? [], readOnly: true } : null,
    summary: e.summary ?? null,
    auth: e.auth ?? null,
    site: e.site ?? null,
    apiDocs: e.docs ?? null,
    npmPackage: e.package ?? null,
    location: `${REPO_URL}/tree/main/${location}`,
    install,
    readOnlyTools: (e.tools ?? []).filter((t) => !t.write).length,
    writeTools: (e.tools ?? []).filter((t) => t.write).length,
    ...(withTools ? { tools: e.tools ?? [] } : {}),
  };
}

function installHint(e: CatalogueEntry, location: string): string {
  if (e.status === "official" || e.status === "community") {
    const parts = [];
    if (e.endpoint) parts.push(`Add the remote MCP server ${e.endpoint} as a connector in your client (auth: ${e.auth ?? "see docs"}).`);
    if (e.install) parts.push(`Or run it locally: ${e.install}.`);
    if (!parts.length) parts.push(`See ${e.docs ?? e.repo ?? e.source} for setup.`);
    if (e.status === "community") parts.push("Community server, not published by the vendor: review the code before giving it credentials.");
    return parts.join(" ");
  }
  if (e.status === "server") {
    const local = `Run locally: clone ${REPO_URL}, then in ${location}: npm install && npm run build, and run node dist/stdio.js. Read ${location}/README.md for the credentials it needs.`;
    if (!e.hosted?.hostable) return local;
    const h = e.hosted.headers?.length ? ` with your own credentials as headers ${e.hosted.headers.join(", ")}` : "";
    return `Hosted (read-only): ${e.hosted.url}${h}. ${local}`;
  }
  return `No server in this library. Read ${REPO_URL}/blob/main/${location}: how to reach the software and why there is no server.`;
}

/** Official servers first, then ours, then community, then guides: the library links to the vendor when it can. */
const RANK: Record<EntryStatus, number> = { official: 0, server: 1, community: 2, guide: 3 };

export function searchCatalogue(cat: Catalogue, query: string, status?: EntryStatus) {
  const words = fold(query).split(" ").filter(Boolean);
  const scored = cat.entries
    .filter((e) => !status || e.status === status)
    .map((e) => {
      const name = fold(`${e.name} ${e.slug} ${e.software ?? ""}`);
      const rest = fold(`${e.category} ${e.summary ?? ""} ${e.auth ?? ""} ${e.vendor ?? ""} ${e.maintainer ?? ""} ${(e.tools ?? []).map((t) => `${t.name} ${t.summary}`).join(" ")}`);
      let score = 0;
      for (const w of words) {
        if (name.includes(w)) score += 3;
        else if (rest.includes(w)) score += 1;
        else return { e, score: -1 };
      }
      return { e, score };
    })
    .filter((x) => x.score >= 0)
    .sort((a, b) => b.score - a.score || RANK[a.e.status] - RANK[b.e.status] || a.e.name.localeCompare(b.e.name));
  return scored.map((x) => x.e);
}
