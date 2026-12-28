import { describe, expect, it } from "vitest";
import { bearerToken } from "./bearer";

const jwt = "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJ4In0.c2lnbmF0dXJl";

describe("bearerToken", () => {
  it("reads a well-formed bearer JWT", () => {
    expect(bearerToken(new Headers({ authorization: `Bearer ${jwt}` }))).toBe(jwt);
    expect(bearerToken(new Headers({ authorization: `bearer  ${jwt} ` }))).toBe(jwt);
  });
  it("ignores anything else", () => {
    for (const value of ["", "Basic abc", "Bearer", "Bearer not-a-jwt", `Bearer ${jwt} extra`, `Bearer ${"a".repeat(9000)}.b.c`]) {
      expect(bearerToken(new Headers(value ? { authorization: value } : {}))).toBeNull();
    }
  });
});
