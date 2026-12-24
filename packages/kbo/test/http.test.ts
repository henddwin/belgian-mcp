import { describe, expect, it } from "vitest";
import { isAuthorized, MIN_KEY_LENGTH } from "../src/http.js";

const KEY = "k".repeat(MIN_KEY_LENGTH);

describe("HTTP access key", () => {
  it("accepts the key as a Bearer token or as the path segment", () => {
    expect(isAuthorized(KEY, `Bearer ${KEY}`, undefined)).toBe(true);
    expect(isAuthorized(KEY, undefined, KEY)).toBe(true);
  });

  it("rejects a wrong or missing key", () => {
    expect(isAuthorized(KEY, "Bearer wrong-key-wrong-key", undefined)).toBe(false);
    expect(isAuthorized(KEY, undefined, "wrong-key-wrong-key")).toBe(false);
    expect(isAuthorized(KEY, undefined, undefined)).toBe(false);
    expect(isAuthorized(KEY, KEY, undefined)).toBe(false); // no "Bearer " prefix
  });

  it("fails closed when the configured key is empty or too short", () => {
    expect(isAuthorized("", "Bearer ", "")).toBe(false);
    const short = "s".repeat(MIN_KEY_LENGTH - 1);
    expect(isAuthorized(short, `Bearer ${short}`, short)).toBe(false);
  });
});
