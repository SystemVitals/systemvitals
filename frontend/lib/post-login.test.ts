import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { rememberPostLoginPath, takePostLoginPath } from "./post-login";

describe("post-login path", () => {
  beforeEach(() => {
    sessionStorage.clear();
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-18T12:00:00Z"));
  });
  afterEach(() => vi.useRealTimers());

  it("returns a fresh entry just under 10 minutes old", () => {
    rememberPostLoginPath("/oauth/consent?request=abc");
    vi.advanceTimersByTime(599_000);
    expect(takePostLoginPath()).toBe("/oauth/consent?request=abc");
  });

  it("returns null for an entry older than 10 minutes and clears it", () => {
    rememberPostLoginPath("/oauth/consent?request=abc");
    vi.advanceTimersByTime(601_000);
    expect(takePostLoginPath()).toBeNull();
    expect(sessionStorage.getItem("sv_post_login_next")).toBeNull();
  });

  it.each(["not json", "/oauth/consent?request=abc", "{}", '{"path":1,"savedAt":"x"}', "null"])(
    "returns null for malformed entry %j and clears it",
    (raw) => {
      sessionStorage.setItem("sv_post_login_next", raw);
      expect(takePostLoginPath()).toBeNull();
      expect(sessionStorage.getItem("sv_post_login_next")).toBeNull();
    },
  );

  it("rejects an unsafe path inside a fresh entry", () => {
    sessionStorage.setItem(
      "sv_post_login_next",
      JSON.stringify({ path: "//evil.com", savedAt: Date.now() }),
    );
    expect(takePostLoginPath()).toBeNull();
  });

  it("returns a remembered safe path once, then clears it", () => {
    rememberPostLoginPath("/oauth/consent?request=abc");
    expect(takePostLoginPath()).toBe("/oauth/consent?request=abc");
    expect(takePostLoginPath()).toBeNull();
  });

  it("returns null when nothing was remembered", () => {
    expect(takePostLoginPath()).toBeNull();
  });

  it.each(["//evil.com", "https://evil.com", "/\\evil.com", "evil", ""])(
    "rejects %j and still clears the key",
    (raw) => {
      sessionStorage.setItem(
        "sv_post_login_next",
        JSON.stringify({ path: raw, savedAt: Date.now() }),
      );
      expect(takePostLoginPath()).toBeNull();
      expect(sessionStorage.getItem("sv_post_login_next")).toBeNull();
    },
  );

  it("does not store an unsafe path", () => {
    rememberPostLoginPath("//evil.com");
    expect(sessionStorage.getItem("sv_post_login_next")).toBeNull();
  });
});
