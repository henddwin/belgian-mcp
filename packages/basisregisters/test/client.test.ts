import { describe, expect, it } from "vitest";
import { BasisregistersError, buildQuery, configFromEnv, describeError } from "../src/client.js";
import { makeClient, mockFetch } from "./helpers.js";

describe("configFromEnv", () => {
  it("defaults to the official hosts and anonymous access", () => {
    const c = configFromEnv({});
    expect(c.registerBaseUrl).toBe("https://api.basisregisters.vlaanderen.be");
    expect(c.geoBaseUrl).toBe("https://geo.api.vlaanderen.be");
    expect(c.apiKey).toBe("");
  });

  it("refuses non-https overrides", () => {
    expect(() => configFromEnv({ BASISREGISTERS_BASE_URL: "http://example.test" })).toThrow(/https/);
    expect(() => configFromEnv({ BASISREGISTERS_GEO_BASE_URL: "not a url" })).toThrow(/not a valid URL/);
  });
});

describe("buildQuery", () => {
  it("drops empty values", () => {
    expect(buildQuery({ a: "x", b: undefined, c: "", d: 0, e: null })).toBe("?a=x&d=0");
    expect(buildQuery({})).toBe("");
  });
});

describe("requests", () => {
  it("sends Accept application/json and the API key only to the register host", async () => {
    const { impl, requests } = mockFetch((url) => ({ fixture: url.host.startsWith("geo") ? "geo-empty" : "adres-602422" }));
    const br = makeClient(impl, { apiKey: "test-key-not-real" });
    await br.register("/v2/adressen/602422");
    await br.geo("/geolocation/v4/Location", { q: "x y" });
    expect(requests[0].headers["x-api-key"]).toBe("test-key-not-real");
    expect(requests[0].headers.Accept).toBe("application/json");
    expect(requests[1].headers["x-api-key"]).toBeUndefined();
    expect(requests[1].url.searchParams.get("q")).toBe("x y");
  });

  it("sends no API key header when none is configured", async () => {
    const { impl, requests } = mockFetch(() => ({ fixture: "adres-602422" }));
    await makeClient(impl).register("/v2/adressen/602422");
    expect(requests[0].headers["x-api-key"]).toBeUndefined();
  });

  it("surfaces status and the vendor's validation message", async () => {
    const { impl } = mockFetch(() => ({ status: 400, fixture: "adresmatch-bad" }));
    const err = await makeClient(impl).register("/v2/adresmatch", { straatnaam: "Korenmarkt" }).catch((e) => e);
    expect(err).toBeInstanceOf(BasisregistersError);
    expect(err.status).toBe(400);
    expect(err.message).toMatch(/HTTP 400/);
    expect(err.message).toMatch(/Gelieve minstens één van de volgende velden/);
    expect(err.message).toMatch(/code 15/);
  });

  it("surfaces plain-text errors from the CaPaKey service", async () => {
    const { impl } = mockFetch(() => ({ status: 404, fixture: "capakey-notfound.txt", contentType: "text/plain" }));
    const err = await makeClient(impl).geo("/capakey/v2/parcel/99999X9999/00A000").catch((e) => e);
    expect(err.message).toMatch(/Geopunt .* HTTP 404: notfound:Wrong departmentCode/);
  });

  it("retries once on 429, then reports the limit with a hint", async () => {
    const one = mockFetch((_u, n) => (n === 1 ? { status: 429, fixture: "synthetic-429" } : { fixture: "adres-602422" }));
    const data = await makeClient(one.impl).register("/v2/adressen/602422");
    expect(data.huisnummer).toBe("10");
    expect(one.requests).toHaveLength(2);

    const always = mockFetch(() => ({ status: 429, fixture: "synthetic-429" }));
    const err = await makeClient(always.impl).register("/v2/adressen/602422").catch((e) => e);
    expect(always.requests).toHaveLength(2);
    expect(err.status).toBe(429);
    expect(err.message).toMatch(/BASISREGISTERS_API_KEY/);
  });

  it("reports network failures clearly", async () => {
    const impl = (async () => {
      throw new Error("getaddrinfo ENOTFOUND");
    }) as unknown as typeof fetch;
    await expect(makeClient(impl).register("/v2/gemeenten")).rejects.toThrow(/could not be reached \(getaddrinfo ENOTFOUND\)/);
  });
});

describe("describeError", () => {
  it("joins title and detail", () => {
    const msg = describeError("register", 404, "Not Found", { title: "Er heeft zich een fout voorgedaan!", detail: "Onbestaand adres." }, "");
    expect(msg).toBe("Basisregisters Vlaanderen returned HTTP 404: Er heeft zich een fout voorgedaan. Onbestaand adres.");
  });

  it("reads the ASP.NET {Message} body that Geopunt sends on a server error", () => {
    const msg = describeError("geo", 500, "Internal Server Error", { Message: "An error has occurred." }, "");
    expect(msg).toBe("Geopunt (geo.api.vlaanderen.be) returned HTTP 500: An error has occurred.");
  });
});
