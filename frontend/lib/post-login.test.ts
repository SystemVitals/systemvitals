import { describe, it, expect, beforeEach } from "vitest";
import { rememberPostLoginPath, takePostLoginPath } from "./post-login";

describe("post-login path", () => {
  beforeEach(() => sessionStorage.clear());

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
      sessionStorage.setItem("sv_post_login_next", raw);
      expect(takePostLoginPath()).toBeNull();
      expect(sessionStorage.getItem("sv_post_login_next")).toBeNull();
    },
  );

  it("does not store an unsafe path", () => {
    rememberPostLoginPath("//evil.com");
    expect(sessionStorage.getItem("sv_post_login_next")).toBeNull();
  });
});
