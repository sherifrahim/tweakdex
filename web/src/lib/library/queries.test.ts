import { describe, expect, it } from "vitest";
import { markReadSchema, notificationSettingsSchema, notificationsQuerySchema } from "@/lib/validation/library";
import { newestVersion } from "./queries";

describe("newestVersion", () => {
  it("prefers release dates and falls back to when a version was recorded", () => {
    const versions = [
      { v: "1.0", released_at: "2026-01-01T00:00:00Z", created_at: "2026-12-01T00:00:00Z" },
      { v: "2.0", released_at: null, created_at: "2026-06-01T00:00:00Z" },
      { v: "1.5", released_at: "2026-03-01T00:00:00Z", created_at: "2026-03-01T00:00:00Z" },
    ];
    expect(newestVersion(versions)?.v).toBe("2.0");
    expect(newestVersion([])).toBeNull();
  });
});

describe("library input", () => {
  it("validates settings, read marks and paging", () => {
    expect(notificationSettingsSchema.safeParse({ in_app: true, email_digest: "weekly" }).success).toBe(true);
    expect(notificationSettingsSchema.safeParse({ in_app: true, email_digest: "hourly" }).success).toBe(false);
    expect(markReadSchema.safeParse({}).success).toBe(true);
    expect(markReadSchema.safeParse({ ids: ["not-a-uuid"] }).success).toBe(false);
    expect(markReadSchema.safeParse({ ids: [] }).success).toBe(false);
    expect(notificationsQuerySchema.parse({ unread: "1" }).limit).toBe(30);
    expect(notificationsQuerySchema.safeParse({ before: "yesterday" }).success).toBe(false);
    expect(notificationsQuerySchema.safeParse({ before: "2026-12-27T10:00:00.123+00:00" }).success).toBe(true);
  });
});
