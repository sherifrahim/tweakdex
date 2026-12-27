import { describe, expect, it } from "vitest";
import { profileUpdateSchema, safeNextPath, signInSchema } from "./account";

describe("safeNextPath", () => {
  it.each([
    [undefined, "/"],
    ["/library", "/library"],
    ["/apps?q=notes", "/apps?q=notes"],
    ["//evil.example", "/"],
    ["https://evil.example", "/"],
    ["/\\evil.example", "/"],
    ["javascript:alert(1)", "/"],
  ])("%s -> %s", (input, expected) => {
    expect(safeNextPath(input)).toBe(expected);
  });
});

describe("profileUpdateSchema", () => {
  it("validates usernames like the database does", () => {
    expect(profileUpdateSchema.parse({ username: "Sherif_01" })).toEqual({ username: "sherif_01" });
    expect(profileUpdateSchema.safeParse({ username: "no spaces" }).success).toBe(false);
    expect(profileUpdateSchema.safeParse({ username: "ab" }).success).toBe(false);
  });

  it("refuses role and unknown fields", () => {
    expect(profileUpdateSchema.safeParse({ role: "admin" }).success).toBe(false);
    expect(profileUpdateSchema.safeParse({}).success).toBe(false);
  });
});

describe("signInSchema", () => {
  it("requires an email and a same-site next path", () => {
    expect(signInSchema.safeParse({ email: "a@b.co" }).success).toBe(true);
    expect(signInSchema.safeParse({ email: "nope" }).success).toBe(false);
    expect(signInSchema.safeParse({ email: "a@b.co", next: "//evil" }).success).toBe(false);
  });
});
