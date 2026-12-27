import { describe, expect, it } from "vitest";
import { toAppDetail } from "./queries";

const artifact = {
  id: "a1", sha256: "a".repeat(64), size_bytes: 10, origin: "repository" as const, status: "published" as const,
  rights_status: "open_source" as const, bundle_id: "org.x", version: "1", build: "1", min_os_version: null,
  team_id: null, signing_identity: null, is_encrypted: false, inspected_at: null,
};

function raw(overrides: Record<string, unknown> = {}) {
  return {
    id: "app", slug: "x", name: "X", subtitle: null, description: null, developer_name: null, bundle_id: "org.x",
    homepage_url: null, source_code_url: "https://github.com/x/x", license_spdx: "MIT", icon_url: null,
    rights_status: "open_source" as const, rights_verified_at: "2026-12-01T00:00:00Z", is_featured: false,
    updated_at: "2026-12-01T00:00:00Z",
    app_categories: [{ categories: { slug: "utilities", name: "Utilities" } }, { categories: null }],
    app_versions: [
      { id: "v1", version: "1.0", build: "1", min_os_version: null, release_notes: null,
        released_at: "2026-01-01T00:00:00Z", created_at: "2026-01-01T00:00:00Z",
        artifacts: [{ ...artifact, security_scans: [{ engine: "clamav", verdict: "clean" as const, scanned_at: "x" }] }] },
      { id: "v2", version: "2.0", build: "2", min_os_version: null, release_notes: null,
        released_at: "2026-06-01T00:00:00Z", created_at: "2026-06-01T00:00:00Z",
        artifacts: [{ ...artifact, id: "a2", security_scans: [] }] },
    ],
    repository_apps: [{ id: "r1" }, { id: "r2" }],
    ...overrides,
  };
}

describe("toAppDetail", () => {
  it("orders versions newest first and computes download eligibility", () => {
    const detail = toAppDetail(raw() as never);
    expect(detail.versions.map((v) => v.version)).toEqual(["2.0", "1.0"]);
    expect(detail.versions[0]?.artifacts[0]?.downloadable).toBe(false); // not scanned
    expect(detail.versions[1]?.artifacts[0]?.downloadable).toBe(true);
    expect(detail.categories).toEqual([{ slug: "utilities", name: "Utilities" }]);
    expect(detail.repositoryCount).toBe(2);
  });

  it("never offers downloads when app rights are unverified", () => {
    const detail = toAppDetail(raw({ rights_status: "unverified", rights_verified_at: null }) as never);
    expect(detail.versions.flatMap((v) => v.artifacts).some((a) => a.downloadable)).toBe(false);
  });
});
