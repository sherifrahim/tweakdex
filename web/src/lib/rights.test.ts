import { describe, expect, it } from "vitest";
import { canOfferDownload, type DistributionInput } from "./rights";

const base: DistributionInput = {
  appRights: "open_source",
  appRightsVerified: true,
  artifactRights: "open_source",
  artifactStatus: "published",
  isEncrypted: false,
  scanVerdicts: ["clean"],
};

describe("canOfferDownload", () => {
  it("allows a verified, clean, unencrypted, published package", () => {
    expect(canOfferDownload(base)).toBe(true);
    expect(canOfferDownload({ ...base, appRights: "authorized_modified", artifactRights: "authorized_modified" })).toBe(true);
  });

  it.each<[string, Partial<DistributionInput>]>([
    ["unverified app rights", { appRights: "unverified" }],
    ["unverified artifact rights", { artifactRights: "unverified" }],
    ["rights not verified by a moderator", { appRightsVerified: false }],
    ["not published", { artifactStatus: "ready" }],
    ["encrypted", { isEncrypted: true }],
    ["encryption unknown", { isEncrypted: null }],
    ["never scanned", { scanVerdicts: [] }],
    ["suspicious scan", { scanVerdicts: ["clean", "suspicious"] }],
    ["malicious scan", { scanVerdicts: ["clean", "malicious"] }],
  ])("blocks when %s", (_label, change) => {
    expect(canOfferDownload({ ...base, ...change })).toBe(false);
  });
});
