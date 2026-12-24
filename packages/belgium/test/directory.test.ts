import { describe, it, expect } from "vitest";
import { describeEntry, searchCatalogue, type Catalogue } from "../src/catalogue.js";

const cat: Catalogue = {
  generatedAt: "2026-12-24T00:00:00.000Z",
  entries: [
    { slug: "acme", name: "Acme", category: "Accounting", status: "guide", summary: "How to reach Acme" },
    { slug: "acme", name: "Acme community MCP", software: "Acme", category: "Accounting", status: "community", repo: "https://github.com/someone/acme-mcp", install: "npx -y acme-mcp", auth: "api-key" },
    { slug: "acme", name: "Acme MCP server", software: "Acme", category: "Accounting", status: "official", endpoint: "https://mcp.acme.example/mcp", auth: "oauth" },
    {
      slug: "books",
      name: "Books",
      category: "Accounting",
      status: "server",
      hosted: { hostable: true, url: "https://mcp.vandam.ai/books/mcp", kind: "account", headers: ["X-Books-Api-Key"], readOnly: true },
    },
  ],
};

describe("directory entries", () => {
  it("ranks the vendor's official server above community servers and guides", () => {
    expect(searchCatalogue(cat, "acme").map((e) => e.status)).toEqual(["official", "community", "guide"]);
  });

  it("filters by kind", () => {
    expect(searchCatalogue(cat, "acme", "community")).toHaveLength(1);
  });

  it("describes an official server by its endpoint", () => {
    const d = describeEntry(cat.entries[2]) as Record<string, unknown>;
    expect(d.endpoint).toBe("https://mcp.acme.example/mcp");
    expect(String(d.install)).toContain("https://mcp.acme.example/mcp");
  });

  it("warns that a community server is not the vendor's", () => {
    expect(String((describeEntry(cat.entries[1]) as Record<string, unknown>).install)).toMatch(/Community server/);
  });

  it("gives a library server's hosted URL and the headers to send", () => {
    const d = describeEntry(cat.entries[3]) as Record<string, any>;
    expect(d.hosted).toEqual({ url: "https://mcp.vandam.ai/books/mcp", headers: ["X-Books-Api-Key"], readOnly: true });
    expect(d.install).toContain("X-Books-Api-Key");
  });
});

describe("recipes on the hosted server", async () => {
  const { InMemoryTransport } = await import("@modelcontextprotocol/sdk/inMemory.js");
  const { Client } = await import("@modelcontextprotocol/sdk/client/index.js");
  const { createHostedServer } = await import("../src/hosted.js");

  async function call(name: string, args: Record<string, unknown>) {
    const s = createHostedServer({}, { allowWrite: false });
    const [a, b] = InMemoryTransport.createLinkedPair();
    const c = new Client({ name: "t", version: "0" });
    await s.connect(a);
    await c.connect(b);
    const r = (await c.callTool({ name, arguments: args })) as { content: { text: string }[]; isError?: boolean };
    return { ...r, data: JSON.parse(r.content[0].text) };
  }

  it("lists the bundled recipes and filters by server", async () => {
    const all = await call("belgium_list_recipes", {});
    expect(all.data.total).toBeGreaterThanOrEqual(10);
    expect(all.data.recipes[0].text).toBeUndefined();
    const ponto = await call("belgium_list_recipes", { server: "ponto" });
    expect(ponto.data.recipes.every((r: { servers: string[] }) => r.servers.includes("ponto"))).toBe(true);
  });

  it("returns one recipe's full text, and a clear error for an unknown slug", async () => {
    const r = await call("belgium_get_recipe", { slug: "paid-but-still-open" });
    expect(r.data.text).toContain("ponto");
    const miss = await call("belgium_get_recipe", { slug: "nope" });
    expect(miss.isError).toBe(true);
  });
});
