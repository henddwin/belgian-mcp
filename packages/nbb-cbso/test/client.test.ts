import { describe, expect, it } from "vitest";
import { CbsoClient, CbsoError, configFromEnv, describeError, parseEnterpriseNumber, resolveBaseUrl, unzip } from "../src/client.js";
import { TEST_KEY, fixture, makeCbso, makeZip, mockFetch } from "./helpers.js";

const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

describe("enterprise numbers", () => {
  it("accepts the documented NBB number in every common spelling", () => {
    for (const s of ["0203.201.340", "BE 0203 201 340", "BE0203201340", "203201340"]) {
      const p = parseEnterpriseNumber(s);
      expect(p.valid).toBe(true);
      expect(p.number).toBe("0203201340");
      expect(p.formatted).toBe("0203.201.340");
    }
  });
  it("rejects a wrong check digit with the expected digits", () => {
    const p = parseEnterpriseNumber("0203.201.341");
    expect(p.valid).toBe(false);
    expect(p.reason).toMatch(/40/);
  });
});

describe("configuration", () => {
  it("uses the production host by default and the documented test host for uat", () => {
    expect(resolveBaseUrl({})).toBe("https://ws.cbso.nbb.be");
    expect(resolveBaseUrl({ NBB_CBSO_ENV: "uat" })).toBe("https://ws.uat2.cbso.nbb.be");
    expect(() => resolveBaseUrl({ NBB_CBSO_ENV: "staging" })).toThrow(/Unknown NBB_CBSO_ENV/);
  });
  it("reads keys from the environment", () => {
    const c = configFromEnv({ NBB_CBSO_SUBSCRIPTION_KEY: " k1 ", NBB_CBSO_CACHE_SECONDS: "0" });
    expect(c.subscriptionKey).toBe("k1");
    expect(c.extractsKey).toBe("");
    expect(c.cacheSeconds).toBe(0);
    expect(c.timeoutMs).toBe(120_000);
  });
});

describe("requests", () => {
  it("lists references with the documented path, headers and year parameter", async () => {
    const { impl, requests } = mockFetch({ "/authentic/legalEntity/0203201340/references": { body: fixture("references-documented-sample.json") } });
    const refs = await makeCbso(impl).listReferences("BE 0203.201.340", 2020);
    expect(refs[0].ReferenceNumber).toBe("2021-00000148");
    const r = requests[0];
    expect(r.url.origin + r.url.pathname).toBe("https://ws.cbso.nbb.be/authentic/legalEntity/0203201340/references");
    expect(r.url.searchParams.get("year")).toBe("2020");
    expect(r.headers["NBB-CBSO-Subscription-Key"]).toBe(TEST_KEY);
    expect(r.headers.Accept).toBe("application/json");
    expect(r.headers["X-Request-Id"]).toMatch(UUID_V4);
    expect(r.method).toBe("GET");
  });

  it("sends a fresh X-Request-Id per request", async () => {
    const { impl, requests } = mockFetch({ "/authentic/legalEntity/0203201340/references": { body: "[]" } });
    const c = makeCbso(impl);
    await c.listReferences("0203201340");
    await c.listReferences("0203201340");
    expect(requests[0].headers["X-Request-Id"]).not.toBe(requests[1].headers["X-Request-Id"]);
  });

  it("asks JSON-XBRL and PDF of a deposit through the Accept header", async () => {
    const { impl, requests } = mockFetch({
      "/authentic/deposit/2025-90000003/accountingData application/x.jsonxbrl": { body: fixture("accountingData-synthetic.json"), contentType: "application/x.jsonxbrl" },
      "/authentic/deposit/2025-90000003/accountingData application/pdf": { body: Buffer.from("%PDF-1.4 synthetic"), contentType: "application/pdf" },
    });
    const c = makeCbso(impl);
    expect((await c.getAccountingData("2025-90000003")).EnterpriseName).toBe("Voorbeeld Bakkerij BV");
    expect((await c.getPdf("2025-90000003")).toString()).toBe("%PDF-1.4 synthetic");
    expect(requests.map((r) => r.headers.Accept)).toEqual(["application/x.jsonxbrl", "application/pdf"]);
  });

  it("refuses an invalid enterprise number before any request", async () => {
    const { impl, requests } = mockFetch({});
    await expect(makeCbso(impl).listReferences("0203.201.341")).rejects.toThrow(/not a valid Belgian enterprise number/);
    expect(requests).toHaveLength(0);
  });

  it("explains a missing key without calling the NBB", async () => {
    const { impl, requests } = mockFetch({});
    await expect(makeCbso(impl, { subscriptionKey: "" }).listReferences("0203201340")).rejects.toThrow(/NBB_CBSO_SUBSCRIPTION_KEY is not set/);
    await expect(makeCbso(impl, { extractsKey: "" }).listDailyReferences("2026-12-01")).rejects.toThrow(/NBB_CBSO_EXTRACTS_SUBSCRIPTION_KEY/);
    expect(requests).toHaveLength(0);
  });

  it("uses the Extracts key for daily lists and reads the zip", async () => {
    const zip = makeZip([{ name: "references.json", data: fixture("references-synthetic.json") }]);
    const { impl, requests } = mockFetch({ "/extracts/batch/2026-12-01/references": { body: zip, contentType: "application/x.zip+json" } });
    const list = await makeCbso(impl).listDailyReferences("2026-12-01");
    expect(list).toHaveLength(4);
    expect(requests[0].headers["NBB-CBSO-Subscription-Key"]).toBe("test-extracts-key-not-real");
    expect(requests[0].headers.Accept).toBe("application/x.zip+json");
  });
});

