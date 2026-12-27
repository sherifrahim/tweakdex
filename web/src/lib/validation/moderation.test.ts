import { describe, expect, it } from "vitest";
import {
  appSubmissionSchema,
  formToObject,
  listingDecisionSchema,
  publicHttpsUrl,
  reportDecisionSchema,
  repositoryDecisionSchema,
  rightsDecisionSchema,
  submissionCreateSchema,
  submissionDecisionSchema,
} from "./moderation";

describe("publicHttpsUrl", () => {
  it("accepts public https hosts only", () => {
    expect(publicHttpsUrl.safeParse("https://repo.example.org/apps.json").success).toBe(true);
    for (const bad of [
      "http://repo.example.org/apps.json",
      "https://localhost/apps.json",
      "https://127.0.0.1/apps.json",
      "https://[::1]/apps.json",
      "https://10.0.0.5/apps.json",
      "https://router.local/apps.json",
      "https://svc.internal/apps.json",
      "https://user:pw@repo.example.org/apps.json",
      "https://repo.example.org:8443/apps.json",
      "https://intranet/apps.json",
      "javascript:alert(1)",
    ]) {
      expect(publicHttpsUrl.safeParse(bad).success, bad).toBe(false);
    }
  });
});

describe("staff decisions", () => {
  it("requires reasons where the database does", () => {
    expect(submissionDecisionSchema.safeParse({ decision: "reject" }).success).toBe(false);
    expect(submissionDecisionSchema.safeParse({ decision: "reject", notes: "Duplicate of an existing app" }).success).toBe(true);
    expect(submissionDecisionSchema.safeParse({ decision: "approve", notes: "" }).data).toEqual({ decision: "approve" });
    expect(submissionDecisionSchema.safeParse({ decision: "publish" }).success).toBe(false);
    expect(reportDecisionSchema.safeParse({ status: "dismissed" }).success).toBe(false);
    expect(reportDecisionSchema.safeParse({ status: "triaged" }).success).toBe(true);
    expect(repositoryDecisionSchema.safeParse({ status: "paused" }).success).toBe(false);
    expect(repositoryDecisionSchema.safeParse({ status: "failing", reason: "x".repeat(5) }).success).toBe(false);
    expect(listingDecisionSchema.safeParse({ moderation_status: "removed" }).success).toBe(false);
    expect(listingDecisionSchema.safeParse({ moderation_status: "pending", is_featured: true }).success).toBe(false);
  });

  it("needs real evidence to verify rights", () => {
    expect(rightsDecisionSchema.safeParse({ rights_status: "open_source", evidence: "MIT" }).success).toBe(false);
    expect(
      rightsDecisionSchema.safeParse({ rights_status: "open_source", evidence: "LICENSE file in repo is MIT", license_spdx: "MIT" }).success,
    ).toBe(true);
    expect(rightsDecisionSchema.safeParse({ rights_status: "unverified", evidence: "Withdrawn" }).success).toBe(true);
    expect(rightsDecisionSchema.safeParse({ rights_status: "open_source", evidence: "long enough evidence", extra: 1 }).success).toBe(false);
  });
});

describe("community submissions", () => {
  const base = { kind: "new_app", name: "Notes", bundle_id: "org.example.notes" } as const;

  it("lets anyone suggest an app as metadata only", () => {
    const parsed = appSubmissionSchema.parse(base);
    expect(parsed.claimed_rights_status).toBe("unverified");
    expect(parsed.categories).toEqual([]);
  });

  it("requires evidence, source and licence for open-source claims", () => {
    expect(appSubmissionSchema.safeParse({ ...base, claimed_rights_status: "open_source" }).success).toBe(false);
    expect(
      appSubmissionSchema.safeParse({
        ...base,
        claimed_rights_status: "open_source",
        rights_evidence: "MIT licence at the repository root",
        source_code_url: "https://github.com/example/notes",
        license_spdx: "MIT",
      }).success,
    ).toBe(true);
  });

  it("validates bundle IDs and caps categories", () => {
    expect(appSubmissionSchema.safeParse({ ...base, bundle_id: "notes" }).success).toBe(false);
    expect(appSubmissionSchema.safeParse({ ...base, categories: ["a", "b", "c", "d"] }).success).toBe(false);
  });

  it("dispatches on kind and rejects unknown keys", () => {
    expect(submissionCreateSchema.safeParse({ kind: "repository", name: "Src", source_url: "https://src.example/a.json" }).success).toBe(true);
    expect(submissionCreateSchema.safeParse({ kind: "repository", name: "Src", source_url: "https://src.example/a.json", status: "approved" }).success).toBe(false);
    expect(submissionCreateSchema.safeParse({ kind: "new_version", app_id: "x" }).success).toBe(false);
  });
});

describe("formToObject", () => {
  it("collects arrays and booleans and drops framework fields", () => {
    const form = new FormData();
    form.append("$ACTION_ID_abc", "");
    form.append("name", "Notes");
    form.append("categories", "utilities");
    form.append("categories", "media");
    form.append("is_featured", "on");
    expect(formToObject(form, { arrays: ["categories"], booleans: ["is_featured", "other"] })).toEqual({
      name: "Notes",
      categories: ["utilities", "media"],
      is_featured: true,
      other: false,
    });
  });
});
