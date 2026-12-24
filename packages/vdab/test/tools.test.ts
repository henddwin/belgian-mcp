import { describe, expect, it } from "vitest";
import { TOOL_NAMES } from "../src/tools.js";
import { TEST_KEY, assertDocumented, callJson, connect, makeVdab, mockFetch, type Route } from "./helpers.js";

const ROUTES: [RegExp, Route | string][] = [
  [/\/competent\/v2\/releases$/, "releases"],
  [/\/competent\/v2\/releases\/[^/]+$/, "release"],
  [/\/competent\/v2\/search(\/[^/]+)?$/, "search"],
  [/\/releases\/[^/]+\/softskills$/, "softskills"],
  [/\/releases\/[^/]+\/technicalcompetences\/[^/]+$/, "technicalcompetence"],
  [/\/occupationalprofiles\/used$/, "used"],
  [/\/releases\/[^/]+\/deltas$/, "deltas"],
  [/\/evenementen\/v1\/evenementen$/, "events"],
];

async function setup(routes = ROUTES) {
  const fx = mockFetch(routes);
  const vdab = makeVdab(fx.impl);
  const client = await connect(vdab);
  return { fx, vdab, client };
}

describe("tool registry", () => {
  it("exposes exactly the read-only tools, all annotated readOnly and not destructive", async () => {
    const { client } = await setup();
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual([...TOOL_NAMES].sort());
    for (const t of tools) {
      expect(t.annotations?.readOnlyHint, t.name).toBe(true);
      expect(t.annotations?.destructiveHint, t.name).toBe(false);
      expect(t.annotations?.openWorldHint, t.name).toBe(true);
      expect(t.description!.startsWith("Writes:"), t.name).toBe(false);
    }
  });

  it("has no write tools even when VDAB_ALLOW_WRITE=1", async () => {
    process.env.VDAB_ALLOW_WRITE = "1";
    try {
      const { client } = await setup();
      const { tools } = await client.listTools();
      expect(tools).toHaveLength(TOOL_NAMES.length);
    } finally {
      delete process.env.VDAB_ALLOW_WRITE;
    }
  });
});

describe("requests", () => {
  it("send the key as X-IBM-Client-Id, only GET, and never put the key in the URL", async () => {
    const { client, fx } = await setup();
    await callJson(client, "vdab_get_competent_release");
    expect(fx.requests).toHaveLength(1);
    const r = fx.requests[0];
    expect(r.method).toBe("GET");
    expect(r.headers["X-IBM-Client-Id"]).toBe(TEST_KEY);
    expect(r.headers.Accept).toContain("application/hal+json");
    expect(r.url).toBe("https://api.vdab.be/services/opendata/competent/v2/releases/current");
    expect(r.url).not.toContain(TEST_KEY);
  });
});

describe("vdab_list_competent_releases / vdab_get_competent_release", () => {
  it("lists release numbers", async () => {
    const { client, fx } = await setup();
    const { isError, data } = await callJson(client, "vdab_list_competent_releases", { size: 50 });
    expect(isError).toBe(false);
    expect(data.releases).toEqual(["3.22", "3.23"]);
    expect(data.page.totalElements).toBe(2);
    expect(fx.requests[0].url).toContain("/releases?size=50");
    assertDocumented(fx.requests, expect);
  });

  it("gets one release and drops nulls", async () => {
    const { client, fx } = await setup();
    const { data } = await callJson(client, "vdab_get_competent_release", { releaseNumber: "3.23", showRome3Details: true });
    expect(data.release.number).toBe("3.23");
    expect(data.release.previousRelease).toBe("3.22");
    expect("nextRelease" in data.release).toBe(false);
    expect(data.links.self).toBe("https://example.test/releases/3.23");
    expect(fx.requests[0].url).toContain("/releases/3.23?showRome3Details=true");
    assertDocumented(fx.requests, expect);
  });

  it("rejects a release number that is not 'current' or numeric", async () => {
    const { client, fx } = await setup();
    const res: any = await client.callTool({ name: "vdab_get_competent_release", arguments: { releaseNumber: "../x" } });
    expect(res.isError).toBe(true);
    expect(fx.requests).toHaveLength(0);
  });
});

