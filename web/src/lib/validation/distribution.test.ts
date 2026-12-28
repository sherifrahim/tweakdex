import { describe, expect, it } from "vitest";
import { MAX_PACKAGE_BYTES, publishSchema, takedownSchema, uploadRequestSchema } from "./distribution";

const submission = "00000000-0000-4000-8000-000000000001";

describe("upload requests", () => {
  it("normalises the hash and bounds the size", () => {
    expect(uploadRequestSchema.parse({ submission_id: submission, sha256: "A".repeat(64), size_bytes: 10 }).sha256).toBe("a".repeat(64));
    expect(uploadRequestSchema.safeParse({ submission_id: submission, sha256: "a".repeat(63), size_bytes: 10 }).success).toBe(false);
    expect(uploadRequestSchema.safeParse({ submission_id: submission, sha256: "a".repeat(64), size_bytes: 0 }).success).toBe(false);
    expect(uploadRequestSchema.safeParse({ submission_id: submission, sha256: "a".repeat(64), size_bytes: MAX_PACKAGE_BYTES + 1 }).success).toBe(false);
    expect(uploadRequestSchema.safeParse({ submission_id: submission, sha256: "a".repeat(64), size_bytes: 1, storage_key: "x" }).success).toBe(false);
  });
});

describe("staff decisions", () => {
  it("never publishes unverified rights", () => {
    expect(publishSchema.safeParse({ app_version_id: submission, rights_status: "unverified" }).success).toBe(false);
    expect(publishSchema.safeParse({ app_version_id: submission, rights_status: "open_source" }).success).toBe(true);
  });
  it("needs a takedown reason", () => {
    expect(takedownSchema.safeParse({ reason: "no" }).success).toBe(false);
    expect(takedownSchema.safeParse({ reason: "Copyright notice received" }).success).toBe(true);
  });
});
