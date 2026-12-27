import { describe, expect, it } from "vitest";
import { relativeTime } from "./ui";

describe("relativeTime", () => {
  const now = Date.parse("2026-12-27T12:00:00Z");
  it("formats past and future spans", () => {
    expect(relativeTime("2026-12-27T11:59:30Z", now)).toBe("30s ago");
    expect(relativeTime("2026-12-27T10:00:00Z", now)).toBe("2h ago");
    expect(relativeTime("2026-12-25T12:00:00Z", now)).toBe("2d ago");
    expect(relativeTime("2026-12-27T12:10:00Z", now)).toBe("in 10m");
    expect(relativeTime(null, now)).toBe("never");
  });
});
