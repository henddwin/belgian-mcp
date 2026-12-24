import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { DouanoClient, FileTokenStore } from "../src/client.js";
import { BASE_URL, makeClient, mockFetch } from "./helpers.js";

describe("DouanoClient", () => {
  it("builds the authorize URL on the company's own subdomain", () => {
    const c = makeClient(mockFetch({}).impl);
    const u = new URL(c.authorizationUrl("http://localhost:8765/oauth/callback", "st"));
    expect(u.origin).toBe(BASE_URL);
    expect(u.pathname).toBe("/authorize");
    expect(u.searchParams.get("client_id")).toBe("test-client");
    expect(u.searchParams.get("state")).toBe("st");
    expect(u.searchParams.get("response_type")).toBe("code");
  });

  it("exchanges a code and stores tokens in TOKEN_DIR/tokens.json", async () => {
    const f = mockFetch({ "POST /oauth/token": { access_token: "a", refresh_token: "r", expires_in: 3600 } });
    const c = makeClient(f.impl, {}, null);
    expect(c.hasTokens()).toBe(false);
    await c.exchangeCode("the-code", "http://localhost:8765/oauth/callback");
    expect(f.requests[0].body).toMatchObject({ grant_type: "authorization_code", code: "the-code", client_id: "test-client" });
    const saved = JSON.parse(readFileSync(c.fileStore.file, "utf8"));
    expect(saved.access_token).toBe("a");
    expect(saved.refresh_token).toBe("r");
  });

  it("refreshes an expired access token before calling the API", async () => {
    const f = mockFetch({
      "POST /oauth/token": { access_token: "access-2", refresh_token: "refresh-2", expires_in: 3600 },
      "GET /api/public/v1/core/products": { result: { data: [] } },
    });
    const c = makeClient(f.impl, {}, { access_token: "old", refresh_token: "refresh-1", expires_at: Date.now() - 1000 });
    await c.get("/api/public/v1/core/products", { page: 2, filter: "", is: undefined });
    expect(f.requests[0].body).toMatchObject({ grant_type: "refresh_token", refresh_token: "refresh-1" });
    const api = f.requests[1];
    expect(api.headers.Authorization).toBe("Bearer access-2");
    expect(api.url.searchParams.get("page")).toBe("2");
    expect(api.url.searchParams.has("filter")).toBe(false);
  });

  it("explains how to log in when no tokens are stored", async () => {
    const c = makeClient(mockFetch({}).impl, {}, null);
    await expect(c.get("/api/public/v1/core/products")).rejects.toThrow(/auth/);
  });

  it("only calls Public API paths", async () => {
    const c = makeClient(mockFetch({}).impl);
    await expect(c.get("/oauth/token")).rejects.toThrow(/\/api\/public\/v1\//);
    await expect(c.get("/api/public/v1/../../admin")).rejects.toThrow(/\.\./);
  });

  it("surfaces API errors with status", async () => {
    const c = makeClient(mockFetch({}).impl);
    await expect(c.get("/api/public/v1/core/nothing")).rejects.toThrow(/404/);
  });

  it("token store keeps state across instances", () => {
    const c = makeClient(mockFetch({}).impl);
    const again = new DouanoClient(c.config, mockFetch({}).impl);
    expect(again.hasTokens()).toBe(true);
    expect(new FileTokenStore(c.config.tokenDir).load()?.access_token).toBe("access-1");
  });
});
