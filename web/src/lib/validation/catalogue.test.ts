import { describe, expect, it } from "vitest";
import { catalogueQuerySchema, encodeCursor, firstValues, slugSchema } from "./catalogue";

describe("catalogueQuerySchema", () => {
  it("applies defaults and drops empty values", () => {
    const parsed = catalogueQuerySchema.parse({ q: "", category: "", rights: "" });
    expect(parsed).toEqual({ limit: 24 });
  });

  it("accepts a full query", () => {
    const cursor = encodeCursor(0.75, "6f1d0b8e-2a4c-4b6f-9e1a-3c2d1e0f9a8b");
    const parsed = catalogueQuerySchema.parse({ q: " notes ", category: "productivity", rights: "open_source", cursor, limit: "10" });
    expect(parsed.q).toBe("notes");
    expect(parsed.limit).toBe(10);
    expect(parsed.cursor).toEqual({ rank: 0.75, id: "6f1d0b8e-2a4c-4b6f-9e1a-3c2d1e0f9a8b" });
  });

  it("rejects unknown keys, bad enums, oversized limits and tampered cursors", () => {
    expect(catalogueQuerySchema.safeParse({ admin: "1" }).success).toBe(false);
    expect(catalogueQuerySchema.safeParse({ rights: "cracked" }).success).toBe(false);
    expect(catalogueQuerySchema.safeParse({ limit: "500" }).success).toBe(false);
    expect(catalogueQuerySchema.safeParse({ cursor: "not-a-cursor" }).success).toBe(false);
    const sqlish = Buffer.from("1:' or 1=1 --").toString("base64url");
    expect(catalogueQuerySchema.safeParse({ cursor: sqlish }).success).toBe(false);
    expect(catalogueQuerySchema.safeParse({ q: "x".repeat(101) }).success).toBe(false);
  });
});

describe("slugSchema", () => {
  it("normalises case and rejects path tricks", () => {
    expect(slugSchema.parse("Signal-Notes")).toBe("signal-notes");
    expect(slugSchema.safeParse("../etc").success).toBe(false);
    expect(slugSchema.safeParse("a--b").success).toBe(false);
  });
});

describe("firstValues", () => {
  it("keeps the first value for repeated keys", () => {
    expect(firstValues(new URLSearchParams("q=a&q=b&rights=open_source"))).toEqual({ q: "a", rights: "open_source" });
    expect(firstValues({ q: ["a", "b"], x: undefined })).toEqual({ q: "a" });
  });
});
