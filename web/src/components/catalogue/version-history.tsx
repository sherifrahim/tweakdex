import { ShieldAlert, ShieldCheck, ShieldQuestion } from "lucide-react";
import type { VersionWithArtifacts, ArtifactSummary } from "@/lib/catalogue/queries";
import { formatBytes, formatDate } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";

function ScanState({ artifact }: { artifact: ArtifactSummary }) {
  const verdicts = artifact.scans.map((s) => s.verdict);
  if (verdicts.includes("malicious") || verdicts.includes("suspicious")) {
    return (
      <Badge tone="danger">
        <ShieldAlert aria-hidden /> Flagged
      </Badge>
    );
  }
  if (verdicts.includes("clean")) {
    return (
      <Badge tone="open">
        <ShieldCheck aria-hidden /> Scanned clean
      </Badge>
    );
  }
  return (
    <Badge>
      <ShieldQuestion aria-hidden /> Not scanned
    </Badge>
  );
}

function ArtifactFacts({ artifact }: { artifact: ArtifactSummary }) {
  const rows: [string, string][] = [
    ["SHA-256", artifact.sha256],
    ["Size", formatBytes(artifact.size_bytes)],
    ["Bundle ID", artifact.bundle_id ?? "not inspected"],
    ["Team ID", artifact.team_id ?? "unknown"],
    ["Encrypted", artifact.is_encrypted === null ? "unknown" : artifact.is_encrypted ? "yes (FairPlay)" : "no"],
    ["Source", artifact.origin === "upload" ? "Community upload" : "Repository"],
  ];
  return (
    <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-xs">
      {rows.map(([label, value]) => (
        <div key={label} className="contents">
          <dt className="text-subtle">{label}</dt>
          <dd className="min-w-0 break-all font-mono text-muted">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

/** firstIsLatest: false on older pages of the history, where the first item is not the newest version. */
export function VersionHistory({ versions, firstIsLatest = true }: { versions: VersionWithArtifacts[]; firstIsLatest?: boolean }) {
  if (versions.length === 0) {
    return <p className="text-sm text-muted">No versions have been recorded yet.</p>;
  }
  return (
    <ol className="relative space-y-6 border-l pl-6">
      {versions.map((version, index) => (
        <li key={version.id} className="relative">
          <span
            aria-hidden
            className={
              "absolute top-1.5 -left-[29px] size-2.5 rounded-full ring-4 ring-background " +
              (index === 0 && firstIsLatest ? "bg-accent" : "bg-subtle")
            }
          />
          <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
            <h3 className="font-semibold tracking-tight">
              {version.version}
              {version.build ? <span className="ml-1 font-normal text-subtle">({version.build})</span> : null}
            </h3>
            <span className="text-sm text-muted">{formatDate(version.released_at ?? version.created_at)}</span>
            {version.min_os_version ? <span className="text-sm text-subtle">iOS {version.min_os_version}+</span> : null}
            {index === 0 && firstIsLatest ? <Badge tone="accent">Latest</Badge> : null}
          </div>
          {version.release_notes ? (
            <p className="mt-2 text-sm whitespace-pre-line text-muted">{version.release_notes}</p>
          ) : null}
          {version.artifacts.map((artifact) => (
            <details key={artifact.id} className="mt-3 rounded-xl border bg-surface-raised/40 p-3">
              <summary className="flex cursor-pointer list-none items-center gap-2 text-sm">
                <ScanState artifact={artifact} />
                <span className="text-muted">Package details</span>
                <span className="ml-auto text-xs text-subtle">{formatBytes(artifact.size_bytes)}</span>
              </summary>
              <div className="mt-3">
                <ArtifactFacts artifact={artifact} />
              </div>
            </details>
          ))}
        </li>
      ))}
    </ol>
  );
}