describe("vdab_search_competent", () => {
  it("searches with repeated entityTypes and returns flat hits", async () => {
    const { client, fx } = await setup();
    const { isError, data } = await callJson(client, "vdab_search_competent", {
      searchValue: "verpleegkundige",
      entityTypes: ["OCCUPATIONAL_PROFILE", "ALTERNATIVE_NAME"],
      language: "nl",
    });
    expect(isError).toBe(false);
    expect(data.results[0]).toEqual({
      id: "cee9ee58-43a9-4300-b6c4-8bf1f7b59c28",
      entityType: "OCCUPATIONAL_PROFILE",
      code: "OP-202",
      title: { nl: "Verpleegkundige", fr: "Infirmier" },
      releaseNumber: "3.23",
      usedInOccupationalProfiles: true,
      highlight: "<em>Verpleegkundige</em>",
    });
    const u = new URL(fx.requests[0].url);
    expect(u.pathname).toBe("/services/opendata/competent/v2/search");
    expect(u.searchParams.get("searchValue")).toBe("verpleegkundige");
    expect(u.searchParams.getAll("entityTypes")).toEqual(["OCCUPATIONAL_PROFILE", "ALTERNATIVE_NAME"]);
    assertDocumented(fx.requests, expect);
  });

  it("looks up several IDs with a comma separated path", async () => {
    const { client, fx } = await setup();
    const { isError, data } = await callJson(client, "vdab_get_competent_by_ids", {
      ids: ["cee9ee58-43a9-4300-b6c4-8bf1f7b59c28", "00000000-0000-4000-8000-000000000001"],
    });
    expect(isError).toBe(false);
    expect(data.results).toHaveLength(2);
    expect(new URL(fx.requests[0].url).pathname).toBe(
      "/services/opendata/competent/v2/search/cee9ee58-43a9-4300-b6c4-8bf1f7b59c28,00000000-0000-4000-8000-000000000001",
    );
    assertDocumented(fx.requests, expect);
  });
});

