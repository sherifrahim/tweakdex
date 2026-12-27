import type { Metadata } from "next";
import { RightsBadge } from "@/components/catalogue/rights-badge";
import { rightsPresentation } from "@/lib/rights";
import type { RightsStatus } from "@/types/database";

export const metadata: Metadata = { title: "How we verify" };

const checks = [
  ["Hash", "SHA-256 is recomputed by our worker and must match what the uploader declared."],
  ["Bundle", "Bundle ID, version, build and minimum iOS version are read from Info.plist."],
  ["Signing", "Team ID, signing identity and provisioning profile type are recorded. Certificates are never shared."],
  ["Entitlements", "Entitlements are extracted from the code signature so you can see what an app can access."],
  ["Encryption", "App Store encryption is detected. Encrypted or decrypted App Store binaries are never distributed."],
  ["Malware", "Packages are scanned before release and re-scanned over time."],
] as const;

export default function AboutPage() {
  return (
    <div className="max-w-3xl space-y-10">
      <header>
        <h1 className="font-display text-3xl font-semibold tracking-tight">How we verify packages</h1>
        <p className="mt-3 text-lg text-muted">
          Browsing is free and stays free. Downloads are offered only when we can show where a package came from and
          that it may be redistributed. Uploaded files are inspected statically and are never executed.
        </p>
      </header>
      <section className="space-y-3">
        <h2 className="font-display text-xl font-semibold tracking-tight">Rights classes</h2>
        {(Object.keys(rightsPresentation) as RightsStatus[]).map((key) => (
          <div key={key} className="rounded-card border bg-surface p-4">
            <RightsBadge status={key} full />
            <p className="mt-2 text-sm text-muted">{rightsPresentation[key].description}</p>
          </div>
        ))}
      </section>
      <section>
        <h2 className="mb-3 font-display text-xl font-semibold tracking-tight">Package checks</h2>
        <dl className="divide-y rounded-card border bg-surface">
          {checks.map(([title, body]) => (
            <div key={title} className="grid gap-1 p-4 sm:grid-cols-[140px_1fr]">
              <dt className="font-medium">{title}</dt>
              <dd className="text-sm text-muted">{body}</dd>
            </div>
          ))}
        </dl>
      </section>
      <section className="text-sm text-muted">
        We do not host pirated or cracked paid apps, circumvent DRM, or distribute signing certificates.
      </section>
    </div>
  );
}
