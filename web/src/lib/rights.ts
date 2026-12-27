import type { RightsStatus } from "@/types/database";

export type RightsPresentation = {
  label: string;
  short: string;
  description: string;
  tone: "open" | "authorized" | "unverified";
};

export const rightsPresentation: Record<RightsStatus, RightsPresentation> = {
  open_source: {
    label: "Open source",
    short: "Open source",
    description: "Source code is public under a licence that permits redistribution.",
    tone: "open",
  },
  authorized_modified: {
    label: "Authorized modification",
    short: "Authorized",
    description: "A modified build that the rights holder has authorized for redistribution.",
    tone: "authorized",
  },
  unverified: {
    label: "Rights unverified",
    short: "Metadata only",
    description:
      "Redistribution rights have not been established. Details are listed for discovery only. No download is offered.",
    tone: "unverified",
  },
};

export type DistributionInput = {
  appRights: RightsStatus;
  appRightsVerified: boolean;
  artifactRights: RightsStatus;
  artifactStatus: string;
  isEncrypted: boolean | null;
  scanVerdicts: readonly string[];
};

/**
 * Client-side mirror of public.artifact_is_distributable, used only to decide what to show.
 * The database function remains the authority when a download is requested.
 */
export function canOfferDownload(input: DistributionInput): boolean {
  const allowed = (r: RightsStatus) => r === "open_source" || r === "authorized_modified";
  return (
    input.artifactStatus === "published" &&
    allowed(input.appRights) &&
    allowed(input.artifactRights) &&
    input.appRightsVerified &&
    input.isEncrypted === false &&
    input.scanVerdicts.includes("clean") &&
    !input.scanVerdicts.some((v) => v === "malicious" || v === "suspicious")
  );
}