describe("building blocks", () => {
  it("lists soft skills with lang and the used filter, without per-item links", async () => {
    const { client, fx } = await setup();
    const { isError, data } = await callJson(client, "vdab_list_competent_items", {
      type: "softskills",
      size: 2,
      lang: ["nl", "fr"],
      usedInOccupationalProfiles: "ALL",
    });
    expect(isError).toBe(false);
    expect(data.page).toEqual({ number: 0, size: 2, totalElements: 40, totalPages: 20 });
    expect(data.items[0]).toEqual({
      id: "00000000-0000-4000-8000-000000000007",
      code: "7",
      title: { nl: "Samenwerken om tot een gezamenlijk resultaat te komen" },
      description: { nl: "Synthetische omschrijving" },
    });
    const u = new URL(fx.requests[0].url);
    expect(u.pathname).toBe("/services/opendata/competent/v2/releases/current/softskills");
    expect(u.searchParams.getAll("lang")).toEqual(["nl", "fr"]);
    expect(u.searchParams.get("usedInOccupationalProfiles")).toBe("ALL");
    assertDocumented(fx.requests, expect);
  });

  it("returns an empty list for a page without _embedded (Spring HATEOAS leaves it out when empty)", async () => {
    const fx = mockFetch([[/\/releases\/[^/]+\/knowledges$/, "empty-page"]]);
    const client = await connect(makeVdab(fx.impl));
    const { isError, data } = await callJson(client, "vdab_list_competent_items", { type: "knowledges", page: 9 });
    expect(isError).toBe(false);
    expect(data.items).toEqual([]);
    expect(data.page.totalElements).toBe(0);
    assertDocumented(fx.requests, expect);
  });

  it("surfaces a 403 with VDAB's message and a subscription hint", async () => {
    const fx = mockFetch([[/\/evenementen$/, { status: 403, fixture: "error-events-403" }]]);
    const client = await connect(makeVdab(fx.impl));
    const { isError, data } = await callJson(client, "vdab_list_events");
    expect(isError).toBe(true);
    expect(data.error).toMatch(/HTTP 403: Geen toegang\. API key vereist\./);
    expect(data.error).toMatch(/not be subscribed/);
  });

  it("refuses the used filter where VDAB does not document it", async () => {
    const { client, fx } = await setup();
    const { isError, data } = await callJson(client, "vdab_list_competent_items", { type: "skills", usedInOccupationalProfiles: "USED" });
    expect(isError).toBe(true);
    expect(data.error).toMatch(/not supported for skills/);
    expect(fx.requests).toHaveLength(0);
  });

  it("gets a technical competence with its skill, knowledge and indicators (VDAB's documented sample)", async () => {
    const { client, fx } = await setup();
    const { isError, data } = await callJson(client, "vdab_get_competent_item", {
      type: "technicalcompetences",
      id: "ba60a51e-6813-4926-ab95-f02171a2fe54",
    });
    expect(isError).toBe(false);
    expect(data.item.code).toBe("CP-18721");
    expect(data.item.skill.description).toEqual({
      nl: "Voedselveilig en hygiënisch werken",
      fr: "Travailler selon les directives de sécurité alimentaire et d'hygiène",
    });
    expect(data.item.knowledgeItems.map((k: any) => k.code)).toEqual(["KN-7901", "KN-3839"]);
    expect(data.item.behaviouralIndicators).toHaveLength(2);
    expect(data.links.usedInOccupationalProfiles).toMatch(/occupationalprofiles\/used$/);
    assertDocumented(fx.requests, expect);
  });

  it("does not send lang to the alternative name detail, which has no such parameter", async () => {
    const { client, fx } = await setup([[/alternativenames\/[^/]+$/, "release"]]);
    await callJson(client, "vdab_get_competent_item", { type: "alternativenames", id: "abc-1", lang: ["nl"] });
    expect(new URL(fx.requests[0].url).search).toBe("");
    assertDocumented(fx.requests, expect);
  });

  it("checks whether an item is used in an occupational profile", async () => {
    const { client, fx } = await setup();
    const { data } = await callJson(client, "vdab_check_competent_usage", {
      type: "technicalcompetences",
      id: "ba60a51e-6813-4926-ab95-f02171a2fe54",
      releaseNumber: "3.23",
    });
    expect(data.usedInOccupationalProfiles).toBe(true);
    assertDocumented(fx.requests, expect);
  });

  it("lists release changes filtered by type", async () => {
    const { client, fx } = await setup();
    const { data } = await callJson(client, "vdab_list_competent_changes", { entityType: "SKILL" });
    expect(data.items[1].operation).toBe("REPLACE");
    expect(data.items[1].replacements[0].mostLikely).toBe(true);
    expect("mostLikely" in data.items[0].source).toBe(false);
    expect(new URL(fx.requests[0].url).searchParams.get("entityType")).toBe("SKILL");
    assertDocumented(fx.requests, expect);
  });
});

describe("vdab_list_events", () => {
  it("returns sessions sorted by date", async () => {
    const { client, fx } = await setup();
    const { isError, data } = await callJson(client, "vdab_list_events");
    expect(isError).toBe(false);
    expect(data.totalFromVdab).toBe(3);
    expect(data.sessions.map((s: any) => s.sessionId)).toEqual([1002, 1001, 1003]);
    expect(fx.requests[0].url).toBe("https://api.vdab.be/services/opendata/evenementen/v1/evenementen");
    expect(fx.requests[0].headers.Accept).toBe("application/json");
    assertDocumented(fx.requests, expect);
  });

  it("passes organiser filters to VDAB and applies place, text and date filters locally", async () => {
    const { client, fx } = await setup();
    const { data } = await callJson(client, "vdab_list_events", {
      companyId: "comp-test-1",
      text: "jobbeurs",
      locality: "gent",
      fromDate: "2027-01-01",
      toDate: "2027-01-31",
    });
    expect(data.matched).toBe(1);
    expect(data.sessions[0]).toMatchObject({ sessionId: 1001, postalCode: "9000", online: false });
    const u = new URL(fx.requests[0].url);
    expect(u.searchParams.get("company_id")).toBe("comp-test-1");
    assertDocumented(fx.requests, expect);
  });

  it("filters online sessions and truncates to the limit", async () => {
    const { client } = await setup();
    const online = await callJson(client, "vdab_list_events", { online: true });
    expect(online.data.sessions.map((s: any) => s.sessionId)).toEqual([1002]);
    const limited = await callJson(client, "vdab_list_events", { limit: 1 });
    expect(limited.data).toMatchObject({ matched: 3, returned: 1, truncated: true });
  });
});