describe("errors", () => {
  it("surfaces HTTP status and the problem+json message and violations", async () => {
    const { impl } = mockFetch({
      "/authentic/legalEntity/0123456749/references": { status: 400, body: fixture("problem-400-synthetic.json"), contentType: "application/problem+json" },
    });
    const err: CbsoError = await makeCbso(impl).listReferences("0123456749", 2040).catch((e) => e);
    expect(err).toBeInstanceOf(CbsoError);
    expect(err.status).toBe(400);
    expect(err.message).toMatch(/HTTP 400: Bad Request \| year: must be less than or equal to the current year/);
  });

  it("adds a hint for 401, 404 and 429", () => {
    const gw = Buffer.from(JSON.stringify({ statusCode: 401, message: "Access denied due to invalid subscription key." }));
    expect(describeError(401, gw, null, "authentic")).toMatch(/invalid subscription key.*NBB_CBSO_SUBSCRIPTION_KEY/);
    expect(describeError(404, Buffer.from(""), null, "authentic")).toMatch(/HTTP 404 without a message.*4 April 2022/);
    expect(describeError(429, Buffer.from("busy"), "30", "extracts")).toMatch(/busy.*Retry after 30 seconds/);
  });

  it("rejects a PDF answer that is not a PDF", async () => {
    const { impl } = mockFetch({ "/authentic/deposit/2025-90000003/accountingData": { body: "<html>", contentType: "text/html" } });
    await expect(makeCbso(impl).getPdf("2025-90000003")).rejects.toThrow(/not a PDF/);
  });

  it("never puts the key in an error message", async () => {
    const { impl } = mockFetch({ "/authentic/legalEntity/0203201340/references": { status: 500, body: "{}" } });
    const err: Error = await makeCbso(impl).listReferences("0203201340").catch((e) => e);
    expect(err.message).not.toContain(TEST_KEY);
  });
});

describe("unzip", () => {
  it("reads deflated entries and refuses non-zip data", () => {
    const zip = makeZip([{ name: "a.json", data: "[1]" }, { name: "b.json", data: "[2,3]" }]);
    expect(unzip(zip).map((e) => e.data.toString())).toEqual(["[1]", "[2,3]"]);
    expect(() => unzip(Buffer.from("not a zip at all, definitely not"))).toThrow(/not a zip/);
  });
});

describe("cache", () => {
  it("answers a repeated question from the cache", async () => {
    const { impl, requests } = mockFetch({ "/authentic/legalEntity/0203201340/references": { body: "[]" } });
    const c: CbsoClient = makeCbso(impl, { cacheSeconds: 60 });
    await c.listReferences("0203201340");
    await c.listReferences("0203.201.340");
    expect(requests).toHaveLength(1);
  });
});
