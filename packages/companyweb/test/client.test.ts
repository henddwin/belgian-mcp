import { describe, expect, it } from "vitest";
import { createHash } from "node:crypto";
import {
  CompanywebClient,
  CompanywebError,
  DEFAULT_BASE_URL,
  READ_OPERATIONS,
  UNSUPPORTED_OPERATIONS,
  brusselsDate,
  buildEnvelope,
  configFromEnv,
  loginHash,
  parseLanguage,
} from "../src/client.js";
import { TEST_CONFIG, makeClient, mockFetch, sentElementOrder, sentValue } from "./helpers.js";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { FIXTURES } from "./helpers.js";

const WSDL = JSON.parse(readFileSync(join(FIXTURES, "wsdl-operations.json"), "utf8"));

describe("login hash", () => {
  it("uses the Belgian calendar date", () => {
    expect(brusselsDate(new Date("2026-12-24T10:00:00Z"))).toBe("20261224");
    // 23:30 UTC on 24 December is already 25 December in Brussels.
    expect(brusselsDate(new Date("2026-12-24T23:30:00Z"))).toBe("20261225");
  });

  it("is sha1 of lower-cased date + login + password + secret", () => {
    const now = new Date("2026-12-24T10:00:00Z");
    const expected = createHash("sha1").update("20261224test-logintest-passwordabc-secret").digest("hex");
    expect(loginHash("Test-Login", "Test-Password", "ABC-Secret", now)).toBe(expected);
  });
});

describe("configuration", () => {
  it("reads env vars and defaults to read-only, English, the V2.0 endpoint", () => {
    const c = configFromEnv({ COMPANYWEB_LOGIN: " a ", COMPANYWEB_PASSWORD: "b" });
    expect(c.login).toBe("a");
    expect(c.allowWrite).toBe(false);
    expect(c.language).toBe("EN");
    expect(c.baseUrl).toBe(DEFAULT_BASE_URL);
    expect(configFromEnv({ COMPANYWEB_ALLOW_WRITE: "1" }).allowWrite).toBe(true);
    expect(configFromEnv({ COMPANYWEB_ALLOW_WRITE: "true" }).allowWrite).toBe(false);
  });

  it("rejects unknown languages", () => {
    expect(parseLanguage("fr")).toBe("FR");
    expect(() => parseLanguage("DE")).toThrow(/NL, FR or EN/);
  });

  it("names every missing credential and sends nothing", async () => {
    const fx = mockFetch();
    const cw = makeClient(fx.impl, { integratorSecret: "", serviceIntegrator: "" });
    await expect(cw.call("GetCompanyByVat", [])).rejects.toThrow(/COMPANYWEB_SERVICE_INTEGRATOR, COMPANYWEB_INTEGRATOR_SECRET are not set/);
    expect(fx.requests).toHaveLength(0);
  });
});

describe("SOAP requests", () => {
  it("known operations all exist in the WSDL", () => {
    for (const op of [...READ_OPERATIONS, ...UNSUPPORTED_OPERATIONS]) expect(WSDL.operations[op], op).toBeDefined();
  });

  it("sends the request elements in WSDL order with the documented SOAPAction", async () => {
    const fx = mockFetch();
    const cw = makeClient(fx.impl);
    await cw.call("GetCompanyByVat", [["CountryCode", "BE"], ["VatNumber", "0123456749"]]);
    const r = fx.requests[0];
    expect(r.url).toBe(DEFAULT_BASE_URL);
    expect(r.soapAction).toBe(WSDL.operations.GetCompanyByVat.soapAction);
    expect(sentElementOrder(r.body)).toEqual(WSDL.operations.GetCompanyByVat.request);
    expect(sentValue(r.body, "LoginHash")).toBe(loginHash(TEST_CONFIG.login, TEST_CONFIG.password, TEST_CONFIG.integratorSecret, new Date("2026-12-24T10:00:00Z")));
    expect(sentValue(r.body, "Language")).toBe("EN");
    expect(r.body).toContain('<GetCompanyByVat xmlns="ALaCarte"><request>');
  });

  it("escapes user input", () => {
    const xml = buildEnvelope("SearchCompanies", [["SearchTerm", `A&B <x> "q"`]]);
    expect(xml).toContain("<SearchTerm>A&amp;B &lt;x&gt; &quot;q&quot;</SearchTerm>");
  });

  it("refuses confirmations without COMPANYWEB_ALLOW_WRITE, and the add operations and unknown operations always", async () => {
    const fx = mockFetch();
    const cw = makeClient(fx.impl);
    const confirm: [string, any][] = [["PageSize", 5], ["ConfirmedCompanies", [["ConfirmedCompany", [["CountryCode", "BE"], ["RegistrationNumber", "0123456749"]]]]]];
    await expect(cw.call("Alerts_FetchBulk", confirm)).rejects.toThrow(/COMPANYWEB_ALLOW_WRITE=1/);
    const writer = makeClient(fx.impl, { allowWrite: true });
    await expect(writer.call("Alerts_AddListOfCompanies", [])).rejects.toThrow(/not supported by this server/);
    await expect(writer.call("Alerts_AddCompany", [])).rejects.toThrow(/not supported by this server/);
    await expect(cw.call("DeleteEverything", [])).rejects.toThrow(/not an operation this server knows/);
    expect(fx.requests).toHaveLength(0);
    // Without confirmations the same operation is a plain read.
    await cw.call("Alerts_FetchBulk", [["PageSize", 5]]);
    expect(fx.requests).toHaveLength(1);
  });

  it("caches identical read calls when asked", async () => {
    const fx = mockFetch();
    const cw = makeClient(fx.impl, { cacheSeconds: 60 });
    await cw.call("GetCompanyByVat", [["CountryCode", "BE"], ["VatNumber", "0123456749"]], { cache: true });
    await cw.call("GetCompanyByVat", [["CountryCode", "BE"], ["VatNumber", "0123456749"]], { cache: true });
    expect(fx.requests).toHaveLength(1);
  });
});

describe("errors surface status and message", () => {
  it("a non-zero StatusCode becomes an error with Companyweb's message", async () => {
    const fx = mockFetch({ GetCompanyByVat: "StatusError" });
    const cw = makeClient(fx.impl);
    const err = await cw.call("GetCompanyByVat", []).catch((e) => e);
    expect(err).toBeInstanceOf(CompanywebError);
    expect(err.message).toBe("Companyweb status 101 in GetCompanyByVat: Invalid login");
    expect(err.statusCode).toBe(101);
  });

  it("a SOAP fault reports the HTTP status and the fault string", async () => {
    const fx = mockFetch({ GetCompanyByVat: "Fault" });
    const cw = makeClient(fx.impl);
    await expect(cw.call("GetCompanyByVat", [])).rejects.toThrow("Companyweb returned HTTP 500 for GetCompanyByVat: Server was unable to process request.");
  });

  it("an HTTP error without a fault reports the status", async () => {
    const impl = (async () => new Response("<html>Bad gateway</html>", { status: 502 })) as unknown as typeof fetch;
    const cw = new CompanywebClient({ ...makeClient(impl).config });
    await expect(cw.call("SearchCompanies", [])).rejects.toThrow("Companyweb returned HTTP 502 for SearchCompanies: Bad gateway");
  });

  it("never puts the password or secret in an error", async () => {
    const fx = mockFetch({ GetCompanyByVat: "StatusError" });
    const err = await makeClient(fx.impl).call("GetCompanyByVat", []).catch((e) => e);
    expect(err.message).not.toContain(TEST_CONFIG.password);
    expect(err.message).not.toContain(TEST_CONFIG.integratorSecret);
  });
});
