import { describe, expect, it } from "vitest";
import { toAppDetail, toVersionsWithArtifacts, type RawArtifact } from "./queries";
import { encodeVersionCursor, versionCursorSchema, versionsQuerySchema } from "@/lib/validation/catalogue";

const artifact: RawArtifact = {
  id: "a1", app_version_id: "v1", sha256: "a".repeat(64), size_bytes: 10, origin: "repository", status: "published",
  rights_status: "open_source", bundle_id: "org.x", version: "1", build: "1", min_os_version: null,
  team_id: null, signing_identity: null, is_encrypted: false, inspected_at: null,
  security_scans: [{ engine: "clamav", verdict: "clean", scanned_at: "x" }],
};

const versions = [
  { id: "v2", app_id: "app", version: "2.0", build: "2", min_os_version: null, release_notes: null,
    released_at: "2026-06-01T00:00:00Z", created_at: "2026-06-01T00:00:00Z", sort_at: "2026-06-01T00:00:00Z" },
  { id: "v1", app_id: "app", version: "1.0", build: "1", min_os_version: null, release_notes: null,
    released_at: "2026-01-01T00:00:00Z", created_at: "2026-01-01T00:00:00Z", sort_at: "2026-01-01T00:00:00Z" },
];

const verified = { rights_status: "open_source" as const, rights_verified_at: "2026-12-01T00:00:00Z" };

describe("toVersionsWithArtifacts", () => {
  it("keeps database order, attaches artifacts and computes download eligibility", () => {
    const out = toVersionsWithArtifacts(verified, versions, [
      artifact,
      { ...artifact, id: "a2", app_version_id: "v2", security_scans: [] },
      { ...artifact, id: "orphan", app_version_id: null },
    ]);
    expect(out.map((v) => v.version)).toEqual(["2.0", "1.0"]);
    expect(out[0]?.artifacts.map((a) => a.downloadable)).toEqual([false]); // not scanned
    expect(out[1]?.artifacts.map((a) => a.downloadable)).toEqual([true]);
    expect(out.flatMap((v) => v.artifacts).some((a) => a.id === "orphan")).toBe(false);
    expect(Object.keys(out[0] ?? {})).not.toContain("sort_at");
  });

  it("never offers downloads when app rights are unverified", () => {
    const out = toVersionsWithArtifacts({ rights_status: "unverified", rights_verified_at: null }, versions, [artifact]);
    expect(out.flatMap((v) => v.artifacts).some((a) => a.downloadable)).toBe(false);
  });

  it("never offers an encrypted artifact", () => {
    const out = toVersionsWithArtifacts(verified, versions, [{ ...artifact, is_encrypted: true }]);
    expect(out[1]?.artifacts[0]?.downloadable).toBe(false);
  });
});

describe("toAppDetail", () => {
  it("flattens categories and carries the version page", () => {
    const detail = toAppDetail(
      {
        id: "app", slug: "x", name: "X", subtitle: null, description: null, developer_name: null, bundle_id: "org.x",
        homepage_url: null, source_code_url: null, license_spdx: "MIT", icon_url: null, ...verified, is_featured: false,
        updated_at: "2026-12-01T00:00:00Z",
        app_categories: [{ categories: { slug: "utilities", name: "Utilities" } }, { categories: null }],
        repository_apps: [{ id: "r1" }, { id: "r2" }],
      },
      { items: [], nextCursor: "abc" },
    );
    expect(detail.categories).toEqual([{ slug: "utilities", name: "Utilities" }]);
    expect(detail.repositoryCount).toBe(2);
    expect(detail.versionsNextCursor).toBe("abc");
  });
});

describe("version cursor", () => {
  const id = "00000000-0000-4000-8000-000000000001";
  it("round-trips", () => {
    const cursor = encodeVersionCursor("2026-06-01T00:00:00.000Z", id);
    expect(versionCursorSchema.parse(cursor)).toEqual({ at: "2026-06-01T00:00:00.000Z", id });
  });
  it("rejects tampered cursors", () => {
    for (const bad of ["", "nope", Buffer.from("notadate|" + id).toString("base64url"), Buffer.from("2026-06-01T00:00:00Z|x").toString("base64url")]) {
      expect(versionCursorSchema.safeParse(bad).success).toBe(false);
    }
  });
  it("bounds the page size and rejects unknown keys", () => {
    expect(versionsQuerySchema.parse({}).limit).toBe(20);
    expect(versionsQuerySchema.safeParse({ limit: "51" }).success).toBe(false);
    expect(versionsQuerySchema.safeParse({ offset: "1" }).success).toBe(false);
  });
});
