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

export interface CatalogueEntry {
  slug: string;
  name: string;
  category: string;
  site?: string;
  status: "server" | "guide";
  auth?: string;
  summary?: string;
  docs?: string;
  package?: string;
  path?: string;
  tools?: CatalogueTool[];
}

export interface Catalogue {
  generatedAt: string;
  entries: CatalogueEntry[];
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
  const install =
    e.status === "server"
      ? `Clone ${REPO_URL}, then in ${location}: npm install && npm run build, and run node dist/stdio.js (stdio) or node dist/http.js (HTTP). Read ${location}/README.md for the credentials it needs.`
      : `No server in this library yet. Read ${REPO_URL}/blob/main/${location}: it says whether an official or community MCP server exists and how to call the API.`;
  return {
    slug: e.slug,
    name: e.name,
    category: e.category,
    status: e.status,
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

export function searchCatalogue(cat: Catalogue, query: string, status?: "server" | "guide") {
  const words = fold(query).split(" ").filter(Boolean);
  const scored = cat.entries
    .filter((e) => !status || e.status === status)
    .map((e) => {
      const name = fold(`${e.name} ${e.slug}`);
      const rest = fold(`${e.category} ${e.summary ?? ""} ${e.auth ?? ""} ${(e.tools ?? []).map((t) => `${t.name} ${t.summary}`).join(" ")}`);
      let score = 0;
      for (const w of words) {
        if (name.includes(w)) score += 3;
        else if (rest.includes(w)) score += 1;
        else return { e, score: -1 };
      }
      return { e, score };
    })
    .filter((x) => x.score >= 0)
    .sort((a, b) => b.score - a.score || a.e.name.localeCompare(b.e.name));
  return scored.map((x) => x.e);
}
