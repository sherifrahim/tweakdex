import { describe, expect, it } from "vitest";
import { allowedEmailsFromEnv, decideWall, isApiPath, isEmailAllowed, isPublicPath, parseAllowedEmails } from "./access";

const allowed = parseAllowedEmails(" Owner@Example.com , second@example.org,,not-an-email ");

describe("parseAllowedEmails", () => {
  it("trims, lowercases and drops blanks and non-addresses", () => {
    expect([...allowed].sort()).toEqual(["owner@example.com", "second@example.org"]);
    expect(parseAllowedEmails(undefined).size).toBe(0);
    expect(parseAllowedEmails("").size).toBe(0);
    expect(allowedEmailsFromEnv({}).size).toBe(0);
    expect(allowedEmailsFromEnv({ ALLOWED_EMAILS: "a@b.co" }).has("a@b.co")).toBe(true);
  });
});

describe("isEmailAllowed", () => {
  it("matches case-insensitively", () => {
    expect(isEmailAllowed("OWNER@example.COM", allowed)).toBe(true);
    expect(isEmailAllowed(" second@example.org ", allowed)).toBe(true);
  });
  it("fails closed", () => {
    expect(isEmailAllowed("someone@example.com", allowed)).toBe(false);
    expect(isEmailAllowed(null, allowed)).toBe(false);
    expect(isEmailAllowed("", allowed)).toBe(false);
    expect(isEmailAllowed("owner@example.com", new Set())).toBe(false);
    // A look-alike that only contains an allowed address is not allowed.
    expect(isEmailAllowed("owner@example.com.evil.test", allowed)).toBe(false);
  });
});

describe("isPublicPath", () => {
  it("opens only the sign-in flow and the denied page", () => {
    for (const p of ["/sign-in", "/sign-in/", "/auth/callback", "/auth/sign-out", "/access-denied"]) expect(isPublicPath(p)).toBe(true);
    for (const p of ["/", "/apps", "/admin", "/api/v1/apps", "/api/health", "/sign-in-x", "/sign-in/extra", "/auth", "/auth/other"]) {
      expect(isPublicPath(p)).toBe(false);
    }
  });
});

describe("decideWall", () => {
  const owner = { email: "owner@example.com" };
  it("sends signed-out visitors to sign-in on every walled path", () => {
    expect(decideWall({ pathname: "/", user: null, allowed })).toBe("sign_in");
    expect(decideWall({ pathname: "/api/v1/apps", user: null, allowed })).toBe("sign_in");
  });
  it("denies signed-in accounts outside the list", () => {
    expect(decideWall({ pathname: "/apps", user: { email: "other@example.com" }, allowed })).toBe("deny");
    expect(decideWall({ pathname: "/apps", user: { email: null }, allowed })).toBe("deny");
  });
  it("lets allowed accounts through and keeps public paths open", () => {
    expect(decideWall({ pathname: "/admin", user: owner, allowed })).toBe("pass");
    expect(decideWall({ pathname: "/sign-in", user: null, allowed })).toBe("pass");
    expect(decideWall({ pathname: "/access-denied", user: { email: "other@example.com" }, allowed })).toBe("pass");
  });
  it("denies everyone when the list is empty", () => {
    expect(decideWall({ pathname: "/", user: owner, allowed: new Set() })).toBe("deny");
  });
});

describe("isApiPath", () => {
  it("matches the API tree only", () => {
    expect(isApiPath("/api")).toBe(true);
    expect(isApiPath("/api/v1/apps")).toBe(true);
    expect(isApiPath("/apis")).toBe(false);
    expect(isApiPath("/apps")).toBe(false);
  });
});
